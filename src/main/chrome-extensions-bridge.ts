// One ElectronChromeExtensions instance per partitioned session, plus the
// Chrome API behaviour the library leaves out or gets wrong (patchLibraryHandlers):
// chrome:// pages, popup windows, chrome.privacy, optional permissions that
// last. Tabs are registered with it by tab-views.ts; callbacks live in index.ts.
// License: GPL-3.0 by default. Switch to 'Patron-License-2020-11-19'
// (paid via the maintainer's GitHub Sponsors) if Vimperium ships closed-source.

import { BrowserWindow, type Session, type WebContents, type BaseWindow } from 'electron'
import { ElectronChromeExtensions } from 'electron-chrome-extensions'
import { log } from './log'
import { chromeGroupIdForTab } from './extensions/tab-groups'
import { chromeCommandsFor } from './extensions/commands'
import {
  clearPrivacySetting,
  getPrivacySetting,
  isPrivacySetting,
  onPrivacySettingChanged,
  optionalGrant,
  recordOptionalGrant,
  revokeOptionalGrant,
  setPrivacySetting,
} from './extensions/chrome-settings'
import { loadSettings } from './settings-store'
import {
  connectNativeForLibraryPage,
  disconnectLibraryPage,
  sendNativeForLibraryPage,
} from './extensions/native-messaging'
import { getPartitionForSession } from './index'

const instances = new Map<Session, ElectronChromeExtensions>()

/** True while we're inside our own ext.addTab / ext.selectTab call.
 *  The library auto-activates each newly-added tab (observeTab calls
 *  onActivated → store.setActiveTab → impl.selectTab callback), which
 *  cascades through every tab as the workspace restores — every tab
 *  becomes "active" in turn, the renderer cycles its URL bar through
 *  all of them, and the user sees lightning-fast tab cycling. We
 *  flip the flag while orchestrating so the library's spurious
 *  callback during that window is ignored; real callbacks (from
 *  chrome.tabs.update issued by an extension) come in after the flag
 *  is cleared and propagate to the renderer normally. */
let suppressLibraryCallback = false

export function suppressLibrarySelectTab<T>(work: () => T): T {
  const previous = suppressLibraryCallback
  suppressLibraryCallback = true
  try {
    return work()
  } finally {
    suppressLibraryCallback = previous
  }
}

export function isLibrarySelectTabSuppressed(): boolean {
  return suppressLibraryCallback
}

/** A Settings pane Vimperium shows for a chrome:// page (renderer
 *  lib/settings-index.ts sections). */
export interface BrowserPage {
  section: string
  extensionId?: string
}

/** Windows extensions opened with chrome.windows.create({type:'popup'}):
 *  their own BrowserWindow, one tab each, never a workspace. */
const popupWindows = new WeakSet<BaseWindow>()

export function isExtensionPopupWindow(win: BaseWindow | null | undefined): boolean {
  return !!win && popupWindows.has(win)
}

/** The chrome.windows.create fields a popup window uses. */
export interface PopupWindowDetails {
  url?: string | string[]
  type?: string
  width?: number
  height?: number
  left?: number
  top?: number
  focused?: boolean
}

export interface ExtensionsCallbacks {
  /** chrome.tabs.create — open a tab with the given URL in the user's
   *  active workspace and return its webContents + window. */
  createTab(details: { url?: string; active?: boolean; windowId?: number }): Promise<[WebContents, BaseWindow]>
  /** chrome.tabs.update with active:true — switch focus to this tab. */
  selectTab(tab: WebContents, win: BaseWindow): void
  /** chrome.tabs.remove — close the tab. */
  removeTab(tab: WebContents, win: BaseWindow): void
  /** The workspace window tabs go to (never an extension popup window). */
  workspaceWindow(): BrowserWindow | null
  /** A window of its own for windows.create({type:'popup'}), showing `url`. */
  createPopupWindow(details: PopupWindowDetails, url: string): BrowserWindow
  /** Show the Settings pane standing in for a chrome:// page. */
  openBrowserPage(page: BrowserPage, win: BrowserWindow | null): void
}

