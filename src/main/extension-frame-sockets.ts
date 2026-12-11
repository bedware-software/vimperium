// WebSockets a site opens from a frame inside an extension page (an
// extension's sidebar framing its web app). Chrome treats such a frame as
// first-party; Electron as third-party, so the site's SameSite cookies stay
// home and a bot wall (Cloudflare on claude.ai) answers 403. index.ts sends
// the site's own cookies instead; which copy of a duplicated cookie to send
// (Chromium also keeps "partitioned" copies made inside the frame) is not
// settled yet, so a failed socket runs probes, logs them (names and
// statuses only) and switches to a strategy that passes.

import { app, net, type Session } from 'electron'
import { readFileSync, unlinkSync } from 'fs'
import { join } from 'path'
import { log } from './log'

type Strategy = 'first' | 'last' | 'all' | 'none'
const STRATEGIES: Strategy[] = ['first', 'last', 'all', 'none']
const strategyByHost = new Map<string, Strategy>()
const pending = new Map<number, { url: string; bearer?: string }>()
const probedAt = new Map<string, number>()

export function isSiteSocketInExtensionPage(url: string, topUrl: string, origin: unknown): boolean {
  if (!url.startsWith('wss://') || typeof origin !== 'string' || !origin.startsWith('https://')) return false
  if (!topUrl.startsWith('chrome-extension://')) return false
  try {
    return new URL(origin).host === new URL(url).host
  } catch {
    return false
  }
}

const httpsOf = (url: string): string => url.replace(/^wss:/, 'https:')

async function cookieHeader(ses: Session, url: string, strategy: Strategy): Promise<{ header: string | null; names: string[] }> {
  if (strategy === 'none') return { header: null, names: [] }
  const all = await ses.cookies.get({ url: httpsOf(url) })
  let picked = all
  if (strategy !== 'all') {
    const byName = new Map<string, (typeof all)[number]>()
    for (const c of all) if (strategy === 'last' || !byName.has(c.name)) byName.set(c.name, c)
    picked = [...byName.values()]
  }
  return { header: picked.map((c) => `${c.name}=${c.value}`).join('; '), names: picked.map((c) => c.name) }
}

/** Headers for a site socket from an extension page: the site's cookies by
 *  the host's current strategy. */
export async function siteSocketHeaders(
  ses: Session,
  id: number,
  url: string,
  headers: Record<string, string>,
): Promise<Record<string, string>> {
  const host = new URL(url).host
  const strategy = strategyByHost.get(host) ?? 'first'
  const out = { ...headers }
  try {
    const { header, names } = await cookieHeader(ses, url, strategy)
    for (const k of Object.keys(out)) if (k.toLowerCase() === 'cookie') delete out[k]
    if (header) out['Cookie'] = header
    const bearer = out['Authorization'] ?? out['authorization']
    pending.set(id, { url, bearer })
    log.info('frame socket: sent', { host, strategy, names, withBearer: Boolean(bearer) })
    captureNetLog(ses, host)
  } catch (err) {
    log.warn('frame socket: cookies failed', { host, err: String(err) })
  }
  return out
}

export function siteSocketDone(id: number, ok: boolean, ses: Session, error?: string): void {
  const p = pending.get(id)
  if (!p) return
  pending.delete(id)
  const host = new URL(p.url).host
  log.info('frame socket: result', { host, ok, error, strategy: strategyByHost.get(host) ?? 'first' })
  if (!ok) void runProbes(ses, p.url, p.bearer)
}

interface ProbeResult {
  status?: number
  cf?: string
  type?: string
  server?: string
  error?: string
}

