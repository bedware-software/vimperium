// Dark pages — Vimperium's own dark mode for web pages (main/dark-pages.ts runs
// it; the address bar's moon and Settings → Dark pages drive it). Shared so
// main and the renderer decide a page's look the same way.
//
// A page is dark when its site has a rule saying so, or — with no rule — when
// Dark pages is on (`mode`: 'on', or 'theme' while Vimperium's own theme is
// dark). A dark page asks the site for its own dark theme
// (prefers-color-scheme: dark); in the 'smart' style — and on a site the user
// marked Dark — Chromium also darkens whatever the site paints light, at
// paint time, so there's nothing to parse and nothing to flash. The comfort
// sliders tone dark pages down with one filter on the page's root: one set
// for every page, and a site can have its own, slider by slider.

import { PSEUDO_FULLSCREEN_ROOT_ATTR } from './page-markers'
import { darkFixesCss } from './dark-pages-fixes'
import { darkInkCss } from './dark-pages-ink'

export type DarkPagesMode = 'off' | 'on' | 'theme'
export type DarkPagesStyle = 'smart' | 'native'
export type DarkPagesRule = 'dark' | 'light'

export interface DarkPagesConfig {
  /** 'off', 'on', or 'theme' — on while Vimperium's theme is dark. */
  mode: DarkPagesMode
  /** 'smart': the site's own dark theme where it has one, Chromium darkens
   *  the rest. 'native': sites' own dark themes only — nothing repainted. */
  style: DarkPagesStyle
  /** Comfort filter on dark pages, in percent (100 = untouched). */
  brightness: number
  contrast: number
  /** Sepia, 0–100. */
  warmth: number
  /** Greyscale, 0–100: how much colour is taken out. */
  mono: number
  /** Per-site rules by host (`github.com` covers its subdomains too). */
  sites: Record<string, DarkPagesRule>
  /** Per-site comfort, by host as `sites`: the sliders a site sets for
   *  itself; the rest it takes from the ones above. Apart from `sites` so a
   *  device still on the old shape keeps the rules it understands. */
  siteComfort: Record<string, Partial<DarkPagesComfort>>
}

export const COMFORT_KEYS = ['brightness', 'contrast', 'warmth', 'mono'] as const
export type ComfortKey = (typeof COMFORT_KEYS)[number]
export type DarkPagesComfort = Pick<DarkPagesConfig, ComfortKey>

export const DARK_PAGES_LIMITS = {
  brightness: { min: 50, max: 150, default: 100 },
  contrast: { min: 50, max: 150, default: 100 },
  warmth: { min: 0, max: 100, default: 0 },
  mono: { min: 0, max: 100, default: 0 },
} as const

export const DEFAULT_DARK_PAGES: DarkPagesConfig = {
  mode: 'off',
  style: 'smart',
  brightness: DARK_PAGES_LIMITS.brightness.default,
  contrast: DARK_PAGES_LIMITS.contrast.default,
  warmth: DARK_PAGES_LIMITS.warmth.default,
  mono: DARK_PAGES_LIMITS.mono.default,
  sites: {},
  siteComfort: {},
}

/** The site key of every file opened from disk: they share one rule and one
 *  set of sliders. Not a host, so no site can have it. */
export const LOCAL_FILES_SITE = 'file://'

/** A site key as it's shown. */
export function siteLabel(site: string): string {
  return site === LOCAL_FILES_SITE ? 'Local files' : site
}

const MAX_SITES = 2000
const MAX_HOST_LENGTH = 253

function clampPercent(raw: unknown, limits: { min: number; max: number; default: number }): number {
  const n = typeof raw === 'number' && Number.isFinite(raw) ? Math.round(raw) : limits.default
  return Math.min(limits.max, Math.max(limits.min, n))
}

/** A site key as typed or stored: lower case, no scheme, path, port or
 *  leading `www.`. Null when nothing host-like is left. */
