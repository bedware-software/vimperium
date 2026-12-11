// WebSockets a site opens from a frame inside an extension page (an
// extension's right sidebar framing its web app, e.g. Claude framing
// claude.ai). Electron sends both copies of the site's SameSite=None cookies
// (the plain one and the "partitioned" one made inside the frame), and
// Cloudflare refuses that with 403. Sending every cookie plus the extension's
// own Authorization gets a 401 from the site, which Electron reports as a
// bare ERR_FAILED. What opens, and what Chrome does: the SameSite=None
// cookies, one copy of each (the first the store returns), with the
// extension's headers untouched. index.ts calls in from its webRequest hooks.

import { type Session } from 'electron'
import { log } from './log'

const pending = new Map<number, string>()

export function isSiteSocketInExtensionPage(url: string, topUrl: string, origin: unknown): boolean {
  if (!url.startsWith('wss://') || typeof origin !== 'string' || !origin.startsWith('https://')) return false
  if (!topUrl.startsWith('chrome-extension://')) return false
  try {
    return new URL(origin).host === new URL(url).host
  } catch {
    return false
  }
}

export async function siteSocketHeaders(
  ses: Session,
  id: number,
  url: string,
  headers: Record<string, string>,
): Promise<Record<string, string>> {
  const out = { ...headers }
  try {
    const cookies = await ses.cookies.get({ url: url.replace(/^wss:/, 'https:') })
    const byName = new Map<string, string>()
    for (const c of cookies) if (c.sameSite === 'no_restriction' && !byName.has(c.name)) byName.set(c.name, c.value)
    for (const k of Object.keys(out)) if (k.toLowerCase() === 'cookie') delete out[k]
    if (byName.size) out['Cookie'] = [...byName].map(([n, v]) => `${n}=${v}`).join('; ')
    pending.set(id, new URL(url).host)
  } catch (err) {
    log.warn('frame socket: cookies failed', { url: url.split('?')[0], err: String(err) })
  }
  return out
}

const statusById = new Map<number, number>()

/** Electron reports a handshake status for 101 and 401, not for other refusals. */
export function siteSocketStatus(id: number, status: number): void {
  if (pending.has(id)) statusById.set(id, status)
}

export function siteSocketDone(id: number, ok: boolean, error?: string): void {
  const host = pending.get(id)
  if (!host) return
  pending.delete(id)
  const status = statusById.get(id)
  statusById.delete(id)
  if (!ok) log.warn('frame socket: refused', { host, status: status ?? '(4xx, not reported)', error })
}