/** Initialise the extension API surface for a session. Idempotent —
 *  calling twice for the same session returns the existing instance. */
export function getOrCreateExtensions(ses: Session, callbacks: ExtensionsCallbacks): ElectronChromeExtensions {
  const existing = instances.get(ses)
  if (existing) return existing
  const ext = new ElectronChromeExtensions({
    license: 'GPL-3.0',
    session: ses,
    createTab: callbacks.createTab,
    selectTab: callbacks.selectTab,
    removeTab: callbacks.removeTab,
    createWindow: async (createData) => {
      const details = createData as PopupWindowDetails
      const urls = (Array.isArray(details.url) ? details.url : details.url ? [details.url] : []).filter(
        (u): u is string => typeof u === 'string',
      )
      if (details.type === 'popup' || details.type === 'panel') {
        const win = callbacks.createPopupWindow(details, urls[0] ?? 'about:blank')
        popupWindows.add(win)
        suppressLibrarySelectTab(() => ext.addTab(win.webContents, win))
        return win
      }
      // A normal window: Vimperium has one per workspace, so the URLs become
      // tabs in it.
      const target = callbacks.workspaceWindow()
      if (!target) throw new Error('no live window for chrome.windows.create')
      const store = internalsOf(ext).ctx?.store
      for (const url of urls) await store?.createTab?.({ url, windowId: target.id, active: details.focused !== false })
      return target
    },
    removeWindow: (win) => {
      try { win.close() }
      catch (err) { log.warn('extensions: ECE removeWindow callback threw', String(err)) }
    },
    requestPermissions: async () => true,
    assignTabDetails: (details, wc) => {
      // The Electron WebContents.id is what the library uses for tab.id;
      // most fields are auto-filled. Only override URL/title here when
      // they're missing — this fires from inside chrome.tabs.query().
      try {
        if (!details.url) details.url = wc.getURL()
        if (!details.title) details.title = wc.getTitle()
      } catch (err) {
        log.warn('extensions: assignTabDetails getURL/getTitle threw', String(err))
      }
      // Sidebar groups are Chrome tab groups (extensions/tab-groups.ts).
      details.groupId = chromeGroupIdForTab(wc.id)
    },
  })
  instances.set(ses, ext)
  patchLibraryHandlers(ses, ext, callbacks)
  log.info('extensions: ElectronChromeExtensions ready', { partition: '(by-session)' })
  return ext
}

type HandlerEvent = { extension?: Electron.Extension; sender?: WebContents }
type Handler = { callback: (event: HandlerEvent, ...args: unknown[]) => unknown; permission?: string }
type TabDetails = { id?: number }

/** The library's private parts this file reaches into; it has no public API
 *  for any of them. */
type LibraryInternals = {
  ctx?: {
    router?: {
      handlers?: Map<string, Handler>
      listeners?: Map<string, Array<{ extensionId: string }>>
      sendEvent?: (extensionId: string, eventName: string, ...args: unknown[]) => void
    }
    store?: {
      createTab?: (details: { url?: string; windowId?: number; active?: boolean }) => Promise<WebContents>
      getTabById?: (id: number) => WebContents | undefined
      getActiveTabOfCurrentWindow?: () => WebContents | undefined
      getLastFocusedWindow?: () => BaseWindow | null
    }
  }
  api?: {
    tabs?: { getTabDetails?: (tab: WebContents) => TabDetails | undefined; onUpdated?: (tabId: number) => void }
    windows?: { createWindowDetails?: (win: BaseWindow) => { type?: string } }
    permissions?: {
      permissionMap?: Map<string, { permissions: string[]; declaredPermissions?: string[]; declaredExplicitOrigins?: string[] }>
    }
  }
}

