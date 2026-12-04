// Native messaging against a real echo host found in Vimperium's own hosts folder (no registry).
// Run with `npm test`.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { configureNativeHosts, describeNativeMessage, HostConnection, sendNativeOnce } from '../src/main/extensions/native-host.ts'

const EXT = 'abcdefghijklmnopabcdefghijklmnop'
const OTHER = 'ponmlkjihgfedcbaponmlkjihgfedcba'
const NAME = 'com.vimperium.echo_test'
let dir = ''

// Replies { echo, origin } to each message; {"exit":true} makes it quit.
const ECHO_HOST = `
const origin = process.argv[2]
let buf = Buffer.alloc(0)
process.stdin.on('data', (c) => {
  buf = Buffer.concat([buf, c])
  while (buf.length >= 4) {
    const len = buf.readUInt32LE(0)
    if (buf.length < 4 + len) return
    const msg = JSON.parse(buf.subarray(4, 4 + len).toString('utf8'))
    buf = buf.subarray(4 + len)
    if (msg && msg.exit) process.exit(0)
    const body = Buffer.from(JSON.stringify({ echo: msg, origin }), 'utf8')
    const head = Buffer.alloc(4)
    head.writeUInt32LE(body.length)
    process.stdout.write(Buffer.concat([head, body]))
  }
})
process.stdin.on('end', () => process.exit(0))
`

before(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'vimp-nm-'))
  writeFileSync(path.join(dir, 'echo.js'), ECHO_HOST)
  let hostPath: string
  if (process.platform === 'win32') {
    hostPath = 'echo.cmd'
    writeFileSync(path.join(dir, hostPath), `@"${process.execPath}" "%~dp0echo.js" %*\r\n`)
  } else {
    hostPath = path.join(dir, 'echo.sh')
    writeFileSync(hostPath, `#!/bin/sh\nexec "${process.execPath}" "${path.join(dir, 'echo.js')}" "$@"\n`, { mode: 0o755 })
  }
  writeFileSync(
    path.join(dir, `${NAME}.json`),
    JSON.stringify({
      name: NAME,
      description: 'test',
      path: hostPath,
      type: 'stdio',
      allowed_origins: [`chrome-extension://${EXT}/`],
    }),
  )
  configureNativeHosts({ ownDir: dir })
})

after(() => rmSync(dir, { recursive: true, force: true }))

function open(extId = EXT, name = NAME) {
  const messages: unknown[] = []
  let resolveClose: (e: string | null) => void = () => {}
  const closed = new Promise<string | null>((r) => (resolveClose = r))
  let wake: () => void = () => {}
  const conn = new HostConnection(
    name,
    extId,
    (m) => {
      messages.push(m)
      wake()
    },
    (e) => resolveClose(e),
  )
  const next = async (count: number): Promise<unknown[]> => {
    while (messages.length < count) await new Promise<void>((r) => (wake = r))
    return messages.slice(0, count)
  }
  return { conn, next, closed }
}

test('a port echoes messages in order, with the origin as the host argument', async () => {
  const { conn, next } = open()
  conn.post(JSON.stringify({ n: 1 }))
  conn.post(JSON.stringify({ n: 2, text: 'привет ✓' }))
  const got = await next(2)
  assert.deepEqual(got, [
    { echo: { n: 1 }, origin: `chrome-extension://${EXT}/` },
    { echo: { n: 2, text: 'привет ✓' }, origin: `chrome-extension://${EXT}/` },
  ])
  conn.close(null, true)
})

test('a reply larger than one pipe chunk arrives whole', async () => {
  const { conn, next } = open()
  const big = 'x'.repeat(300_000)
  conn.post(JSON.stringify({ big }))
  const [reply] = (await next(1)) as Array<{ echo: { big: string } }>
  assert.equal(reply.echo.big.length, big.length)
  conn.close(null, true)
})

test('the host exiting disconnects the port with Chrome\'s error', async () => {
  const { conn, closed } = open()
  conn.post(JSON.stringify({ exit: true }))
  assert.equal(await closed, 'Native host has exited.')
})

test('posting into a port whose host exited is refused, so the extension learns it is dead', async () => {
  const { conn, closed } = open()
  assert.equal(conn.post(JSON.stringify({ exit: true })), true)
  await closed
  assert.equal(conn.post(JSON.stringify({ n: 1 })), false)
})

test('the log names a message by its command, never by its content', () => {
  assert.equal(describeNativeMessage({ command: 'connected' }), 'connected')
  assert.equal(describeNativeMessage({ appId: 'x', message: { command: 'setupEncryption', publicKey: 'k' } }), 'setupEncryption')
  assert.equal(describeNativeMessage({ appId: 'x', message: { encryptedString: 's', iv: 'i', data: 'd' } }), 'encrypted')
  assert.equal(describeNativeMessage({ appId: 'x', message: '2.abc|def' }), 'encrypted')
  assert.equal(describeNativeMessage(null), 'other')
})

test('an origin the manifest does not allow is forbidden', async () => {
  const { closed } = open(OTHER)
  assert.equal(await closed, 'Access to the specified native messaging host is forbidden.')
})

test('an unknown host and an invalid name fail like Chrome', async () => {
  assert.equal(await open(EXT, 'com.vimperium.nobody').closed, 'Specified native messaging host not found.')
  assert.equal(await open(EXT, 'Bad Name').closed, 'Invalid native messaging host name specified.')
})

test('sendNativeMessage resolves with the first reply', async () => {
  assert.deepEqual(await sendNativeOnce(EXT, NAME, JSON.stringify({ q: 42 })), {
    echo: { q: 42 },
    origin: `chrome-extension://${EXT}/`,
  })
  await assert.rejects(sendNativeOnce(OTHER, NAME, '{}'), /forbidden/)
})
