// Native messaging hosts as Chrome runs them: manifest lookup, launch, stdio framing.
// No electron imports, so test/native-host.test.ts runs it under node; native-messaging.ts wires it to extensions.

import { spawn, execFile, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

interface HostLog {
  info(msg: string, data?: Record<string, unknown>): void
  warn(msg: string, data?: Record<string, unknown>): void
}
let log: HostLog = { info: () => {}, warn: () => {} }
/** Searched after Chrome's places on every platform. */
let ownHostsDir: string | null = null

export function configureNativeHosts(opts: { ownDir?: string | null; log?: HostLog }): void {
  if (opts.ownDir !== undefined) ownHostsDir = opts.ownDir
  if (opts.log) log = opts.log
}

// Chrome's own lastError texts; extensions (Bitwarden) match on them.
const ERR_NOT_FOUND = 'Specified native messaging host not found.'
const ERR_FORBIDDEN = 'Access to the specified native messaging host is forbidden.'
const ERR_INVALID_NAME = 'Invalid native messaging host name specified.'
const ERR_EXITED = 'Native host has exited.'
const ERR_COMM = 'Error when communicating with the native messaging host.'

const HOST_NAME_RE = /^[a-z0-9_]+(\.[a-z0-9_]+)*$/
const MAX_FROM_HOST = 1024 * 1024
const MAX_TO_HOST = 64 * 1024 * 1024
const KILL_GRACE_MS = 2000

interface HostManifest {
  path: string
  allowed_origins: string[]
}

function regQuery(key: string, view: '32' | '64'): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('reg', ['query', key, '/ve', `/reg:${view}`], { windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null)
      const m = /REG_(EXPAND_)?SZ[ \t]+(.+?)\s*$/m.exec(stdout)
      if (!m) return resolve(null)
      const value = m[1] ? m[2].replace(/%([^%]+)%/g, (all, v: string) => process.env[v] ?? all) : m[2]
      resolve(value)
    })
  })
}

/** Manifest files in Chrome's lookup order (user level first), then Vimperium's own folder. */
async function manifestCandidates(name: string): Promise<string[]> {
  const own = ownHostsDir ? [path.join(ownHostsDir, `${name}.json`)] : []
  if (process.platform === 'win32') {
    const found: string[] = []
    for (const hive of ['HKCU', 'HKLM']) {
      for (const view of ['32', '64'] as const) {
        const p = await regQuery(`${hive}\\Software\\Google\\Chrome\\NativeMessagingHosts\\${name}`, view)
        if (p && !found.includes(p)) found.push(p)
      }
    }
    return [...found, ...own]
  }
  const file = `${name}.json`
  if (process.platform === 'darwin') {
    return [
      path.join(os.homedir(), 'Library/Application Support/Google/Chrome/NativeMessagingHosts', file),
      path.join('/Library/Google/Chrome/NativeMessagingHosts', file),
      ...own,
    ]
  }
  return [
    path.join(os.homedir(), '.config/google-chrome/NativeMessagingHosts', file),
    path.join('/etc/opt/chrome/native-messaging-hosts', file),
    ...own,
  ]
}

async function findHost(name: string, origin: string): Promise<HostManifest> {
  if (!HOST_NAME_RE.test(name)) throw new Error(ERR_INVALID_NAME)
  for (const file of await manifestCandidates(name)) {
    let raw: unknown
    try {
      raw = JSON.parse(await fs.readFile(file, 'utf8'))
    } catch {
      continue
    }
    const m = raw as Partial<HostManifest> & { name?: unknown; type?: unknown }
    if (m.name !== name || m.type !== 'stdio' || typeof m.path !== 'string' || !Array.isArray(m.allowed_origins)) {
      log.warn('native-messaging: invalid host manifest', { name, file })
      continue
    }
    if (!m.allowed_origins.includes(origin)) throw new Error(ERR_FORBIDDEN)
    // Windows allows a path relative to the manifest. No stat: an MSIX app execution alias
    // (Bitwarden from the Store) is a reparse point that stat refuses with EACCES but spawns.
    return { path: path.resolve(path.dirname(file), m.path), allowed_origins: m.allowed_origins }
  }
  throw new Error(ERR_NOT_FOUND)
}

function launch(host: HostManifest, origin: string): ChildProcess {
  const opts: SpawnOptions = { cwd: path.dirname(host.path), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }
  if (process.platform !== 'win32') return spawn(host.path, [origin], opts)
  // Same arguments Chrome passes; .bat/.cmd hosts need cmd.exe (Node refuses them without a shell).
  if (/\.(bat|cmd)$/i.test(host.path)) {
    return spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `""${host.path}" ${origin} --parent-window=0"`], {
      ...opts,
      windowsVerbatimArguments: true,
    })
  }
  return spawn(host.path, [origin, '--parent-window=0'], opts)
}

function frame(json: string): Buffer {
  const body = Buffer.from(json, 'utf8')
  if (body.length > MAX_TO_HOST) throw new Error('Message exceeds maximum allowed size.')
  const head = Buffer.alloc(4)
  if (os.endianness() === 'LE') head.writeUInt32LE(body.length)
  else head.writeUInt32BE(body.length)
  return Buffer.concat([head, body])
}

/** What a message is, for the log, without its content (Bitwarden's carry keys and vault data):
 *  its `command`, top-level or in an unencrypted `message`, else 'encrypted' or 'other'. */
