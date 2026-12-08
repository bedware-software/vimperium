// Session cookies (no expiry) across a quit, as Chrome keeps them with "Continue where you left off".
// Electron always drops them, so SSO pages without "Remember me" asked to sign in after every restart.
// Snapshot per persist: partition, encrypted with safeStorage; restored before the first window opens.
import { app, safeStorage, session } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { log } from './log'
import { vaultKeyMissingReason } from './rename-migration'
import { loadSettings } from './settings-store'

interface SavedCookie {
  name: string
  value: string
  domain: string
  hostOnly: boolean
  path: string
  secure: boolean
  httpOnly: boolean
  sameSite: Electron.Cookie['sameSite']
}

const FILE = (): string => path.join(app.getPath('userData'), 'vimperium-session-cookies.bin')
const SAVE_DELAY_MS = 2000
const QUIT_WAIT_MS = 2500

// Snapshotted: listened-to partitions plus restored ones not opened this run, so their cookies aren't
// dropped at the next save. Listening is separate: a restored partition still needs its listener.
const tracked = new Set<string>()
const listening = new Set<string>()
let saveTimer: NodeJS.Timeout | null = null
let dirty = false
let saving: Promise<void> | null = null
let quitDone = false

const enabled = (): boolean => loadSettings().keepSessionCookies !== false

function forget(): void {
  try { fs.rmSync(FILE(), { force: true }) } catch (err) { log.warn('session-cookies: remove failed', String(err)) }
}

async function cryptoReady(): Promise<boolean> {
  // Until the key Newbro used is brought over, touching safeStorage would make up a new one.
  if (vaultKeyMissingReason()) return false
  return safeStorage.isAsyncEncryptionAvailable()
}

async function snapshot(): Promise<Record<string, SavedCookie[]>> {
  const out: Record<string, SavedCookie[]> = {}
  for (const partition of tracked) {
    const all = await session.fromPartition(partition).cookies.get({})
    const kept = all.filter((c) => c.session && c.domain).map((c) => ({
      name: c.name,
      value: c.value,
      domain: c.domain!,
      hostOnly: !!c.hostOnly,
      path: c.path || '/',
      secure: !!c.secure,
      httpOnly: !!c.httpOnly,
      sameSite: c.sameSite,
    }))
    if (kept.length) out[partition] = kept
  }
  return out
}

async function saveNow(): Promise<void> {
  dirty = false
  if (!enabled()) return forget()
  if (!(await cryptoReady())) return
  const partitions = await snapshot()
  const enc = await safeStorage.encryptStringAsync(JSON.stringify({ v: 1, partitions }))
  // Written whole then renamed: a kill mid-write must not leave half a file to restore.
  const tmp = FILE() + '.tmp'
  fs.writeFileSync(tmp, enc, { mode: 0o600 })
  fs.renameSync(tmp, FILE())
}

function save(): Promise<void> {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null }
  saving ??= saveNow()
    .catch((err) => log.warn('session-cookies: save failed', String(err)))
    .finally(() => { saving = null; if (dirty) schedule() })
  return saving
}

function schedule(): void {
  dirty = true
  if (saveTimer || saving) return
  saveTimer = setTimeout(() => { saveTimer = null; void save() }, SAVE_DELAY_MS)
}

/** Called for every tab partition; in-memory (incognito) partitions are never written. */
export function trackSessionCookies(ses: Electron.Session, partition: string): void {
  if (!partition.startsWith('persist:') || listening.has(partition)) return
  listening.add(partition)
  tracked.add(partition)
  ses.cookies.on('changed', (_e, cookie) => { if (cookie.session) schedule() })
}

/** Before any window opens: puts back the session cookies of the last run, each still a session cookie. */
export async function restoreSessionCookies(): Promise<void> {
  if (!enabled()) return forget()
  if (!fs.existsSync(FILE())) return
  try {
    if (!(await cryptoReady())) return
    const { result } = await safeStorage.decryptStringAsync(fs.readFileSync(FILE()))
    const data = JSON.parse(result) as { v: number; partitions: Record<string, SavedCookie[]> }
    let restored = 0, failed = 0
    for (const [partition, cookies] of Object.entries(data.partitions ?? {})) {
      if (!partition.startsWith('persist:')) continue
      tracked.add(partition)
      const ses = session.fromPartition(partition)
      for (const c of cookies) {
        const host = c.domain.replace(/^\./, '')
        try {
          await ses.cookies.set({
            url: `${c.secure ? 'https' : 'http'}://${host}${c.path}`,
            name: c.name,
            value: c.value,
            // Host-only cookies (and __Host- ones, which require it) must not get a domain.
            ...(c.hostOnly ? {} : { domain: c.domain }),
            path: c.path,
            secure: c.secure,
            httpOnly: c.httpOnly,
            sameSite: c.sameSite,
          })
          restored++
        } catch {
          failed++
        }
      }
    }
    log.info('session-cookies: restored', { restored, failed })
  } catch (err) {
    log.warn('session-cookies: restore failed', String(err))
  }
}

export function initSessionCookies(): void {
  // Holds the quit until a pending snapshot is written; without one the quit goes through untouched.
  app.on('before-quit', (e) => {
    if (quitDone) return
    if (!enabled()) { forget(); return }
    if (!dirty && !saving) return
    e.preventDefault()
    quitDone = true
    const timeout = new Promise<void>((resolve) => setTimeout(resolve, QUIT_WAIT_MS))
    void Promise.race([save(), timeout]).finally(() => app.quit())
  })
}