function internalsOf(ext: ElectronChromeExtensions | undefined): LibraryInternals {
  return (ext ?? {}) as unknown as LibraryInternals
}

/** Where a chrome:// URL leads in Vimperium. Chrome lets extensions open
 *  these; the library refuses every one ("Invalid URL"). */
type ChromeUrlTarget = { kind: 'newtab' } | { kind: 'url'; url: string } | { kind: 'page'; page: BrowserPage }

function chromeUrlTarget(raw: unknown): ChromeUrlTarget | null {
  if (typeof raw !== 'string') return null
  const m = /^(?:chrome|edge):\/\/([a-z-]+)\/?([^?#]*)(?:\?([^#]*))?/i.exec(raw.trim())
  if (!m) return null
  const host = m[1].toLowerCase()
  const path = m[2].toLowerCase().replace(/\/+$/, '')
  if (host === 'newtab' || host === 'new-tab-page') return { kind: 'newtab' }
  if (host === 'downloads') return { kind: 'url', url: 'vimperium://downloads' }
  if (host === 'extensions') {
    const id = new URLSearchParams(m[3] ?? '').get('id') ?? undefined
    return { kind: 'page', page: { section: 'extensions', extensionId: id } }
  }
  if (host === 'password-manager') return { kind: 'page', page: { section: 'passwords' } }
  if (host === 'settings') {
    const first = path.split('/')[0]
    const section =
      ['passwords', 'autofill', 'addresses', 'payments', 'passkeys'].includes(first) ? 'passwords'
        : ['search', 'searchengines'].includes(first) ? 'search'
          : ['appearance', 'fonts'].includes(first) ? 'appearance'
            : ['privacy', 'content', 'cookies', 'security', 'sitedata'].includes(first) ? 'permissions'
              : ['system', 'proxy'].includes(first) ? 'network'
                : 'general'
    return { kind: 'page', page: { section } }
  }
  return null
}

/** A notification icon the library can load: it only takes a path inside
 *  the extension or a data: URL ("Invalid iconUrl" otherwise), while
 *  Chrome also takes the extension's own full URL and web images. Reduce
 *  the first to its path; swap the rest (a site favicon) for the
 *  extension's largest manifest icon. */
function loadableIconUrl(extension: Electron.Extension | undefined, iconUrl: unknown): unknown {
  if (typeof iconUrl !== 'string' || !extension || iconUrl.startsWith('data:')) return iconUrl
  let url: URL
  try {
    url = new URL(iconUrl)
  } catch {
    return iconUrl // already a path inside the extension
  }
  if (url.protocol === 'chrome-extension:' && url.hostname === extension.id) return decodeURIComponent(url.pathname)
  const icons = (extension.manifest as { icons?: Record<string, string> } | undefined)?.icons
  const sizes = icons ? Object.keys(icons).map(Number).filter(Number.isFinite).sort((a, b) => b - a) : []
  return sizes.length > 0 ? `/${String(icons?.[String(sizes[0])]).replace(/^\/+/, '')}` : iconUrl
}

/** Vimperium's own value of a chrome.privacy setting nobody controls. */
function browserPrivacyValue(setting: string): boolean | string | undefined {
  if (setting === 'passwordSavingEnabled') {
    const pm = loadSettings().passwordManager
    return pm.enabled !== false && pm.offerToSave !== false
  }
  return undefined
}

/** Accept what Chrome accepts where the library doesn't, and fill in what it
 *  stubs. The router dispatches page and worker calls through the same
 *  handler map, so this covers both. */
function patchLibraryHandlers(ses: Session, ext: ElectronChromeExtensions, callbacks: ExtensionsCallbacks): void {
  const internals = internalsOf(ext)
  const handlers = internals.ctx?.router?.handlers
  if (!handlers) {
    log.warn('extensions: library handler map not found — chrome:// pages, privacy and notification icons stay unpatched')
    return
  }
  const wrap = (name: string, fix: (event: HandlerEvent, args: unknown[]) => unknown[]): void => {
    const handler = handlers.get(name)
    if (!handler) return
    const original = handler.callback
    handler.callback = (event, ...args) => original(event, ...fix(event, args))
  }
  const replace = (name: string, make: (original: Handler['callback']) => Handler['callback']): void => {
    const handler = handlers.get(name)
    if (handler) handler.callback = make(handler.callback)
  }
  const workspaceOf = (event: HandlerEvent): BrowserWindow | null => {
    const sender = event.sender ? BrowserWindow.fromWebContents(event.sender) : null
    return sender && !isExtensionPopupWindow(sender) ? sender : callbacks.workspaceWindow()
  }
  const activeTabDetails = (): TabDetails | undefined => {
    const tab = internals.ctx?.store?.getActiveTabOfCurrentWindow?.()
    return tab ? internals.api?.tabs?.getTabDetails?.(tab) : undefined
  }

  // tabs.create: a chrome:// settings page opens Settings and answers with
  // the active tab; the new tab page is Vimperium's own (no url).
  replace('tabs.create', (original) => (event, details, ...rest) => {
    const props = (details && typeof details === 'object' ? details : {}) as { url?: unknown }
    const target = chromeUrlTarget(props.url)
    if (target?.kind === 'page') {
      callbacks.openBrowserPage(target.page, workspaceOf(event))
      return activeTabDetails()
    }
    if (target) return original(event, { ...props, url: target.kind === 'url' ? target.url : undefined }, ...rest)
    return original(event, details, ...rest)
  })
  // tabs.update([tabId], props): a settings page opens Settings and leaves
  // the tab where it is.
  replace('tabs.update', (original) => (event, ...args) => {
    const mapped = args.map((a) => {
      if (!a || typeof a !== 'object') return a
      const props = a as { url?: unknown }
      const target = chromeUrlTarget(props.url)
      if (!target) return a
      if (target.kind === 'page') {
        callbacks.openBrowserPage(target.page, workspaceOf(event))
        const { url: _url, ...others } = props
        return others
      }
      return { ...props, url: target.kind === 'url' ? target.url : 'about:blank' }
    })
    return original(event, ...mapped)
  })
  wrap('windows.create', (event, [details, ...rest]) => {
    if (!details || typeof details !== 'object') return [details, ...rest]
    const d = details as { url?: unknown }
    const urls: unknown[] = Array.isArray(d.url) ? d.url : d.url === undefined ? [] : [d.url]
    const kept: unknown[] = []
    for (const u of urls) {
      const target = chromeUrlTarget(u)
      if (!target) kept.push(u)
      else if (target.kind === 'url') kept.push(target.url)
      else if (target.kind === 'page') callbacks.openBrowserPage(target.page, workspaceOf(event))
    }
    return [{ ...d, url: kept.length === 0 ? undefined : Array.isArray(d.url) ? kept : kept[0] }, ...rest]
  })

  // windows.* report a popup window as one, as Chrome does.
  const windowsApi = internals.api?.windows
  const createWindowDetails = windowsApi?.createWindowDetails?.bind(windowsApi)
  if (windowsApi && createWindowDetails) {
    windowsApi.createWindowDetails = (win) => {
      const details = createWindowDetails(win)
      if (isExtensionPopupWindow(win)) details.type = 'popup'
      return details
    }
  }

  // notifications.create(options) or (id, options).
  wrap('notifications.create', (event, args) =>
    args.map((a) =>
      a && typeof a === 'object' && 'iconUrl' in a
        ? { ...a, iconUrl: loadableIconUrl(event.extension, (a as { iconUrl?: unknown }).iconUrl) }
        : a,
    ),
  )
  // The library reports every command unbound; answer with the bindings
  // Vimperium actually applies (Settings → Extensions).
  replace('commands.getAll', () => (event) => (event.extension ? chromeCommandsFor(event.extension.id) : []))

  // chrome.privacy: the preload's ChromeSetting (patched, extensions/
  // preload-privacy-patch.ts) calls these with the setting's name.
  const router = internals.ctx?.router as { handle?: (name: string, cb: Handler['callback']) => void } | undefined
  // Resolved per call: configuredPartitions gets the partition after this runs.
  const partition = (): string => getPartitionForSession(ses)
  const privacyArgs = (event: HandlerEvent, name: unknown): string => {
    if (!event.extension) throw new Error('chrome.privacy needs an extension context')
    if (!isPrivacySetting(name)) throw new Error(`Unknown privacy setting ${String(name)}`)
    return name
  }
  router?.handle?.('privacy.get', (event, name) => {
    const setting = privacyArgs(event, name)
    return getPrivacySetting(partition(), event.extension!.id, setting, browserPrivacyValue(setting))
  })
  router?.handle?.('privacy.set', (event, name, details) => {
    const setting = privacyArgs(event, name)
    setPrivacySetting(partition(), event.extension!.id, setting, (details as { value?: unknown } | undefined)?.value)
  })
  router?.handle?.('privacy.clear', (event, name) => {
    clearPrivacySetting(partition(), event.extension!.id, privacyArgs(event, name))
  })

  // Optional permissions an extension was granted outlast a restart (the
  // library keeps them in memory only), and permissions.remove takes them
  // back (the library's does nothing).
  const libRequest = handlers.get('permissions.request')?.callback
  if (libRequest) {
    // The library rejects a permission the manifest doesn't declare, and patchManifest strips
    // 'privacy', 'proxy'… from optional_permissions (Bitwarden's "default password manager" asks
    // for 'privacy'). patch-lib-deps removes that check only in dev: in a build the library sits
    // in app.asar and can't be rewritten. So whatever is requested counts as declared.
    const request: Handler['callback'] = (event, req) => {
      const entry = event.extension && internals.api?.permissions?.permissionMap?.get(event.extension.id)
      const asked = req && typeof req === 'object' ? (req as { permissions?: unknown; origins?: unknown }) : {}
      if (entry) {
        for (const [key, list] of [['declaredPermissions', asked.permissions], ['declaredExplicitOrigins', asked.origins]] as const) {
          if (!Array.isArray(list)) continue
          const declared = (entry[key] ??= [])
          for (const p of list) if (typeof p === 'string' && !declared.includes(p)) declared.push(p)
        }
      }
      return libRequest(event, req)
    }
    replace('permissions.request', () => async (event, req) => {
      const granted = await request(event, req)
      if (granted === true && event.extension && req && typeof req === 'object') {
        recordOptionalGrant(partition(), event.extension.id, req as { permissions?: string[]; origins?: string[] })
      }
      return granted
    })
    const regrant = (extension: Electron.Extension): void => {
      const grant = optionalGrant(partition(), extension.id)
      if (grant.permissions.length === 0 && grant.origins.length === 0) return
      Promise.resolve(request({ extension }, grant)).catch((err) =>
        log.warn('extensions: re-granting optional permissions failed', { id: extension.id, err: String(err) }),
      )
    }
    // After the library's own extension-loaded listener, which resets the
    // extension's permissions to its manifest's.
    ses.extensions.on('extension-loaded', (_e, extension) => regrant(extension))
    for (const extension of ses.extensions.getAllExtensions()) regrant(extension)
  }
  // Native messaging in pages. The library's router requires the permission in
  // manifest.permissions (Bitwarden's is optional) and its host launcher stats the host path,
  // which an MSIX app execution alias refuses. Our checks see optional grants.
  for (const name of ['runtime.connectNative', 'runtime.disconnectNative', 'runtime.sendNativeMessage']) {
    const handler = handlers.get(name)
    if (handler) handler.permission = undefined
  }
  replace('runtime.connectNative', () => (event, connectionId, application) => {
    if (!event.extension || !event.sender) throw new Error('runtime.connectNative needs an extension context')
    connectNativeForLibraryPage(
      partition(),
      event.extension.id,
      event.sender as unknown as Parameters<typeof connectNativeForLibraryPage>[2],
      String(connectionId),
      String(application),
    )
  })
  replace('runtime.disconnectNative', () => (_event, connectionId) => disconnectLibraryPage(String(connectionId)))
  replace('runtime.sendNativeMessage', () => (event, application, message) => {
    if (!event.extension) throw new Error('runtime.sendNativeMessage needs an extension')
    return sendNativeForLibraryPage(partition(), event.extension.id, String(application), message)
  })
  replace('permissions.remove', () => (event, req) => {
    if (!event.extension || !req || typeof req !== 'object') return false
    const removal = req as { permissions?: string[]; origins?: string[] }
    const grant = optionalGrant(partition(), event.extension.id)
    const permissions = (removal.permissions ?? []).filter((p) => grant.permissions.includes(p))
    const entry = internals.api?.permissions?.permissionMap?.get(event.extension.id)
    if (entry) entry.permissions = entry.permissions.filter((p) => !permissions.includes(p))
    revokeOptionalGrant(partition(), event.extension.id, { permissions, origins: removal.origins })
    return true
  })
}

// Tell every extension listening that a privacy setting changed, each with
// its own levelOfControl.
onPrivacySettingChanged((setting, changedIn) => {
  const eventName = `privacy.${setting}.onChange`
  for (const [ses, ext] of instances) {
    const partition = getPartitionForSession(ses)
    if (changedIn !== null && partition !== changedIn) continue
    const router = internalsOf(ext).ctx?.router
    const listening = new Set((router?.listeners?.get(eventName) ?? []).map((l) => l.extensionId))
    for (const extensionId of listening) {
      try {
        router?.sendEvent?.(extensionId, eventName, getPrivacySetting(partition, extensionId, setting, browserPrivacyValue(setting)))
      } catch (err) {
        log.warn('extensions: privacy onChange dispatch threw', { extensionId, setting, err: String(err) })
      }
    }
  }
})

export function getExtensionsFor(ses: Session): ElectronChromeExtensions | undefined {
  return instances.get(ses) ?? ElectronChromeExtensions.fromSession(ses)
}

/** Per-extension dynamic browser-action state surfaced to the renderer.
 *  Mirrors the shape of BrowserActionAPI.getState() entries plus an
 *  iconModified timestamp to bust the icon cache when chrome.action.setIcon
 *  fires from the SW. */
export interface BrowserActionEntry {
  id: string
  title?: string
  popup?: string
  text?: string
  color?: string
  iconModified?: number
  /** Per-tab overrides — same shape as the top-level fields. */
  tabs: Record<number, {
    title?: string
    popup?: string
    text?: string
    color?: string
    iconModified?: number
  }>
}

export interface BrowserActionState {
  activeTabId?: number
  actions: BrowserActionEntry[]
}

/** Read the BrowserAction state for a session and shape it for the renderer.
 *  We can't use the library's getState() directly because it strips the
 *  iconModified field — and we need that to drive the crx:// cache buster
 *  so the toolbar icon refreshes when the extension calls setIcon. */
// Shape of the library's internal action entries. Hoisted to module scope
// so both getBrowserActionStateForSession and subscribeBrowserActionUpdates
// can refer to it. The library's actionMap is private — this typing is the
// cost of not having a public API to subscribe to icon mutations.
type RawAction = {
  title?: string
  popup?: string
  text?: string
  color?: string
  iconModified?: number
  icon?: { path?: string | Record<string, string>; imageData?: unknown }
  tabs: Record<number, {
    title?: string
    popup?: string
    text?: string
    color?: string
    iconModified?: number
    icon?: { path?: string | Record<string, string>; imageData?: unknown }
  }>
}

export function getBrowserActionStateForSession(ses: Session): BrowserActionState {
  const ext = getExtensionsFor(ses)
  if (!ext) return { actions: [] }
  const internal = (ext as unknown as {
    api?: { browserAction?: { actionMap?: Map<string, RawAction>; getState?: () => { activeTabId?: number } } }
  }).api?.browserAction
  if (!internal?.actionMap) return { actions: [] }
  const actions: BrowserActionEntry[] = []
  for (const [id, raw] of internal.actionMap.entries()) {
    const tabs: Record<number, BrowserActionEntry['tabs'][number]> = {}
    for (const [tabId, t] of Object.entries(raw.tabs ?? {})) {
      tabs[Number(tabId)] = {
        title: t.title,
        popup: t.popup,
        text: t.text,
        color: t.color,
        iconModified: t.iconModified,
      }
    }
    actions.push({
      id,
      title: raw.title,
      popup: raw.popup,
      text: raw.text,
      color: raw.color,
      iconModified: raw.iconModified,
      tabs,
    })
  }
  const activeTabId = internal.getState?.().activeTabId
  return { activeTabId, actions }
}

/** Subscribe to browser-action updates for the given session. The library
 *  emits these whenever the actionMap mutates (chrome.action.setIcon /
 *  setBadgeText / setTitle / setPopup, plus tab-removed cleanups and the
 *  active-tab-changed event). We piggyback by injecting a fake observer
 *  into BrowserActionAPI's private observers Set — the library calls
 *  observer.send('browserAction.update') on each mutation, and we forward
 *  that to the supplied callback after pulling the latest state. */
export function subscribeBrowserActionUpdates(
  ses: Session,
  callback: (state: BrowserActionState) => void,
): () => void {
  const ext = getExtensionsFor(ses)
  if (!ext) return () => undefined
  const internal = (ext as unknown as {
    api?: { browserAction?: { observers?: Set<unknown>; actionMap?: Map<string, RawAction> } }
  }).api?.browserAction
  const observers = internal?.observers
  if (!observers) return () => undefined
  let firedCount = 0
  const fakeObserver = {
    isDestroyed: () => false,
    send: (channel: string) => {
      if (channel !== 'browserAction.update') return
      try {
        const state = getBrowserActionStateForSession(ses)
        firedCount++
        // Log every fire — we need to know whether runtime
        // chrome.action.setIcon / setBadgeText calls actually reach the
        // library and trigger an update. The first 3 are the per-extension
        // processExtension events at load time; anything past that is
        // a real runtime mutation we want to see. Include text/color and
        // the raw icon path so we can tell whether setBadgeText / setIcon
        // are being routed to actionMap with the right values.
        log.info('extensions: browser-action update', {
          count: firedCount,
          extCount: state.actions.length,
          activeTabId: state.activeTabId,
          actions: state.actions.map((a) => {
            const raw = internal?.actionMap?.get(a.id)
            const iconPath = raw?.icon?.path
            const iconPathSummary = typeof iconPath === 'string'
              ? iconPath
              : iconPath && typeof iconPath === 'object'
                ? Object.values(iconPath)[0]
                : null
            return {
              id: a.id,
              text: a.text,
              color: a.color,
              title: a.title,
              iconMod: a.iconModified,
              iconPath: iconPathSummary,
              tabKeys: Object.keys(a.tabs),
              perTab: Object.fromEntries(
                Object.entries(a.tabs).map(([k, t]) => [
                  k,
                  { text: t.text, color: t.color, title: t.title, iconMod: t.iconModified },
                ])
              ),
            }
          }),
        })
        callback(state)
      } catch (err) {
        log.warn('extensions: browser-action callback threw', String(err))
      }
    },
    once: () => undefined,
  }
  observers.add(fakeObserver)
  // Also fire one immediately so the renderer picks up whatever the
  // library has already discovered from manifest defaults.
  try { callback(getBrowserActionStateForSession(ses)) }
  catch (err) { log.warn('extensions: subscribeBrowserActionUpdates initial-fire threw', String(err)) }
  return () => { observers.delete(fakeObserver) }
}

/** Fire chrome.action.onClicked for a popup-less extension, as Chrome
 *  does on a toolbar click. Reaches into the library's router the same
 *  way the helpers above reach into BrowserActionAPI. Resolves false when
 *  the extension registers no onClicked listener — the click would do
 *  nothing, so the caller can fall back to something visible. */
export async function dispatchActionClicked(ses: Session, extensionId: string, chromeTabId: number): Promise<boolean> {
  return dispatchToListener(ses, extensionId, 'browserAction.onClicked', chromeTabId, (tab) => [tab])
}

/** Fire chrome.commands.onCommand(command, tab) for a keyboard shortcut. */
export async function dispatchExtensionCommand(
  ses: Session,
  extensionId: string,
  command: string,
  chromeTabId: number | null,
): Promise<boolean> {
  return dispatchToListener(ses, extensionId, 'commands.onCommand', chromeTabId, (tab) => [command, tab])
}

/** Send an extension event the way Chrome would: only if the extension
 *  listens for it, waking its worker first when needed. `args` builds the
 *  event arguments from the active tab's chrome.tabs details. */
async function dispatchToListener(
  ses: Session,
  extensionId: string,
  eventName: string,
  chromeTabId: number | null,
  args: (tab: unknown) => unknown[],
): Promise<boolean> {
  const internal = getExtensionsFor(ses) as unknown as {
    ctx?: {
      router?: {
        listeners?: Map<string, Array<{ extensionId: string }>>
        sendEvent?: (extensionId: string, eventName: string, ...args: unknown[]) => void
      }
      store?: { getTabById?: (id: number) => WebContents | undefined }
    }
    api?: { tabs?: { getTabDetails?: (tab: WebContents) => unknown } }
  } | undefined
  const router = internal?.ctx?.router
  if (typeof router?.sendEvent !== 'function') return false
  const hasListener = (): boolean =>
    !!router.listeners?.get(eventName)?.some((l) => l.extensionId === extensionId)
  if (!hasListener()) {
    // The router only learns listeners when the worker runs its top-level
    // code, and after an app restart the worker may still be idle (Chrome
    // remembers listeners across restarts; the library doesn't). Wake it
    // and give it a moment to register, as Chrome would for the event.
    try {
      await ses.serviceWorkers.startWorkerForScope(`chrome-extension://${extensionId}/`)
    } catch {
      return false // no service worker — nothing could be listening
    }
    const deadline = Date.now() + 1500
    while (!hasListener() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50))
    if (!hasListener()) {
      const events: string[] = []
      for (const [name, list] of router.listeners ?? []) {
        if (list.some((l) => l.extensionId === extensionId)) events.push(name)
      }
      log.info('extensions: no listener', { extensionId, eventName, events })
      return false
    }
  }
  const tab = chromeTabId === null ? undefined : internal?.ctx?.store?.getTabById?.(chromeTabId)
  const details = tab ? internal?.api?.tabs?.getTabDetails?.(tab) : undefined
  router.sendEvent(extensionId, eventName, ...args(details ?? (chromeTabId === null ? undefined : { id: chromeTabId })))
  log.info('extensions: event dispatched', { extensionId, eventName, chromeTabId })
  return true
}

/** Re-derive a tab's chrome.tabs details and fire tabs.onUpdated for what
 *  changed — the library's own path for navigation updates, used here
 *  when a tab moves between groups (changeInfo.groupId). */
export function notifyTabUpdated(wc: WebContents): void {
  const internal = getExtensionsFor(wc.session) as unknown as {
    api?: { tabs?: { onUpdated?: (tabId: number) => void } }
  } | undefined
  try {
    internal?.api?.tabs?.onUpdated?.(wc.id)
  } catch (err) {
    log.warn('extensions: tabs.onUpdated refresh threw', { tabId: wc.id, err: String(err) })
  }
}
