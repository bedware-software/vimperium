// Main side of pages' SpeechRecognition (page side: src/preload/speech-bridge.ts), recognized by the Starshoy app (Старшой)
// over its local socket. The protocol is Starshoy's: starshoy/docs/socket.md. Vimperium never touches the microphone;
// Starshoy captures it and holds the OS permission.

import { ipcMain, type WebContents, type WebFrameMain } from 'electron'
import { existsSync } from 'fs'
import { createConnection, type Socket } from 'net'
import { homedir } from 'os'
import { join } from 'path'
import { log } from './log'

const PROTOCOL = 1
const REQUEST_TIMEOUT_MS = 10_000
// Starshoy's first start from an app waits for the user to allow the app in Starshoy's own dialog.
const START_TIMEOUT_MS = 5 * 60_000

function socketPath(): string | null {
  const override = process.env.VIMPERIUM_STARSHOY_SOCKET?.trim()
  if (override) return override
  if (process.platform === 'darwin') {
    const support = join(homedir(), 'Library', 'Application Support')
    const current = join(support, 'Starshoy', 'starshoy.sock')
    // Until 2026-12-02 the app was called Brat; an older build still listens at Brat/brat.sock.
    const legacy = join(support, 'Brat', 'brat.sock')
    return existsSync(current) || !existsSync(legacy) ? current : legacy
  }
  if (process.platform === 'win32') return '\\\\.\\pipe\\starshoy'
  return null
}

interface Hello {
  langs: string[]
  auto: boolean
}

type Reply = { ok: true; [key: string]: unknown } | { ok: false; error: string; message?: string }

interface Session {
  wc: WebContents
  frame: WebFrameMain
}

export type SpeechEvent = { event: string; session: string; [key: string]: unknown }

let socket: Socket | null = null
let connecting: Promise<Hello> | null = null
let hello: Hello | null = null
let nextId = 1
const pending = new Map<number, { resolve: (r: Reply) => void; timer: NodeJS.Timeout }>()
const sessions = new Map<string, Session>()

function deliver(evt: SpeechEvent): void {
  const s = sessions.get(evt.session)
  if (!s) return
  if (evt.event === 'end') sessions.delete(evt.session)
  try {
    if (!s.frame.isDestroyed()) s.frame.send('vimperium-speech-event', evt)
  } catch { /* frame navigated away */ }
}

function dropConnection(why: string): void {
  if (socket) log.info('speech: Starshoy connection closed', { why })
  socket?.destroy()
  socket = null
  connecting = null
  hello = null
  for (const [id, p] of pending) {
    clearTimeout(p.timer)
    p.resolve({ ok: false, error: 'service-not-allowed', message: 'Starshoy closed the connection.' })
    pending.delete(id)
  }
  for (const id of [...sessions.keys()]) {
    deliver({ event: 'error', session: id, error: 'network', message: 'Lost the connection to Starshoy.' })
    deliver({ event: 'end', session: id })
  }
}

function send(op: string, fields: Record<string, unknown>, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Reply> {
  const sock = socket
  if (!sock) return Promise.resolve({ ok: false, error: 'service-not-allowed', message: 'Starshoy isn\'t running.' })
  const id = nextId++
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      resolve({ ok: false, error: 'network', message: 'Starshoy didn\'t answer.' })
    }, timeoutMs)
    pending.set(id, { resolve, timer })
    sock.write(JSON.stringify({ id, op, ...fields }) + '\n')
  })
}

function onLine(line: string): void {
  let msg: Record<string, unknown>
  try { msg = JSON.parse(line) } catch { log.warn('speech: bad line from Starshoy', line.slice(0, 200)); return }
  if (typeof msg.id === 'number') {
    const p = pending.get(msg.id)
    if (!p) return
    pending.delete(msg.id)
    clearTimeout(p.timer)
    p.resolve(msg as Reply)
  } else if (typeof msg.event === 'string' && typeof msg.session === 'string') {
    deliver(msg as SpeechEvent)
  }
}

