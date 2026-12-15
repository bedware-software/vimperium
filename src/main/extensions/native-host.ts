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

// Each host launch that exits at once (Bitwarden's proxy while its app is closed, retried by the
// extension every 10 s) left a job object in the Windows kernel; 79k of them froze the PC.
let backoffFirstMs = 2000
let backoffMaxMs = 5 * 60_000
let manifestFoundMs = 5 * 60_000
let manifestMissingMs = 60_000
let appPipe: (application: string) => Promise<boolean | null> = appPipeOpen
let appProcess: (application: string) => Promise<boolean> = appProcessRunning

/** Every call drops the launch backoff and the manifest cache; tests call it between cases. */
export function configureNativeHosts(opts: {
  ownDir?: string | null
  log?: HostLog
  backoffFirstMs?: number
  backoffMaxMs?: number
  manifestFoundMs?: number
  manifestMissingMs?: number
  appPipe?: (application: string) => Promise<boolean | null>
  appProcess?: (application: string) => Promise<boolean>
  /** Extra app gates, for checks against a fake host. */
  gates?: Record<string, { pipe: RegExp; image: string }>
}): void {
  if (opts.ownDir !== undefined) ownHostsDir = opts.ownDir
  if (opts.log) log = opts.log
  if (opts.backoffFirstMs !== undefined) backoffFirstMs = opts.backoffFirstMs
  if (opts.backoffMaxMs !== undefined) backoffMaxMs = opts.backoffMaxMs
  if (opts.manifestFoundMs !== undefined) manifestFoundMs = opts.manifestFoundMs
  if (opts.manifestMissingMs !== undefined) manifestMissingMs = opts.manifestMissingMs
  if (opts.appPipe) appPipe = opts.appPipe
  if (opts.appProcess) appProcess = opts.appProcess
  if (opts.gates) Object.assign(APP_GATES, opts.gates)
  backoffs.clear()
  manifests.clear()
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

/** Keyed by extension and host: Chrome launches a host per extension. */
/** withPipe: the failure came with the app's pipe open, so a pipe does not lift this backoff. */
const backoffs = new Map<string, { failures: number; until: number; withPipe: boolean }>()
const manifests = new Map<string, { manifest: Promise<HostManifest | null>; until: number }>()

/** Hosts that only relay to their app (Bitwarden's proxy) are launched only while the app is up:
 *  its pipe open, or failing that its process seen (in case a version renamed the pipe). With the
 *  app closed the proxy is never launched (owner: at most one leaked job object per run). */
const APP_GATES: Record<string, { pipe: RegExp; image: string }> = {
  // Seen on Bitwarden 2026.11 from the Store: base64url SHA-256 + '.s.bw'.
  'com.8bit.bitwarden': { pipe: /^[A-Za-z0-9_-]{43}\.s\.bw$/, image: 'Bitwarden.exe' },
}

/** null: no gate for this host (or not Windows), the plain backoff alone applies. */
async function appPipeOpen(application: string): Promise<boolean | null> {
  const gate = APP_GATES[application]
  if (!gate || process.platform !== 'win32') return null
  try {
    return (await fs.readdir('\\\\.\\pipe\\')).some((p) => gate.pipe.test(p))
  } catch {
    return null
  }
}

/** tasklist is a plain System32 exe: reg.exe ran twice as often as the proxy for days without
 *  leaving job objects. Runs only when the backoff lapses. Unknown counts as running. */
function appProcessRunning(application: string): Promise<boolean> {
  const image = APP_GATES[application]?.image
  if (!image) return Promise.resolve(true)
  return new Promise((resolve) => {
    execFile('tasklist', ['/FI', `IMAGENAME eq ${image}`, '/FO', 'CSV', '/NH'], { windowsHide: true }, (err, stdout) => {
      resolve(err ? true : stdout.toLowerCase().includes(`"${image.toLowerCase()}"`))
    })
  })
}

function hostFailed(key: string, application: string, why: string, withPipe = false): void {
  const failures = (backoffs.get(key)?.failures ?? 0) + 1
  const ms = Math.min(backoffFirstMs * 2 ** (failures - 1), backoffMaxMs)
  backoffs.set(key, { failures, until: Date.now() + ms, withPipe })
  log.info('native-messaging: host backoff', { application, why, failures, ms })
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

/** Cached: on Windows each lookup is up to four reg.exe runs. */
function lookupManifest(name: string): Promise<HostManifest | null> {
  const hit = manifests.get(name)
  if (hit && Date.now() < hit.until) return hit.manifest
  const manifest = scanManifests(name)
  const entry = { manifest, until: Infinity }
  manifests.set(name, entry)
  manifest.then(
    (m) => (entry.until = Date.now() + (m ? manifestFoundMs : manifestMissingMs)),
    () => manifests.delete(name),
  )
  return manifest
}

async function scanManifests(name: string): Promise<HostManifest | null> {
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
    // Windows allows a path relative to the manifest. No stat: an MSIX app execution alias
    // (Bitwarden from the Store) is a reparse point that stat refuses with EACCES but spawns.
    return { path: path.resolve(path.dirname(file), m.path), allowed_origins: m.allowed_origins }
  }
  return null
}

async function findHost(name: string, origin: string): Promise<HostManifest> {
  if (!HOST_NAME_RE.test(name)) throw new Error(ERR_INVALID_NAME)
  const host = await lookupManifest(name)
  if (!host) throw new Error(ERR_NOT_FOUND)
  if (!host.allowed_origins.includes(origin)) throw new Error(ERR_FORBIDDEN)
  return host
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
  private answered = false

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
    void this.start()
  }

  private async start(): Promise<void> {
    const { application, extensionId } = this
    const key = `${extensionId} ${application}`
    // Refusals answer like the host that would have exited: extensions retry on ERR_EXITED as in Chrome.
    // A pipe that opened since the last failure lifts the backoff: Windows Hello works as soon as
    // Bitwarden starts.
    const pipe = await appPipe(application)
    const wait = backoffs.get(key)
    if (wait && Date.now() < wait.until && !(pipe === true && !wait.withPipe)) return this.close(ERR_EXITED)
    if (pipe === false && !(await appProcess(application))) {
      hostFailed(key, application, 'app not running')
      return this.close(ERR_EXITED)
    }
    const failed = (why: string): void => hostFailed(key, application, why, pipe === true)
    const origin = `chrome-extension://${extensionId}/`
    let host: HostManifest
    try {
      host = await findHost(application, origin)
    } catch (err) {
      log.info('native-messaging: no host', { application, extensionId, err: (err as Error).message })
      return this.close((err as Error).message)
    }
    if (this.closed) return
    let child: ChildProcess
    try {
      child = launch(host, origin)
    } catch (err) {
      log.warn('native-messaging: spawn threw', { application, err: String(err) })
      manifests.delete(application)
      failed('spawn threw')
      return this.close(ERR_COMM)
    }
    this.child = child
    child.on('error', (err) => {
      log.warn('native-messaging: host failed', { application, err: String(err) })
      // A cached manifest may point at a path an update removed (Store builds carry the version).
      manifests.delete(application)
      if (!this.closed && !this.answered) failed('host failed')
      this.close(ERR_COMM)
    })
    child.on('exit', (code) => {
      if (!this.closed) {
        log.info('native-messaging: host exited', { application, code })
        if (!this.answered) failed('exited before answering')
      }
      this.close(ERR_EXITED)
    })
    // A host that quits at once can fail our write (EPIPE) before its exit event arrives.
    child.stdin?.on('error', () => {
      if (!this.closed && !this.answered) failed('exited before answering')
      this.close(ERR_EXITED)
    })
    child.stdout?.on('data', (chunk: Buffer) => this.receive(chunk))
    log.info('native-messaging: host started', { application, extensionId })
    for (const json of this.pending) this.write(json)
    this.pending = []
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
      if (!this.answered) {
        this.answered = true
        backoffs.delete(`${this.extensionId} ${this.application}`)
      }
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
