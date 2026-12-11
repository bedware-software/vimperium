// WebSockets a site opens from a frame inside an extension page (an
// extension's right sidebar framing its web app, e.g. Claude framing
// claude.ai). Left alone, Electron sends both copies of the site's
// SameSite=None cookies (plain and the "partitioned" one made inside the
// frame) and Cloudflare refuses with 403; with every cookie plus the
// extension's own Authorization the site answers 401 (no handshake message;
// Electron reports ERR_FAILED). Which set Chrome effectively sends is not
// settled, so each failed socket moves the host to the next variant and the
// first that opens is kept. index.ts calls in from its webRequest hooks.

import { type Session } from 'electron'
import { log } from './log'

interface Variant {
  name: string
  /** Which cookies: SameSite=None only (as a third-party frame) or all (as a tab). */
  cookies: 'sameSiteNone' | 'all'
  /** Of two cookies with one name, the first or the last the store returns. */
  copy: 'first' | 'last'
  keepAuthorization: boolean
}

const VARIANTS: Variant[] = [
  { name: 'like-chrome-frame', cookies: 'sameSiteNone', copy: 'first', keepAuthorization: true },
  { name: 'like-tab', cookies: 'all', copy: 'first', keepAuthorization: false },
  { name: 'like-chrome-frame-other-copy', cookies: 'sameSiteNone', copy: 'last', keepAuthorization: true },
  { name: 'all-with-authorization', cookies: 'all', copy: 'first', keepAuthorization: true },
]

const variantByHost = new Map<string, { index: number; settled: boolean }>()
const pending = new Map<number, { host: string; variant: string; status?: number }>()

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
  const host = new URL(url).host
  const state = variantByHost.get(host) ?? { index: 0, settled: false }
  variantByHost.set(host, state)
  const v = VARIANTS[state.index]
  const out = { ...headers }
  try {
    const all = await ses.cookies.get({ url: url.replace(/^wss:/, 'https:') })
    const wanted = v.cookies === 'all' ? all : all.filter((c) => c.sameSite === 'no_restriction')
    const byName = new Map<string, (typeof all)[number]>()
    for (const c of wanted) if (v.copy === 'last' || !byName.has(c.name)) byName.set(c.name, c)
    const picked = [...byName.values()]
    for (const k of Object.keys(out)) {
      const lower = k.toLowerCase()
      if (lower === 'cookie' || (lower === 'authorization' && !v.keepAuthorization)) delete out[k]
    }
    if (picked.length) out['Cookie'] = picked.map((c) => `${c.name}=${c.value}`).join('; ')
    pending.set(id, { host, variant: v.name })
    log.info('frame socket: sent', {
      host,
      variant: v.name,
      names: picked.map((c) => c.name),
      withBearer: Boolean(out['Authorization'] ?? out['authorization']),
    })
  } catch (err) {
    log.warn('frame socket: cookies failed', { host, err: String(err) })
  }
  return out
}

/** Handshake status, when Electron reports one (it does for 101 and 401,
 *  not for a plain 4xx refusal). */
export function siteSocketStatus(id: number, status: number): void {
  const p = pending.get(id)
  if (p) p.status = status
}

export function siteSocketDone(id: number, ok: boolean, error?: string): void {
  const p = pending.get(id)
  if (!p) return
  pending.delete(id)
  const state = variantByHost.get(p.host)
  log.info('frame socket: result', { host: p.host, variant: p.variant, ok, status: p.status ?? '(none: a 4xx refusal)', error })
  if (!state) return
  if (ok) {
    if (!state.settled) log.info('frame socket: variant kept', { host: p.host, variant: p.variant })
    state.settled = true
  } else if (!state.settled && VARIANTS[state.index].name === p.variant) {
    state.index = (state.index + 1) % VARIANTS.length
  }
}