/** Connects (once) and says hello; rejects when Starshoy isn't there. */
function connect(): Promise<Hello> {
  if (hello && socket) return Promise.resolve(hello)
  if (connecting) return connecting
  const path = socketPath()
  if (!path) return Promise.reject(new Error('Starshoy isn\'t available on this system.'))
  connecting = new Promise<Hello>((resolve, reject) => {
    const sock = createConnection(path)
    let buffer = ''
    sock.setEncoding('utf8')
    sock.on('data', (chunk: string) => {
      buffer += chunk
      let nl: number
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim()
        buffer = buffer.slice(nl + 1)
        if (line) onLine(line)
      }
    })
    sock.once('error', (err) => {
      if (socket !== sock) {
        log.info('speech: Starshoy not reachable', { path, err: String(err) })
        connecting = null
        reject(err)
        return
      }
      dropConnection(String(err))
    })
    sock.once('close', () => { if (socket === sock) dropConnection('closed') })
    sock.once('connect', () => {
      socket = sock
      send('hello', { client: 'Vimperium', protocol: PROTOCOL }).then((r) => {
        if (!r.ok) {
          dropConnection(`hello refused: ${r.error}`)
          reject(new Error(r.message ?? r.error))
          return
        }
        hello = {
          langs: Array.isArray(r.langs) ? r.langs.filter((l): l is string => typeof l === 'string') : [],
          auto: r.auto === true,
        }
        log.info('speech: connected to Starshoy', { app: r.app, protocol: r.protocol, langs: hello.langs, auto: hello.auto })
        resolve(hello)
      })
    })
  })
  return connecting
}

const baseLang = (tag: string): string => tag.trim().toLowerCase().split(/[-_]/)[0] ?? ''

/** Starshoy's language list for a BCP 47 tag ("ru-RU" → "ru"); "" lets Starshoy choose. */
function starshoyLangs(tag: string): string {
  return tag.split(',').map(baseLang).filter(Boolean).join(',')
}

function originOf(frame: WebFrameMain | null): string | null {
  if (!frame) return null
  try {
    const url = new URL(frame.url)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null
  } catch { return null }
}

function ownSession(sender: WebContents, id: unknown): string | null {
  return typeof id === 'string' && sessions.get(id)?.wc === sender ? id : null
}

const watched = new WeakSet<WebContents>()

/** A page's sessions end with its document: a navigation or a closed tab aborts them in Starshoy. */
function watch(wc: WebContents): void {
  if (watched.has(wc)) return
  watched.add(wc)
  const abortAll = (): void => {
    for (const [id, s] of sessions) {
      if (s.wc !== wc) continue
      sessions.delete(id)
      void send('abort', { session: id })
    }
  }
  wc.on('did-start-navigation', (details) => { if (details.isMainFrame && !details.isSameDocument) abortAll() })
  wc.once('destroyed', abortAll)
}

export function registerSpeechIpc(allowMicrophone: (wc: WebContents, origin: string) => Promise<boolean>): void {
  ipcMain.handle('speech:available', async (_event, langs: unknown) => {
    let h: Hello
    try { h = await connect() } catch { return 'unavailable' }
    const wanted = (Array.isArray(langs) ? langs : []).filter((l): l is string => typeof l === 'string').map(baseLang)
    return wanted.every((l) => h.langs.includes(l)) ? 'available' : 'unavailable'
  })

  ipcMain.handle('speech:start', async (event, req: { session?: unknown; lang?: unknown; interim?: unknown; title?: unknown }) => {
    const id = typeof req?.session === 'string' && /^[\w-]{1,64}$/.test(req.session) ? req.session : null
    if (!id || sessions.has(id)) return { ok: false, error: 'aborted', message: 'Bad session.' }
    const frame = event.senderFrame
    const origin = originOf(frame)
    if (!frame || !origin) return { ok: false, error: 'not-allowed', message: 'Only web pages can use speech recognition.' }
    if (!(await allowMicrophone(event.sender, origin))) {
      return { ok: false, error: 'not-allowed', message: 'Microphone access is blocked for this site.' }
    }
    try { await connect() } catch {
      return { ok: false, error: 'service-not-allowed', message: 'Speech recognition needs the Starshoy app running.' }
    }
    watch(event.sender)
    sessions.set(id, { wc: event.sender, frame })
    const reply = await send('start', {
      session: id,
      langs: starshoyLangs(typeof req.lang === 'string' ? req.lang : ''),
      interim: req.interim === true,
      origin,
      title: typeof req.title === 'string' ? req.title.slice(0, 200) : '',
    }, START_TIMEOUT_MS)
    // Aborted while Starshoy waited (page stopped, navigated or closed): a Starshoy that started it anyway would record for no one.
    if (!sessions.has(id)) {
      if (reply.ok) void send('abort', { session: id })
      log.info('speech: start cancelled by the page', { origin })
      return { ok: false, error: 'aborted', message: '' }
    }
    if (!reply.ok) sessions.delete(id)
    log.info('speech: start', { origin, ok: reply.ok, error: reply.ok ? undefined : reply.error })
    return reply
  })

  ipcMain.on('speech:stop', (event, sessionId: unknown) => {
    const id = ownSession(event.sender, sessionId)
    if (id) void send('stop', { session: id })
  })

  ipcMain.on('speech:abort', (event, sessionId: unknown) => {
    const id = ownSession(event.sender, sessionId)
    if (!id) return
    sessions.delete(id)
    void send('abort', { session: id })
  })
}