export function describeNativeMessage(message: unknown): string {
  if (!message || typeof message !== 'object') return 'other'
  const outer = message as { command?: unknown; message?: unknown }
  if (typeof outer.command === 'string') return outer.command.slice(0, 40)
  const inner = outer.message as { command?: unknown; encryptedString?: unknown } | null | undefined
  if (inner && typeof inner === 'object') {
    if (typeof inner.command === 'string') return inner.command.slice(0, 40)
    if ('encryptedString' in inner || 'data' in inner) return 'encrypted'
  }
  if (typeof outer.message === 'string') return 'encrypted'
  return 'other'
}

// One line per message: whether a request reached the host and whether it answered is the
// first question when an extension hangs on its native app (Bitwarden's biometric unlock).
function traceMessage(direction: string, application: string, json: string, parsed?: unknown): void {
  let message = parsed
  if (message === undefined) {
    try {
      message = JSON.parse(json)
    } catch {
      message = null
    }
  }
  log.info(`native-messaging: ${direction}`, { application, kind: describeNativeMessage(message), bytes: json.length })
}

/** One host process talking to one extension context. */
export class HostConnection {
  private child: ChildProcess | null = null
  private pending: string[] = []
  private inbox: Buffer = Buffer.alloc(0)
  private closed = false

  // No parameter properties: node's type stripping (npm test) rejects them.
  readonly application: string
  readonly extensionId: string
  private readonly onMessage: (message: unknown) => void
  private readonly onClose: (error: string | null) => void

  constructor(
    application: string,
    extensionId: string,
    onMessage: (message: unknown) => void,
    onClose: (error: string | null) => void,
  ) {
    this.application = application
    this.extensionId = extensionId
    this.onMessage = onMessage
    this.onClose = onClose
    const origin = `chrome-extension://${extensionId}/`
    findHost(application, origin).then(
      (host) => {
        if (this.closed) return
        let child: ChildProcess
        try {
          child = launch(host, origin)
        } catch (err) {
          log.warn('native-messaging: spawn threw', { application, err: String(err) })
          return this.close(ERR_COMM)
        }
        this.child = child
        child.on('error', (err) => {
          log.warn('native-messaging: host failed', { application, err: String(err) })
          this.close(ERR_COMM)
        })
        child.on('exit', (code) => {
          if (!this.closed) log.info('native-messaging: host exited', { application, code })
          this.close(ERR_EXITED)
        })
        child.stdin?.on('error', () => this.close(ERR_EXITED))
        child.stdout?.on('data', (chunk: Buffer) => this.receive(chunk))
        log.info('native-messaging: host started', { application, extensionId })
        for (const json of this.pending) this.write(json)
        this.pending = []
      },
      (err: Error) => {
        log.info('native-messaging: no host', { application, extensionId, err: err.message })
        this.close(err.message)
      },
    )
  }

  /** False once the port is closed: the extension's port must learn it is dead. */
  post(json: string): boolean {
    if (this.closed) return false
    if (!this.child) this.pending.push(json)
    else this.write(json)
    return true
  }

  private write(json: string): void {
    traceMessage('to host', this.application, json)
    let buf: Buffer
    try {
      buf = frame(json)
    } catch (err) {
      log.warn('native-messaging: message to host refused', { application: this.application, err: String(err) })
      return this.close(ERR_COMM)
    }
    this.child?.stdin?.write(buf)
  }

  private receive(chunk: Buffer): void {
    this.inbox = this.inbox.length ? Buffer.concat([this.inbox, chunk]) : chunk
    while (!this.closed && this.inbox.length >= 4) {
      const len = os.endianness() === 'LE' ? this.inbox.readUInt32LE(0) : this.inbox.readUInt32BE(0)
      if (len > MAX_FROM_HOST) {
        log.warn('native-messaging: host message too large', { application: this.application, len })
        return this.close(ERR_COMM)
      }
      if (this.inbox.length < 4 + len) return
      const body = this.inbox.subarray(4, 4 + len).toString('utf8')
      this.inbox = this.inbox.subarray(4 + len)
      let message: unknown
      try {
        message = JSON.parse(body)
      } catch {
        log.warn('native-messaging: host sent invalid JSON', { application: this.application, len })
        return this.close(ERR_COMM)
      }
      traceMessage('from host', this.application, body, message)
      try {
        this.onMessage(message)
      } catch (err) {
        log.warn('native-messaging: message listener threw', { application: this.application, err: String(err) })
      }
    }
  }

  /** error null: the extension closed it, no lastError. now: no grace for the host (app quit). */
  close(error: string | null, now = false): void {
    if (this.closed) return
    this.closed = true
    this.pending = []
    const child = this.child
    if (child && child.exitCode === null && child.signalCode === null) {
      child.stdin?.end()
      if (now) {
        child.kill()
      } else {
        const timer = setTimeout(() => child.kill(), KILL_GRACE_MS)
        timer.unref()
        child.once('exit', () => clearTimeout(timer))
      }
    }
    // Runs from the child's exit event: a throw here is an uncaught exception in main.
    try {
      this.onClose(error)
    } catch (err) {
      log.warn('native-messaging: close listener threw', { application: this.application, err: String(err) })
    }
  }
}

/** chrome.runtime.sendNativeMessage: a fresh host, one message, its first reply. */
export function sendNativeOnce(extensionId: string, application: string, json: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let answered = false
    const conn: HostConnection = new HostConnection(
      application,
      extensionId,
      (message) => {
        if (answered) return
        answered = true
        resolve(message)
        conn.close(null)
      },
      (error) => {
        if (!answered) reject(new Error(error ?? ERR_EXITED))
      },
    )
    conn.post(json)
  })
}
