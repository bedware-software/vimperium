// Native messaging against a real echo host found in Vimperium's own hosts folder (no registry).
// Run with `npm test`.
import { test, before, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { configureNativeHosts, describeNativeMessage, HostConnection, sendNativeOnce } from '../src/main/extensions/native-host.ts'

const EXT = 'abcdefghijklmnopabcdefghijklmnop'
const OTHER = 'ponmlkjihgfedcbaponmlkjihgfedcba'
const NAME = 'com.vimperium.echo_test'
const FLAKY = 'com.vimperium.flaky_test'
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

// Bitwarden's proxy with its app closed: counts each launch and exits 1 unless the app is "up".
const FLAKY_HOST = `
const fs = require('node:fs')
const path = require('node:path')
fs.appendFileSync(path.join(__dirname, 'launches.txt'), 'x')
if (!fs.existsSync(path.join(__dirname, 'app-up'))) process.exit(1)
require('./echo.js')
`

function writeHost(script: string, name: string): void {
  let hostPath: string
  if (process.platform === 'win32') {
    hostPath = `${script}.cmd`
    writeFileSync(path.join(dir, hostPath), `@"${process.execPath}" "%~dp0${script}.js" %*\r\n`)
  } else {
    hostPath = path.join(dir, `${script}.sh`)
    writeFileSync(hostPath, `#!/bin/sh\nexec "${process.execPath}" "${path.join(dir, `${script}.js`)}" "$@"\n`, { mode: 0o755 })
  }
  writeFileSync(
    path.join(dir, `${name}.json`),
    JSON.stringify({ name, description: 'test', path: hostPath, type: 'stdio', allowed_origins: [`chrome-extension://${EXT}/`] }),
  )
}

before(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'vimp-nm-'))
  writeFileSync(path.join(dir, 'echo.js'), ECHO_HOST)
  writeFileSync(path.join(dir, 'flaky.js'), FLAKY_HOST)
  writeHost('echo', NAME)
  writeHost('flaky', FLAKY)
})

beforeEach(() => {
  // appPipe null: no app gate, the plain backoff; the gate tests set their own.
  configureNativeHosts({ ownDir: dir, backoffFirstMs: 300, backoffMaxMs: 5000, appPipe: async () => null, appProcess: async () => true })
  rmSync(path.join(dir, 'launches.txt'), { force: true })
  rmSync(path.join(dir, 'app-up'), { force: true })
})

// The last hosts are still exiting (their cwd is this folder); rmSync's own retries don't cover it.
after(async () => {
  for (let i = 0; ; i++) {
    try {
      return rmSync(dir, { recursive: true, force: true })
    } catch (err) {
      if (i >= 50) throw err
      await new Promise((r) => setTimeout(r, 100))
    }
  }
})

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

const launches = (): number => (existsSync(path.join(dir, 'launches.txt')) ? readFileSync(path.join(dir, 'launches.txt'), 'utf8').length : 0)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('a host that exits before answering is not relaunched until its backoff ends, which doubles', async () => {
  assert.equal(await open(EXT, FLAKY).closed, 'Native host has exited.')
  assert.equal(launches(), 1)
  // The extension's retry 1.4 s later (its second context) gets Chrome's error without a launch.
  assert.equal(await open(EXT, FLAKY).closed, 'Native host has exited.')
  assert.equal(launches(), 1)
  await sleep(350)
  assert.equal(await open(EXT, FLAKY).closed, 'Native host has exited.')
  assert.equal(launches(), 2)
  await sleep(350) // inside the doubled 600 ms
  assert.equal(await open(EXT, FLAKY).closed, 'Native host has exited.')
  assert.equal(launches(), 2)
})

