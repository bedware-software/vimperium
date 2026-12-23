// Dark pages in the renderer: the config and Vimperium's theme as main has them
// (src/main/dark-pages.ts), kept current for the address bar's moon, its
// popover and Settings → Dark pages, and the actions they take.

import { useSyncExternalStore } from 'react'
import {
  DEFAULT_DARK_PAGES,
  darkPageLook,
  normalizeDarkPages,
  COMFORT_KEYS,
  siteComfortFor,
  siteKeyOf,
  siteRuleFor,
  type DarkPagesComfort,
  type DarkPageLook,
  type DarkPagesConfig,
  type DarkPagesRule,
} from '../../../shared/dark-pages'

export interface DarkPagesState {
  config: DarkPagesConfig
  /** Vimperium's own theme is dark right now — 'With Vimperium's theme' follows it. */
  appDark: boolean
  /** Tabs whose page is to be dark but stayed light. */
  stillLight: string[]
  /** Tabs whose page is dark by its own colours. */
  ownDark: string[]
  ready: boolean
}

let state: DarkPagesState = { config: DEFAULT_DARK_PAGES, appDark: false, stillLight: [], ownDark: [], ready: false }
const listeners = new Set<() => void>()
let started = false

// Sliders being dragged: main's echoes of earlier values mustn't pull them
// back while the hand is still on them.
const LOCAL_EDIT_HOLD_MS = 400
let localEdit: { patch: Partial<DarkPagesConfig>; until: number } | null = null
// The same for a site's own sliders.
let localSiteEdit: { site: string; own: Partial<DarkPagesComfort> | null; until: number } | null = null

function withSiteComfort(config: DarkPagesConfig, site: string, own: Partial<DarkPagesComfort> | null): DarkPagesConfig {
  const siteComfort = { ...config.siteComfort }
  if (own && Object.keys(own).length > 0) siteComfort[site] = own
  else delete siteComfort[site]
  return { ...config, siteComfort }
}

function receive(raw: unknown): void {
  const r = (raw ?? {}) as { config?: unknown; appDark?: unknown; stillLight?: unknown; ownDark?: unknown }
  let config = normalizeDarkPages(r.config)
  if (localEdit && Date.now() < localEdit.until) config = normalizeDarkPages({ ...config, ...localEdit.patch })
  if (localSiteEdit && Date.now() < localSiteEdit.until) config = withSiteComfort(config, localSiteEdit.site, localSiteEdit.own)
  const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((id): id is string => typeof id === 'string') : [])
  state = { config, appDark: r.appDark === true, stillLight: ids(r.stillLight), ownDark: ids(r.ownDark), ready: true }
  for (const listener of listeners) listener()
}

function start(): void {
  if (started) return
  started = true
  const api = window.electronAPI
  api.onDarkPagesUpdated?.(receive)
  api.darkPagesGet?.().then(receive).catch(() => { /* older main: stays off */ })
}

function subscribe(listener: () => void): () => void {
  start()
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useDarkPages(): DarkPagesState {
  return useSyncExternalStore(subscribe, () => state)
}

export function getDarkPagesState(): DarkPagesState {
  start()
  return state
}

/** What the page at `url` looks like, the site rule behind it, and where
 *  its own sliders are kept (the parent domain's entry that covers it, or
 *  its own host). */
export function pageLook(s: DarkPagesState, url: string): DarkPageLook & { site: string | null; ruleSite: string | null; comfortSite: string | null } {
  const look = darkPageLook(s.config, url, s.appDark)
  const site = siteKeyOf(url)
  return {
    ...look,
    site,
    ruleSite: siteRuleFor(s.config, url)?.site ?? null,
    comfortSite: siteComfortFor(s.config, url)?.site ?? site,
  }
}

// Comfort sliders move many times a second: show each at once (main applies
// it to the pages), but send at most one a frame.
let pendingPatch: Partial<DarkPagesConfig> | null = null
let flushQueued = false

function flushPatch(): void {
  flushQueued = false
  const patch = pendingPatch
  pendingPatch = null
  if (patch) void window.electronAPI.darkPagesSet?.(patch)
}

let siteFlush: { site: string; patch: Partial<Record<keyof DarkPagesComfort, number | null>> | null } | null = null
let siteFlushQueued = false

function flushSite(): void {
  siteFlushQueued = false
  const pending = siteFlush
  siteFlush = null
  if (pending) void window.electronAPI.darkPagesSetSiteComfort?.(pending.site, pending.patch as Record<string, number | null> | null)
}

export const darkPagesActions = {
  set(patch: Partial<Omit<DarkPagesConfig, 'sites'>>): void {
    // Optimistic: the slider follows the hand, not the round trip.
    state = { ...state, config: normalizeDarkPages({ ...state.config, ...patch }) }
    const held = localEdit && Date.now() < localEdit.until ? localEdit.patch : {}
    localEdit = { patch: { ...held, ...patch }, until: Date.now() + LOCAL_EDIT_HOLD_MS }
    for (const listener of listeners) listener()
    pendingPatch = { ...(pendingPatch ?? {}), ...patch }
    if (!flushQueued) {
      flushQueued = true
      requestAnimationFrame(flushPatch)
    }
  },
  toggle(): void {
    void window.electronAPI.darkPagesToggle?.()
  },
  toggleSite(url: string): void {
    void window.electronAPI.darkPagesToggleSite?.(url)
  },
  /** Make the page at `url` dark or light, with the least rule that does. */
  setPage(url: string, dark: boolean): void {
    void window.electronAPI.darkPagesSetPage?.(url, dark)
  },
  /** A site's own sliders: a number sets one, null hands it back to the
   *  ones for every page; `patch` null drops them all. */
  setSiteComfort(site: string, patch: Partial<Record<keyof DarkPagesComfort, number | null>> | null): void {
    const own: Partial<DarkPagesComfort> = patch ? { ...(state.config.siteComfort[site] ?? {}) } : {}
    if (patch) {
      for (const key of COMFORT_KEYS) {
        if (patch[key] === null) delete own[key]
        else if (typeof patch[key] === 'number') own[key] = patch[key]
      }
    }
    const config = normalizeDarkPages(withSiteComfort(state.config, site, own))
    state = { ...state, config }
    localSiteEdit = { site, own: config.siteComfort[site] ?? null, until: Date.now() + LOCAL_EDIT_HOLD_MS }
    for (const listener of listeners) listener()
    const merged = siteFlush && siteFlush.site === site && patch && siteFlush.patch ? { ...siteFlush.patch, ...patch } : patch
    if (siteFlush && siteFlush.site !== site) flushSite()
    siteFlush = { site, patch: merged }
    if (!siteFlushQueued) {
      siteFlushQueued = true
      requestAnimationFrame(flushSite)
    }
  },
  setSite(site: string, rule: DarkPagesRule | null): void {
    void window.electronAPI.darkPagesSetSite?.(site, rule)
  },
  resetSites(): void {
    void window.electronAPI.darkPagesResetSites?.()
  },
}