function probe(ses: Session, url: string, cookie: string | null | undefined, bearer?: string): Promise<ProbeResult> {
  return new Promise((resolve) => {
    const firstParty = cookie === undefined
    const req = net.request({
      url: httpsOf(url),
      session: ses,
      useSessionCookies: firstParty,
      credentials: firstParty ? 'include' : 'omit',
      redirect: 'manual',
      origin: `https://${new URL(url).host}`,
    })
    if (cookie) req.setHeader('Cookie', cookie)
    if (bearer) req.setHeader('Authorization', bearer)
    const timer = setTimeout(() => {
      try { req.abort() } catch { /* done */ }
      resolve({ error: 'timeout' })
    }, 8000)
    const one = (h: string | string[] | undefined): string | undefined => (Array.isArray(h) ? h[0] : h)
    req.on('response', (res) => {
      clearTimeout(timer)
      resolve({
        status: res.statusCode,
        cf: one(res.headers['cf-mitigated']),
        type: one(res.headers['content-type']),
        server: one(res.headers['server']),
      })
      res.on('data', () => undefined)
      res.on('error', () => undefined)
    })
    req.on('redirect', () => {
      clearTimeout(timer)
      resolve({ status: 3 })
      try { req.abort() } catch { /* done */ }
    })
    req.on('error', (err) => {
      clearTimeout(timer)
      resolve({ error: String(err) })
    })
    req.end()
  })
}

const passes = (r: ProbeResult): boolean => r.status !== undefined && !(r.status === 403 && r.cf)

async function runProbes(ses: Session, url: string, bearer?: string): Promise<void> {
  const host = new URL(url).host
  if (Date.now() - (probedAt.get(host) ?? 0) < 60_000) return
  probedAt.set(host, Date.now())
  const results: Record<string, ProbeResult> = {}
  results['firstParty'] = await probe(ses, url, undefined)
  if (bearer) results['firstParty+bearer'] = await probe(ses, url, undefined, bearer)
  for (const s of STRATEGIES) {
    const { header } = await cookieHeader(ses, url, s).catch(() => ({ header: null }))
    results[`${s}+bearer`] = await probe(ses, url, header, bearer)
  }
  log.info('frame socket: probes', { host, results })
  const next = STRATEGIES.find((s) => passes(results[`${s}+bearer`]))
  if (next) {
    strategyByHost.set(host, next)
    log.info('frame socket: strategy now', { host, strategy: next })
  }
}

// Chromium's net log around the socket: the handshake error line and, for
// every GET to the host, its path, header names and the cookie NAMES in the
// order sent. Sensitive mode is needed for the names; values stay in the
// file, which is read here and deleted.
let capturing = false
function captureNetLog(ses: Session, host: string): void {
  if (capturing || ses.netLog.currentlyLogging) return
  capturing = true
  const file = join(app.getPath('temp'), `vimperium-frame-socket-${Date.now()}.json`)
  ses.netLog
    .startLogging(file, { captureMode: 'includeSensitive' })
    .then(() => new Promise((r) => setTimeout(r, 15_000)))
    .then(() => ses.netLog.stopLogging())
    .then(() => {
      const text = readFileSync(file, 'utf8')
      const errors = [...new Set(text.match(/Error during WebSocket handshake[^"]*/g) ?? [])]
      const requests: { path: string; headers: string[]; names: string[] }[] = []
      const re = /"headers":(\[(?:"(?:[^"\\]|\\.)*",?)*\]),"line":"GET ([^ ?"]*)/g
      for (const m of text.matchAll(re)) {
        let headers: string[] = []
        try { headers = JSON.parse(m[1]) } catch { continue }
        if (!headers.some((h) => h.toLowerCase() === `host: ${host}`)) continue
        const cookie = headers.find((h) => /^cookie:/i.test(h)) ?? ''
        requests.push({
          path: m[2],
          headers: headers.map((h) => h.split(':')[0]),
          names: cookie.replace(/^cookie:\s*/i, '').split(';').map((c) => c.split('=')[0].trim()).filter(Boolean),
        })
      }
      log.info('frame socket: net log', { host, errors, requests: requests.slice(0, 12) })
    })
    .catch((err) => log.warn('frame socket: net log failed', { err: String(err) }))
    .finally(() => {
      capturing = false
      try { unlinkSync(file) } catch { /* not written */ }
    })
}