export function normalizeSiteKey(raw: string): string | null {
  let s = String(raw ?? '').trim().toLowerCase()
  if (!s) return null
  if (s.startsWith('file:')) return LOCAL_FILES_SITE
  // Accept a pasted address: keep its host.
  if (/^[a-z][a-z0-9+.-]*:\/\//.test(s)) {
    try { s = new URL(s).hostname } catch { return null }
  }
  s = s.replace(/[/?#].*$/, '')
  // Drop a port, but not an IPv6 literal's colons.
  if (!s.startsWith('[')) s = s.replace(/:\d+$/, '')
  s = s.replace(/^\*\./, '').replace(/^www\./, '').replace(/\.$/, '')
  if (!s || s.length > MAX_HOST_LENGTH) return null
  if (!/^(\[[0-9a-f:.]+\]|[a-z0-9_-]+(\.[a-z0-9_-]+)*)$/.test(s)) return null
  return s
}

/** Valid, complete config from anything stored or synced. */
export function normalizeDarkPages(raw: unknown): DarkPagesConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof DarkPagesConfig, unknown>>
  const sites: Record<string, DarkPagesRule> = {}
  if (r.sites && typeof r.sites === 'object') {
    for (const [key, rule] of Object.entries(r.sites as Record<string, unknown>)) {
      if (Object.keys(sites).length >= MAX_SITES) break
      const host = normalizeSiteKey(key)
      if (host && (rule === 'dark' || rule === 'light')) sites[host] = rule
    }
  }
  const siteComfort: Record<string, Partial<DarkPagesComfort>> = {}
  if (r.siteComfort && typeof r.siteComfort === 'object') {
    for (const [key, raw] of Object.entries(r.siteComfort as Record<string, unknown>)) {
      if (Object.keys(siteComfort).length >= MAX_SITES) break
      const host = normalizeSiteKey(key)
      const own = normalizeComfortPatch(raw)
      if (host && own) siteComfort[host] = own
    }
  }
  return {
    mode: r.mode === 'on' || r.mode === 'theme' ? r.mode : 'off',
    style: r.style === 'native' ? 'native' : 'smart',
    brightness: clampPercent(r.brightness, DARK_PAGES_LIMITS.brightness),
    contrast: clampPercent(r.contrast, DARK_PAGES_LIMITS.contrast),
    warmth: clampPercent(r.warmth, DARK_PAGES_LIMITS.warmth),
    mono: clampPercent(r.mono, DARK_PAGES_LIMITS.mono),
    sites,
    siteComfort,
  }
}

/** The sliders a patch sets, each clamped; null when it sets none. */
export function normalizeComfortPatch(raw: unknown): Partial<DarkPagesComfort> | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const out: Partial<DarkPagesComfort> = {}
  for (const key of COMFORT_KEYS) {
    if (typeof r[key] === 'number' && Number.isFinite(r[key])) out[key] = clampPercent(r[key], DARK_PAGES_LIMITS[key])
  }
  return Object.keys(out).length > 0 ? out : null
}

/** Schemes whose pages Dark pages leaves alone: DevTools, Chromium's own and
 *  our internal pages, under their old `newbro:` scheme too (saved tabs and
 *  devices still on Newbro keep it, see renderer lib/internal-pages.ts). */
const UNTOUCHED_SCHEMES = new Set(['devtools:', 'chrome:', 'chrome-untrusted:', 'chrome-search:', 'vimperium:', 'newbro:'])

/** Whether Dark pages acts on a page at this address at all. */
export function darkPagesApplies(url: string): boolean {
  if (!url) return true
  try { return !UNTOUCHED_SCHEMES.has(new URL(url).protocol) } catch { return true }
}

/** The key a site rule for this page goes under: its host, less `www.`,
 *  or LOCAL_FILES_SITE — null for pages with no site to speak of (blank,
 *  data:, extension pages), which only follow the global switch. */
export function siteKeyOf(url: string): string | null {
  try {
    const u = new URL(url)
    if (u.protocol === 'file:') return LOCAL_FILES_SITE
    if (!['http:', 'https:', 'ftp:', 'ws:', 'wss:'].includes(u.protocol)) return null
    return normalizeSiteKey(u.hostname)
  } catch {
    return null
  }
}

/** The host and its parent domains, closest first: where a site's setting
 *  is looked for. */
function sitesUp(host: string): string[] {
  if (host.startsWith('[') || /^\d+(\.\d+){3}$/.test(host)) return [host]
  const labels = host.split('.')
  return labels.map((_, i) => labels.slice(i).join('.'))
}

/** The rule that applies to a page — its host's, or the closest parent
 *  domain's — and the key it's stored under. */
export function siteRuleFor(config: DarkPagesConfig, url: string): { site: string; rule: DarkPagesRule } | null {
  const host = siteKeyOf(url)
  if (!host) return null
  for (const site of sitesUp(host)) {
    const rule = config.sites[site]
    if (rule) return { site, rule }
  }
  return null
}

/** The site comfort that applies to a page — its host's, or the closest
 *  parent domain's — and the key it's stored under. */
export function siteComfortFor(config: DarkPagesConfig, url: string): { site: string; comfort: Partial<DarkPagesComfort> } | null {
  const host = siteKeyOf(url)
  if (!host) return null
  for (const site of sitesUp(host)) {
    const comfort = config.siteComfort[site]
    if (comfort) return { site, comfort }
  }
  return null
}

/** The comfort a page at this address gets: its site's own sliders over the
 *  ones for every page. */
export function comfortAt(config: DarkPagesConfig, url: string | null): DarkPagesComfort {
  const own = url ? siteComfortFor(config, url)?.comfort : undefined
  const out = {} as DarkPagesComfort
  for (const key of COMFORT_KEYS) out[key] = own?.[key] ?? config[key]
  return out
}