test('a reply resets the backoff to its first step', async () => {
  await open(EXT, FLAKY).closed
  await sleep(350)
  await open(EXT, FLAKY).closed // second failure: 600 ms
  await sleep(650)
  writeFileSync(path.join(dir, 'app-up'), '')
  const { conn, next } = open(EXT, FLAKY)
  conn.post(JSON.stringify({ n: 1 }))
  await next(1)
  conn.close(null)
  unlinkSync(path.join(dir, 'app-up'))
  await open(EXT, FLAKY).closed // first failure again: 300 ms, not 1200
  await sleep(350)
  const before = launches()
  await open(EXT, FLAKY).closed
  assert.equal(launches(), before + 1)
})

test('a gated host is never launched while its app is closed, however long the extension retries', async () => {
  let checks = 0
  configureNativeHosts({
    backoffFirstMs: 20,
    backoffMaxMs: 80,
    appPipe: async () => false,
    appProcess: async () => (checks++, false),
  })
  for (let i = 0; i < 40; i++) {
    assert.equal(await open(EXT, FLAKY).closed, 'Native host has exited.')
    await sleep(15)
  }
  assert.equal(launches(), 0)
  // The process check itself backs off too.
  assert.ok(checks < 20, `process checked ${checks} times`)
})

test("the app's pipe opening lifts the backoff, so the host answers at once", async () => {
  let pipe = false
  configureNativeHosts({ backoffFirstMs: 60_000, appPipe: async () => pipe, appProcess: async () => false })
  await open(EXT, FLAKY).closed
  assert.equal(launches(), 0)
  writeFileSync(path.join(dir, 'app-up'), '')
  pipe = true
  const { conn, next } = open(EXT, FLAKY)
  conn.post(JSON.stringify({ n: 1 }))
  assert.deepEqual(await next(1), [{ echo: { n: 1 }, origin: `chrome-extension://${EXT}/` }])
  conn.close(null)
})

test('a renamed pipe does not lock the host out: the running app process lets it launch', async () => {
  configureNativeHosts({ appPipe: async () => false, appProcess: async () => true })
  writeFileSync(path.join(dir, 'app-up'), '')
  const { conn, next } = open(EXT, FLAKY)
  conn.post(JSON.stringify({ n: 1 }))
  assert.deepEqual(await next(1), [{ echo: { n: 1 }, origin: `chrome-extension://${EXT}/` }])
  conn.close(null)
  assert.equal(launches(), 1)
})

test('a host failing with the pipe already open still backs off', async () => {
  configureNativeHosts({ backoffFirstMs: 60_000, appPipe: async () => true })
  await open(EXT, FLAKY).closed
  await open(EXT, FLAKY).closed
  assert.equal(launches(), 1)
})

test('a found manifest is remembered, so the registry is not read on every connect', async () => {
  configureNativeHosts({ manifestFoundMs: 300 })
  const manifest = path.join(dir, `${NAME}.json`)
  const saved = readFileSync(manifest, 'utf8')
  assert.deepEqual(await sendNativeOnce(EXT, NAME, '{"a":1}'), { echo: { a: 1 }, origin: `chrome-extension://${EXT}/` })
  unlinkSync(manifest)
  try {
    assert.deepEqual(await sendNativeOnce(EXT, NAME, '{"a":2}'), { echo: { a: 2 }, origin: `chrome-extension://${EXT}/` })
    await sleep(350)
    await assert.rejects(sendNativeOnce(EXT, NAME, '{}'), /not found/)
  } finally {
    writeFileSync(manifest, saved)
  }
})

test('a missing manifest is remembered for a shorter time, then found once installed', async () => {
  configureNativeHosts({ manifestMissingMs: 200 })
  const manifest = path.join(dir, `${NAME}.json`)
  const saved = readFileSync(manifest, 'utf8')
  unlinkSync(manifest)
  try {
    await assert.rejects(sendNativeOnce(EXT, NAME, '{}'), /not found/)
  } finally {
    writeFileSync(manifest, saved)
  }
  await assert.rejects(sendNativeOnce(EXT, NAME, '{}'), /not found/)
  await sleep(250)
  assert.deepEqual(await sendNativeOnce(EXT, NAME, '{"b":1}'), { echo: { b: 1 }, origin: `chrome-extension://${EXT}/` })
})