/** Dark pages switched on for every page right now (sites' rules aside). */
export function darkPagesGloballyOn(config: DarkPagesConfig, appDark: boolean): boolean {
  return config.mode === 'on' || (config.mode === 'theme' && appDark)
}

/** How a page at this address looks: `dark` — dark at all (the site is asked
 *  for its own dark theme); `repaint` — Chromium darkens what it paints
 *  light; `rule` — the site rule that decided it, if any. */
export interface DarkPageLook {
  dark: boolean
  repaint: boolean
  rule: DarkPagesRule | null
}

export function darkPageLook(config: DarkPagesConfig, url: string, appDark: boolean): DarkPageLook {
  if (!darkPagesApplies(url)) return { dark: false, repaint: false, rule: null }
  const rule = siteRuleFor(config, url)?.rule ?? null
  const dark = rule ? rule === 'dark' : darkPagesGloballyOn(config, appDark)
  // A site marked Dark is darkened even when the style leaves the rest to
  // the sites' own themes: that's what marking it asks for.
  return { dark, repaint: dark && (config.style === 'smart' || rule === 'dark'), rule }
}

/** Whether any page could be dark: Dark pages on, or a site marked Dark. */
export function darkPagesInUse(config: DarkPagesConfig, appDark: boolean): boolean {
  return darkPagesGloballyOn(config, appDark) || Object.values(config.sites).includes('dark')
}

/** The comfort sliders as a CSS filter value, or '' when all are at rest.
 *  Mono goes before warmth, so the tint is still there on grey. */
export function comfortFilter(c: DarkPagesComfort): string {
  const parts: string[] = []
  if (c.brightness !== 100) parts.push(`brightness(${c.brightness / 100})`)
  if (c.contrast !== 100) parts.push(`contrast(${c.contrast / 100})`)
  if (c.mono !== 0) parts.push(`grayscale(${c.mono / 100})`)
  if (c.warmth !== 0) parts.push(`sepia(${c.warmth / 100})`)
  return parts.join(' ')
}

/** The comfort filter as CSS, or '' when the sliders are all at rest. It
 *  goes on the root — the whole page, its canvas and its frames — but not
 *  while a video plays in Vimperium's stand-in fullscreen
 *  (src/preload/webview-stealth.ts), nor on paper. */
export function comfortCss(c: DarkPagesComfort): string {
  const filter = comfortFilter(c)
  if (!filter) return ''
  return `@media screen { html:not([${PSEUDO_FULLSCREEN_ROOT_ATTR}]) { filter: ${filter} !important; } }`
}

/** The media feature main's session emulates on every page it looks after
 *  (main/dark-pages.ts), as a sign the session is there: no page sees a
 *  rec2020 gamut on its own. */
export const SESSION_MARKER = { name: 'color-gamut', value: 'rec2020' } as const

/** The stylesheet a dark page's document gets as it starts: the comfort
 *  filter, the fixes' rules while Chromium repaints it, then a guard. Leaving for another site, a page hands its DevTools
 *  session to the next one's renderer before that one has painted, and
 *  losing it the page drops its dark look — it would show light for a
 *  moment. The marker goes with the session, and without it the guard turns
 *  the page black instead, in the same frame. Same specificity as the comfort
 *  rule, and after it, so it wins. */
export function darkPageCss(config: DarkPagesConfig, look: DarkPageLook, url: string): string {
  if (!look.dark) return ''
  const guard = `@media screen and (not (${SESSION_MARKER.name}: ${SESSION_MARKER.value})) { `
    + `html:not([${PSEUDO_FULLSCREEN_ROOT_ATTR}]), html[${PSEUDO_FULLSCREEN_ROOT_ATTR}] { filter: brightness(0.07) !important; } }`
  return [comfortCss(comfortAt(config, url)), look.repaint ? `${darkFixesCss()}\n${darkInkCss()}` : '', guard].filter(Boolean).join('\n')
}

/** The site rule that toggles a page: Dark where it's light now, Light where
 *  it's dark — or no rule at all when that's what the global switch does
 *  anyway, so a site toggled twice is back to following it. */
export function toggledSiteRule(config: DarkPagesConfig, url: string, appDark: boolean): { site: string; rule: DarkPagesRule | null } | null {
  const site = siteKeyOf(url)
  if (!site) return null
  const wantDark = !darkPageLook(config, url, appDark).dark
  return { site, rule: siteRuleGiving(config, url, appDark, wantDark) }
}

/** The rule this page's own host needs for the page to be dark (or light):
 *  none when the global switch — or a parent domain's rule, which stays put —
 *  already gives that. */
export function siteRuleGiving(config: DarkPagesConfig, url: string, appDark: boolean, dark: boolean): DarkPagesRule | null {
  const site = siteKeyOf(url)
  if (!site) return null
  const sites = { ...config.sites }
  delete sites[site]
  const inherited = darkPageLook({ ...config, sites }, url, appDark).dark
  return inherited === dark ? null : dark ? 'dark' : 'light'
}
