import { Button, IconButton, Count } from '@bedware/ui'
import { useState, useRef, useEffect, useLayoutEffect, useMemo } from 'react'
import { useAppStore, saveStateNow, findWorkspaceCandidates, buildBookmarkHTML } from '../store/app-store'
import { log } from '../lib/log'
import { PROFILE_COLOURS, nextProfileColour, profileColour } from '../lib/profile-colour'
import { InputDialog } from './InputDialog'
import { Omnibox } from './Omnibox'
import { ConfirmDialog } from './ConfirmDialog'
import { CertificatePopup } from './CertificatePopup'
import { SiteInfoPopup, forgetSiteInfoResets } from './SiteInfoPopup'
import { DarkPagesButton } from './DarkPagesButton'
import { ImportWorkspaceDialog } from './ImportWorkspaceDialog'
import { ExportWorkspaceDialog } from './ExportWorkspaceDialog'
import type { Workspace, WorkspaceCandidate } from '../store/types'
import type { DropdownAction, DropdownEvent, DropdownSpec, IconName } from './dropdown-protocol'
import { openDropdownAsync } from './dropdown-protocol'
import {
  ChevronLeft, ChevronRight, RotateCw, X, ChevronDown,
  User, Layout, Lock, Unlock, ShieldAlert,
  Menu, Check, Puzzle, Download as DownloadIcon,
  RefreshCw, ArrowDown,
} from 'lucide-react'
import type { DownloadEntry } from '../App'
import type { VimMode } from '../lib/vim-mode'
import { VimModeBadge } from './VimModeBadge'
import { ModeEdge } from './ModeEdge'
import { WorkspaceStats } from './WorkspaceStats'
import { HEADER_HINT_BOTTOM_RIGHT, HeaderHintsContext, useHeaderHint } from './HeaderHint'
import { useWindowVimKeymap } from '../lib/window-vim-keymap'
import { toggleHelpPanel, useHelpPanelStore } from '../lib/help-panel'
import { useUrlEditorStore } from '../lib/url-editor'
import { actionHint, type HintSettings } from '../lib/shortcut-hints'
import { BANGS_URL, DOWNLOADS_URL, internalPageOf, isInternalUrl } from '../lib/internal-pages'
import { autoReloadLabel, parseAutoReloadInterval, setAutoReload, useAutoReloadStore } from '../lib/auto-reload'
import { showNotice } from '../lib/notice'
import { requestExtensionInstall } from '../lib/extension-install'
import { isNewerVersion } from '../lib/extension-version'
import { runAction } from '../lib/run-action'
import { vimKeyCaps } from './KeyHints'

// Trigger-side icon registry. Only the icons used on dropdown trigger
// buttons appear here — row icons are resolved inside the popup window
// (see ICONS in DropdownMenuContent.tsx).
const TRIGGER_ICONS: Partial<Record<IconName, typeof User>> = {
  User, Layout, Menu,
}
function resolveTriggerIcon(name: IconName): typeof User {
  return TRIGGER_ICONS[name] ?? User
}

interface Props {
  windowWorkspaceId: string | null
  sidebarVisible: boolean
  /** Active tab's page is in HTML fullscreen (video playback) — the bar
   *  stays visible but re-themes to pure black via [data-cinema]. */
  pageFullscreen?: boolean
  /** Vim's current mode, shown in the address bar; null for the beat at
   *  launch before Vim starts (App.tsx). */
  vimMode?: VimMode | null
  /** Unfinished key sequence typed in COMMAND mode. */
  vimPending?: string
  /** No popup over the window: the buttons may show their keys (while the
   *  keys' help is open). */
  hintsOn?: boolean
  onToggleSidebar: () => void
  onOpenSettings: () => void
  onOpenAbout: () => void
  onOpenSearch: () => void
  /** Settings → Extensions; with an id, that extension's details open. */
  onManageExtensions: (extensionId?: string) => void
  /** Settings, at Dark pages. */
  onOpenDarkPagesSettings: () => void
  /** Settings → Site permissions. */
  onOpenSiteSettings: () => void
}

// Stable opener id per Dropdown / AppMenu instance. Echoed back on every
// dropdown event so multiple components can share the global event channel
// (and the popup window) without listeners crossing wires. Falls back to a
// non-crypto id when crypto.randomUUID isn't available.
function useOpenerId(): string {
  const ref = useRef<string>('')
  if (!ref.current) {
    ref.current = (typeof crypto !== 'undefined' && 'randomUUID' in crypto)
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2)
  }
  return ref.current
}

// Subscribes to dropdown events and dispatches only the ones tagged with the
// caller's opener id. Subscribes for the lifetime of the component (not just
// while open) so the synthetic 'cancel' that arrives when our dropdown is
// superseded by another can still update our state.
function useDropdownEvents(openerId: string, handler: (evt: DropdownEvent) => void): void {
  const handlerRef = useRef(handler)
  handlerRef.current = handler
  useEffect(() => {
    const cleanup = window.electronAPI.onDropdownEvent?.((evt: unknown) => {
      const e = evt as DropdownEvent
      if (e.openerId !== openerId) return
      handlerRef.current(e)
    })
    return cleanup
  }, [openerId])
}

// Capture the parent renderer's current theme so the popup window can mirror
// it on its own <html>. CSS variables live on the popup's document, not the
// parent's, so they have to be re-applied per window.
function readThemeAttrs(): { theme?: string; themeVariant?: string } {
  const root = document.documentElement
  return {
    theme: root.getAttribute('data-theme') ?? undefined,
    themeVariant: root.getAttribute('data-theme-variant') ?? undefined,
  }
}

// The auto-reload menu's rows: seconds, label, the row's own key. The
// seconds rows go 1, 2, 3, 4 in order — the row's number, not its seconds:
// the owner wants them under the left hand, not a 0 at the keyboard's far
// end — and the minute and Custom… keep their letters.
const AUTO_RELOAD_CHOICES: ReadonlyArray<readonly [number, string, string]> = [
  [1, 'Every second', '1'],
  [5, 'Every 5 seconds', '2'],
  [10, 'Every 10 seconds', '3'],
  [30, 'Every 30 seconds', '4'],
  [60, 'Every minute', 'm'],
]

interface DropdownTriggerProps {
  iconName: IconName
  items: { id: string; name: string; color?: string }[]
  value: string | null
  onChange: (id: string) => void
  onDelete?: (id: string, name: string) => void
  onEdit?: (id: string, name: string) => void
  onReorder?: (sourceId: string, sourceIndex: number, targetIndex: number) => void
  label: string
  onNew?: () => void
  newLabel?: string
  canDelete?: boolean
  // Extra action rows shown below the items + "New" button. Each gets a
  // stable id used to route the popup's 'action' event back to its onClick.
  // `disabled` mirrors the IPC DropdownAction flag so callers can grey out
  // actions whose preconditions aren't met (e.g. Export with zero workspaces).
  actions?: { id: string; label: string; iconName: IconName; onClick: () => void; disabled?: boolean; disabledTitle?: string }[]
  /** A window event that opens it with the keyboard on it (Vim's oP / oW,
   *  sent by App.tsx). */
  openEvent?: string
  /** The command that opens it from the keys, whose key it shows while
   *  the help is open (HeaderHint.tsx). */
  keyCommand: string
}

function Dropdown(props: DropdownTriggerProps) {
  const { iconName, items, value, onChange, onDelete, onEdit, onReorder, label, onNew, newLabel, canDelete, actions, openEvent, keyCommand } = props
  const openerId = useOpenerId()
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLDivElement>(null)
  // Whether the popup was open at the instant the trigger was pressed. Captured
  // on mousedown because clicking the trigger steals focus from the popup, whose
  // blur fires a 'cancel' that flips `open` to false before onClick runs — see
  // handleToggle for why reading `open` alone would re-open instead of close.
  const pressedOpenRef = useRef(false)
  const Icon = resolveTriggerIcon(iconName)
  const selected = items.find((i) => i.id === value)

  useDropdownEvents(openerId, (evt) => {
    switch (evt.type) {
      case 'select': onChange(evt.id); break
      case 'edit': onEdit?.(evt.id, evt.name); break
      case 'delete': onDelete?.(evt.id, evt.name); break
      case 'reorder': onReorder?.(evt.sourceId, evt.sourceIndex, evt.targetIndex); break
      case 'new': onNew?.(); break
      case 'action': {
        const action = actions?.find((a) => a.id === evt.actionId)
        action?.onClick()
        break
      }
      case 'cancel': break
    }
    if (evt.type !== 'reorder') setOpen(false)
  })

  /** Drops the list. One opened from the keys takes them: j/k walk the
   *  rows (the current one first), Enter picks, r renames, d deletes, n
   *  makes a new one (DropdownMenuContent). */
  const openList = (keyboard: boolean): void => {
    const el = triggerRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const spec: DropdownSpec = {
      openerId,
      kind: 'list',
      anchor: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
      ...readThemeAttrs(),
      iconName,
      selectedId: value,
      items,
      reorder: !!onReorder,
      editable: !!onEdit,
      deletable: !!onDelete,
      canDelete,
      newAction: onNew ? { label: newLabel || 'Create New' } : undefined,
      actions: actions?.map((a): DropdownAction => ({
        id: a.id,
        label: a.label,
        iconName: a.iconName,
        ...(a.disabled ? { disabled: true } : {}),
        ...(a.disabledTitle ? { disabledTitle: a.disabledTitle } : {}),
      })),
      ...(keyboard ? { keyboard: true } : {}),
    }
    window.electronAPI.openDropdown?.(spec)
    setOpen(true)
  }

  const handleToggle = (keyboard: boolean): void => {
    // `open` can be a stale false here: the same click that's toggling the menu
    // also blurred the popup, and the resulting 'cancel' already flipped `open`.
    // pressedOpenRef (set on mousedown, before that cancel can land) is the
    // race-free signal for "was it open when pressed?".
    const wasOpen = open || pressedOpenRef.current
    pressedOpenRef.current = false
    if (wasOpen) {
      window.electronAPI.closeDropdown?.()
      setOpen(false)
      return
    }
    openList(keyboard)
  }

  // From the keys (App.tsx sends the event): asked again while it's up, the
  // popup takes the same opener's spec in place.
  const openListRef = useRef(openList)
  openListRef.current = openList
  useEffect(() => {
    if (!openEvent) return
    const onOpen = (): void => openListRef.current(true)
    window.addEventListener(openEvent, onOpen)
    return () => window.removeEventListener(openEvent, onOpen)
  }, [openEvent])
  // Its key (oP / oW), while the help is open.
  const hint = useHeaderHint(keyCommand)

  return (
    <div ref={triggerRef} className="relative" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
      {hint}
      <Button variant="bare"
        aria-expanded={open}
        onMouseDown={() => { pressedOpenRef.current = open }}
        // A click with no press behind it (detail 0) came from the keys —
        // Enter on the focused button, a ; label — so the list comes up
        // keyboard-driven.
        onClick={(e) => handleToggle(e.detail === 0)}
        className="shrink-0"
      >
        {/* A profile's colour, its tile as in its menu; else the button's
            own, which turns with its plate. */}
        {selected?.color ? (
          <span
            data-group-container=""
            className="flex size-4 items-center justify-center rounded-[3px]"
            style={{ ['--gc' as string]: selected.color, backgroundColor: 'var(--gc-resolved)', color: 'var(--gc-text)' }}
          >
            <Icon size={10} strokeWidth={2.5} />
          </span>
        ) : <Icon size={13} />}
        <span className="max-w-[100px] truncate">{selected?.name || label}</span>
        <ChevronDown size={12} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </Button>
    </div>
  )
}

interface ExtensionInfo {
  id: string
  name: string
  version: string
  enabled: boolean
  pinned: boolean
  hasAction: boolean
  hasOptionsPage: boolean
  iconUrl?: string | null
  actionDefaultTitle?: string
}

/** Regex for the 32-char [a-p] Chrome/Edge extension ID, matched at the
 *  end of a detail path. Shared between store detection and the badge. */
const STORE_DETAIL_REGEX =
  /^https?:\/\/(?:chromewebstore\.google\.com|chrome\.google\.com\/webstore|microsoftedge\.microsoft\.com\/addons)\/(?:detail|webstore\/detail)\/[^/]+\/([a-p]{32})/i

function extractExtensionIdFromStoreUrl(url: string | undefined): string | null {
  if (!url) return null
  const m = url.match(STORE_DETAIL_REGEX)
  return m ? m[1] : null
}

/** The store listing's button, on a Chrome Web Store or Edge Add-ons detail
 *  page: both stores refuse their own Install outside Chrome/Edge. Not
 *  installed: Install. Installed: a state, as other browsers show it — a
 *  click opens it in Settings, the right click has Reinstall; with a newer
 *  version in the store it offers the update. */
function StoreInstallBadge({ activeTabUrl, onManageExtensions }: {
  activeTabUrl: string | undefined
  onManageExtensions: (extensionId?: string) => void
}) {
  const [state, setState] = useState<'idle' | 'installing' | 'ok' | { error: string }>('idle')
  const [installed, setInstalled] = useState<ExtensionInfo[]>([])
  const [storeVersion, setStoreVersion] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const extensionId = extractExtensionIdFromStoreUrl(activeTabUrl)
  useEffect(() => { setState('idle') }, [extensionId])

  useEffect(() => {
    const api = window.electronAPI
    void api.listExtensions?.().then((list) => setInstalled((list as ExtensionInfo[]) || []))
    return api.onExtensionsChanged?.((list) => setInstalled((list as ExtensionInfo[]) || []))
  }, [])

  const current = extensionId ? installed.find((e) => e.id === extensionId) : undefined
  // Asked of the store only for an installed one: the install prompt reads
  // the version from the download anyway.
  const installedVersion = current?.version
  useEffect(() => {
    setStoreVersion(null)
    if (!extensionId || !installedVersion) return
    let alive = true
    window.electronAPI.extensionStoreVersion?.(extensionId)
      .then((v) => { if (alive) setStoreVersion(v ?? null) })
      .catch((err: unknown) => log.warn('store-version failed', err))
    return () => { alive = false }
  }, [extensionId, installedVersion])

  const install = async (): Promise<void> => {
    if (!extensionId || state === 'installing') return
    setState('installing')
    try {
      if ((await requestExtensionInstall(extensionId)) === 'cancelled') {
        setState('idle')
        return
      }
      setState('ok')
      setTimeout(() => setState('idle'), 3500)
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      setState({ error: msg })
      setTimeout(() => setState('idle'), 6000)
    }
  }

  if (!extensionId) return null

  const update = current && storeVersion && isNewerVersion(storeVersion, current.version) ? storeVersion : null

  const openMenu = async (e: React.MouseEvent): Promise<void> => {
    e.preventDefault()
    if (!current || state === 'installing') return
    const actions: DropdownAction[] = [
      update
        ? { id: 'install', label: `Update to v${update}`, iconName: 'Download' }
        : { id: 'install', label: 'Reinstall', iconName: 'RotateCw' },
      { id: 'manage', label: 'Manage extension', iconName: 'Settings', divider: 'before' },
    ]
    setMenuOpen(true)
    const result = await openDropdownAsync({
      kind: 'menu',
      position: { x: e.clientX, y: e.clientY },
      ...readThemeAttrs(),
      header: `${current.name} · v${current.version}`,
      actions,
    }).finally(() => setMenuOpen(false))
    if (!result || result.type !== 'action') return
    if (result.actionId === 'install') await install()
    else if (result.actionId === 'manage') onManageExtensions(current.id)
  }

  let label: string
  let title: string
  let variant: 'primary' | 'danger' = 'primary'
  let icon = <Puzzle size={13} />
  let installedState = false
  if (state === 'installing') {
    label = 'Installing…'
    title = 'Installing this extension'
  } else if (typeof state === 'object') {
    label = 'Install failed'
    title = state.error
    variant = 'danger'
  } else if (update) {
    label = `Update to v${update}`
    title = `Installed v${current!.version} — the store has v${update}. Right-click for more.`
  } else if (current || state === 'ok') {
    label = 'Installed'
    title = current ? `Installed v${current.version} — click for its settings, right-click to reinstall` : 'Installed'
    icon = <Check size={13} />
    installedState = true
  } else {
    label = 'Install this extension'
    title = 'Download and install this extension into Vimperium'
  }

  return (
    <Button
      variant={variant}
      icon={icon}
      className="relative shrink-0"
      aria-expanded={current ? menuOpen : undefined}
      onClick={() => {
        if (current && !update && state !== 'installing') onManageExtensions(current.id)
        else void install()
      }}
      onContextMenu={(e) => { void openMenu(e) }}
      disabled={state === 'installing'}
      title={title}
      // @bedware/ui's Button has no success variant: the primary plate, green.
      style={{
        WebkitAppRegion: 'no-drag',
        ...(installedState ? {
          '--bw-plate': 'var(--bw-success)',
          '--bw-plate-pressed': 'var(--bw-success-edge)',
          '--bw-plate-edge': 'var(--bw-success-edge)',
          '--bw-plate-outline': 'transparent',
          // The red plate's text flips as the greens do: black on the dark
          // theme's light green, white on the light themes' dark one.
          '--bw-on-plate': 'var(--bw-on-error)',
        } : {}),
      } as React.CSSProperties}
    >
      {label}
    </Button>
  )
}

/** Render a leading "Manage extensions" button followed by the pinned,
 *  enabled extensions that declare `action` as clickable icons. Click an
 *  icon to toggle its popup; right-click opens a Chrome-style context menu
 *  (pin/unpin, disable, options, remove, manage). */
/** Live, per-extension state pushed by main from the BrowserActionAPI in
 *  electron-chrome-extensions. Mirrors what chrome.action.setIcon /
 *  setBadgeText / setTitle / setPopup mutate. */
interface BrowserActionEntry {
  id: string
  title?: string
  popup?: string
  text?: string
  color?: string
  iconModified?: number
  tabs: Record<number, {
    title?: string
    popup?: string
    text?: string
    color?: string
    iconModified?: number
  }>
}
interface BrowserActionState {
  partition: string | null
  activeTabId?: number
  actions: BrowserActionEntry[]
}

function ExtensionActions({
  activeTabId,
  onManageExtensions,
}: {
  activeTabId: string | null
  /** Settings → Extensions; with an id, that extension's details open. */
  onManageExtensions: (extensionId?: string) => void
}) {
  const [extensions, setExtensions] = useState<ExtensionInfo[]>([])
  const [actionState, setActionState] = useState<BrowserActionState>({
    partition: null,
    actions: [],
  })
  // Which extension's popup is currently open (one per window). Tracked so
  // the icon can render a pressed state and so a second click on the same
  // icon hits the toggle path.
  const [openPopupId, setOpenPopupId] = useState<string | null>(null)
  // The extension whose own menu is up: its button is lit, so h / l in the
  // menu show which one it went on to.
  const [menuExtId, setMenuExtId] = useState<string | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const buttonRefs = useRef<Map<string, HTMLButtonElement>>(new Map())
  const manageRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const api = (window as any).electronAPI
    if (!api?.listExtensions) return
    api.listExtensions().then((list: ExtensionInfo[]) => setExtensions(list || []))
    const cleanupChange = api.onExtensionsChanged?.((list: ExtensionInfo[]) => setExtensions(list || []))
    const cleanupOpen = api.onExtensionPopupOpened?.((p: { extensionId: string }) =>
      setOpenPopupId(p.extensionId)
    )
    const cleanupClose = api.onExtensionPopupClosed?.(() => setOpenPopupId(null))
    // Prime + subscribe to dynamic browser-action state so chrome.action.setIcon
    // / setBadgeText updates immediately reflect on the toolbar icon.
    api.getBrowserActionState?.().then((p: { partition: string | null; state: { activeTabId?: number; actions: BrowserActionEntry[] } } | null) => {
      if (p) setActionState({ partition: p.partition, activeTabId: p.state.activeTabId, actions: p.state.actions })
    })
    const cleanupAction = api.onBrowserActionState?.((p: { partition: string; activeTabId?: number; actions: BrowserActionEntry[] }) => {
      log.event('toolbar.onBrowserActionState', {
        partition: p.partition,
        activeTabId: p.activeTabId,
        actions: (p.actions || []).map((a) => ({
          id: a.id,
          text: a.text,
          color: a.color,
          iconMod: a.iconModified,
        })),
      })
      setActionState({ partition: p.partition, activeTabId: p.activeTabId, actions: p.actions })
    })
    return () => { cleanupChange?.(); cleanupOpen?.(); cleanupClose?.(); cleanupAction?.() }
  }, [])

  // When the open popup's extension gets unpinned/uninstalled/disabled, ask
  // main to close it so the floating panel doesn't outlive its anchor.
  useEffect(() => {
    if (!openPopupId) return
    const stillVisible = extensions.some(
      (e) => e.id === openPopupId && e.enabled && e.pinned && e.hasAction
    )
    if (!stillVisible) {
      const api = (window as any).electronAPI
      api?.closeExtensionPopup?.()
    }
  }, [extensions, openPopupId])

  // Close the popup on any mousedown in the renderer that isn't on the
  // open icon's button (clicking the icon itself goes through the toggle
  // path). Tab clicks are handled main-side via webContents 'input-event'.
  useEffect(() => {
    if (!openPopupId) return
    const onMouseDown = (e: MouseEvent): void => {
      const btn = buttonRefs.current.get(openPopupId)
      if (btn && btn.contains(e.target as Node)) return
      const api = (window as any).electronAPI
      api?.closeExtensionPopup?.()
    }
    document.addEventListener('mousedown', onMouseDown, true)
    return () => document.removeEventListener('mousedown', onMouseDown, true)
  }, [openPopupId])

  const visible = extensions.filter((e) => e.enabled && e.hasAction && (e.pinned ?? true))

  const buttonAnchor = (id: string): { x: number; y: number; width: number; height: number } => {
    // An unpinned extension's popup hangs off the extensions button.
    const btn = buttonRefs.current.get(id) ?? manageRef.current
    if (!btn) return { x: 0, y: 0, width: 0, height: 0 }
    const r = btn.getBoundingClientRect()
    return { x: r.left, y: r.top, width: r.width, height: r.height }
  }

  const handleClick = (ext: ExtensionInfo): void => {
    const api = (window as any).electronAPI
    const anchor = buttonAnchor(ext.id)
    api?.openExtensionAction?.(ext.id, activeTabId, anchor).then((result: string) => {
      if (result === 'no-popup') {
        // No popup declared — fall back to the options page, which is what
        // Chrome does when `default_popup` is empty.
        api?.openExtensionOptions?.(ext.id)
      }
    })
  }

  // A keyboard shortcut bound to the extension's action (Settings →
  // Extensions) works like clicking its icon.
  const commandActionRef = useRef<(id: string) => void>(() => {})
  commandActionRef.current = (id) => {
    const ext = extensions.find((e) => e.id === id && e.enabled)
    if (ext) handleClick(ext)
  }
  useEffect(() => {
    const api = (window as any).electronAPI
    return api?.onExtensionCommandAction?.((id: string) => commandActionRef.current(id))
  }, [])

  // Vim's oe (App.tsx sends the event), or a click on the puzzle button,
  // either button: a menu of the extensions with an action, pinned or not,
  // with the keyboard on it. An extension's key (or Enter) is a click on
  // its icon; Shift with that key (or Shift+Enter) opens its own menu —
  // pin, options, disable, remove. Manage Extensions is Settings'.
  const extensionsMenuClosedAt = useRef(0)
  const [extensionsMenuOpen, setExtensionsMenuOpen] = useState(false)
  const openExtensionsMenuRef = useRef<() => Promise<void>>(async () => {})
  openExtensionsMenuRef.current = async () => {
    const r = manageRef.current?.getBoundingClientRect()
    if (!r) return
    const withAction = extensions.filter((ext) => ext.enabled && ext.hasAction)
    const actions: DropdownAction[] = withAction.map((ext) => ({ id: `open:${ext.id}`, shiftId: `menu:${ext.id}`, label: ext.name, iconName: 'Puzzle' }))
    actions.push({ id: 'manage', label: 'Manage Extensions', iconName: 'Settings', ...(actions.length > 0 ? { divider: 'before' as const } : {}) })
    setExtensionsMenuOpen(true)
    const result = await openDropdownAsync({
      kind: 'menu',
      anchor: { x: r.left, y: r.top, width: r.width, height: r.height },
      ...readThemeAttrs(),
      header: withAction.length > 0 ? 'Extensions — Shift+key: its menu' : 'Extensions',
      actions,
      keyboard: true,
    }).finally(() => setExtensionsMenuOpen(false))
    extensionsMenuClosedAt.current = Date.now()
    if (!result || result.type !== 'action') return
    if (result.actionId === 'manage') {
      onManageExtensions()
      return
    }
    const ext = withAction.find((e) => result.actionId === `open:${e.id}` || result.actionId === `menu:${e.id}`)
    if (!ext) return
    if (result.actionId.startsWith('menu:')) await openExtensionMenu(ext, { anchor: buttonAnchor(ext.id), keyboard: true })
    else handleClick(ext)
  }
  /** A click on the puzzle button. The press that closed the menu (it took
   *  the popup's focus) isn't one to open it again. */
  const toggleExtensionsMenu = (): void => {
    if (Date.now() - extensionsMenuClosedAt.current < 250) return
    openExtensionsMenuRef.current().catch((err: unknown) => log.warn('extensions menu failed', err))
  }
  useEffect(() => {
    const onOpen = (): void => {
      openExtensionsMenuRef.current().catch((err: unknown) => log.warn('extensions menu failed', err))
    }
    window.addEventListener('vimperium-open-extensions-menu', onOpen)
    return () => window.removeEventListener('vimperium-open-extensions-menu', onOpen)
  }, [])

  const handleContextMenu = (ext: ExtensionInfo, e: React.MouseEvent): Promise<void> => {
    e.preventDefault()
    e.stopPropagation()
    return openExtensionMenu(ext, { position: { x: e.clientX, y: e.clientY } })
  }

  /** An extension's own menu — what a click on it does, its keyboard
   *  shortcuts, pin, options, disable, remove: at the pointer (a right
   *  click on its button), or hung off its button with the keyboard on it
   *  (Shift with its key in the extensions menu), where h and l go to the
   *  pinned extension before and after it. */
  const openExtensionMenu = async (
    ext: ExtensionInfo,
    place: { position: { x: number; y: number } } | { anchor: { x: number; y: number; width: number; height: number }; keyboard: true },
  ): Promise<void> => {
    const api = (window as any).electronAPI
    const isPinned = ext.pinned ?? true
    // Whether it has commands to give keys to (Settings → Extensions).
    let hasCommands = false
    try {
      const list: Array<{ extensionId: string; commands: unknown[] }> = (await api?.listExtensionCommands?.()) ?? []
      hasCommands = (list.find((e) => e.extensionId === ext.id)?.commands.length ?? 0) > 0
    } catch (err) {
      log.warn('extension menu: listing its commands failed', err)
    }
    const actions: DropdownAction[] = []
    if (ext.hasAction) {
      actions.push({ id: 'open', label: `Open ${ext.name}`, iconName: 'Puzzle' })
    }
    if (hasCommands) {
      actions.push({ id: 'shortcuts', label: 'Keyboard shortcuts…', iconName: 'Settings' })
    }
    actions.push({
      id: isPinned ? 'unpin' : 'pin',
      label: isPinned ? 'Unpin from toolbar' : 'Pin to toolbar',
      iconName: isPinned ? 'PinOff' : 'Pin',
      ...(actions.length > 0 ? { divider: 'before' as const } : {}),
    })
    if (ext.hasOptionsPage) {
      actions.push({ id: 'options', label: 'Options', iconName: 'Settings' })
    }
    actions.push({ id: 'disable', label: 'Disable extension', iconName: 'EyeOff', divider: 'before' })
    actions.push({ id: 'remove', label: 'Remove from Vimperium', iconName: 'Trash2', destructive: true })
    actions.push({ id: 'manage', label: 'Manage extensions', iconName: 'Puzzle', divider: 'before' })

    // From the keyboard: its neighbours among the pinned ones.
    const at = 'keyboard' in place ? visible.findIndex((e) => e.id === ext.id) : -1
    const before = at > 0 ? visible[at - 1] : undefined
    const after = at !== -1 ? visible[at + 1] : undefined

    setMenuExtId(ext.id)
    const result = await openDropdownAsync({
      kind: 'menu',
      ...place,
      ...readThemeAttrs(),
      header: ext.name,
      actions,
      ...(before || after ? { sideways: { ...(before ? { prev: 'side:prev' } : {}), ...(after ? { next: 'side:next' } : {}) } } : {}),
    })
    // Its neighbour's menu, opened below, lights its own button.
    setMenuExtId((id) => (id === ext.id ? null : id))
    if (!result || result.type !== 'action') return
    switch (result.actionId) {
      case 'open':
        handleClick(ext)
        break
      case 'shortcuts':
        onManageExtensions(ext.id)
        break
      case 'side:prev':
      case 'side:next': {
        const to = result.actionId === 'side:prev' ? before : after
        if (to) await openExtensionMenu(to, { anchor: buttonAnchor(to.id), keyboard: true })
        break
      }
      case 'pin':
        await api?.setExtensionPinned?.(ext.id, true)
        break
      case 'unpin':
        await api?.setExtensionPinned?.(ext.id, false)
        break
      case 'options':
        await api?.openExtensionOptions?.(ext.id)
        break
      case 'disable':
        await api?.setExtensionEnabled?.(ext.id, false)
        break
      case 'remove':
        await api?.uninstallExtension?.(ext.id)
        break
      case 'manage':
        onManageExtensions()
        break
    }
  }

  // The puzzle's key (oe, the extensions' menu), while the help is open.
  const manageHint = useHeaderHint('extensions-menu')

  return (
    <div
      ref={containerRef}
      className="flex shrink-0 items-center gap-1 overflow-visible"
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
    >
      {/* The puzzle button: the extensions' menu, on either mouse button.
          Always shown, pinned extensions or not: the menu's last row is the
          way into Settings → Extensions. */}
      <IconButton bare size={32}
        ref={manageRef}
        onClick={toggleExtensionsMenu}
        onContextMenu={(e) => {
          e.preventDefault()
          toggleExtensionsMenu()
        }}
        label="Extensions"
        aria-expanded={extensionsMenuOpen}
        className="relative shrink-0"
      >
        {manageHint}
        <Puzzle size={15} />
      </IconButton>
      {visible.map((ext) => {
        const isOpen = openPopupId === ext.id
        const action = actionState.actions.find((a) => a.id === ext.id)
        // Per-tab override beats the action-global value beats the manifest
        // default — same precedence chrome.action follows. Renderer doesn't
        // know its own tabId, but the library's getState carries the
        // active-tab id from the *partition* this window owns, which is what
        // we want anyway.
        const tabState = action && actionState.activeTabId != null
          ? action.tabs[actionState.activeTabId]
          : undefined
        const dynamicTitle = tabState?.title ?? action?.title
        const dynamicText = tabState?.text ?? action?.text
        const dynamicColor = tabState?.color ?? action?.color ?? 'var(--bw-text-dim)'
        const iconModified = tabState?.iconModified ?? action?.iconModified
        // Use the library's crx:// route when we have a live action entry
        // for this extension — that way chrome.action.setIcon is reflected
        // immediately. Fall back to the static manifest iconUrl otherwise.
        let iconSrc: string | null | undefined = ext.iconUrl
        if (action && actionState.partition) {
          const params = new URLSearchParams({
            tabId: actionState.activeTabId != null ? `${actionState.activeTabId}` : '-1',
            partition: actionState.partition,
          })
          if (iconModified) params.set('t', String(iconModified))
          iconSrc = `crx://extension-icon/${ext.id}/32/2?${params.toString()}`
        }
        return (
          <span key={ext.id} className="relative flex shrink-0">
          <IconButton bare
            size={32}
            pressed={isOpen || menuExtId === ext.id ? true : undefined}
            className="relative shrink-0 overflow-hidden"
            ref={(el) => {
              if (el) buttonRefs.current.set(ext.id, el)
              else buttonRefs.current.delete(ext.id)
            }}
            onClick={() => handleClick(ext)}
            onContextMenu={(e) => handleContextMenu(ext, e)}
            label={dynamicTitle || ext.actionDefaultTitle || ext.name}
          >
            {iconSrc ? (
              <img
                src={iconSrc}
                alt=""
                className="w-5 h-5"
                onError={(e) => {
                  // Fall back to the static manifest icon if the dynamic
                  // crx:// fetch fails (icon not yet processed, partition
                  // closed, etc.). Hides the broken-image glyph either way.
                  const img = e.currentTarget as HTMLImageElement
                  if (ext.iconUrl && img.src !== ext.iconUrl) {
                    img.src = ext.iconUrl
                  } else {
                    img.style.display = 'none'
                  }
                }}
              />
            ) : (
              <Puzzle size={15} />
            )}
            {dynamicText ? (
              <span
                className="absolute bottom-0 right-0 text-[9px] leading-none font-semibold px-[3px] py-[1px] rounded-sm text-white pointer-events-none"
                style={{ backgroundColor: dynamicColor }}
              >
                {dynamicText}
              </span>
            ) : null}
          </IconButton>
          </span>
        )
      })}
    </div>
  )
}

function AppMenu({ sidebarVisible, onToggleSidebar, onOpenSettings, onOpenAbout, onOpenSearch, onOpenDownloads }: { sidebarVisible: boolean; onToggleSidebar: () => void; onOpenSettings: () => void; onOpenAbout: () => void; onOpenSearch: () => void; onOpenDownloads: () => void }) {
  const openerId = useOpenerId()
  const [open, setOpen] = useState(false)
  // A dev build says so on the button, which has no label to say it in.
  const [devBuild, setDevBuild] = useState(false)
  // Live updater phase, surfaced as a small badge on the Menu button (replacing
  // the old floating toast): 'checking' → spinner, an update in flight
  // ('available' / 'downloading' / 'downloaded') → down-arrow, else nothing.
  const [updatePhase, setUpdatePhase] = useState<string>('idle')
  // Live settings so the menu's shortcut hints reflect the user's own Vim
  // keymap rather than the default one. Loaded on mount
  // and refreshed whenever settings are saved from anywhere.
  const [hintSettings, setHintSettings] = useState<HintSettings | null>(null)
  const triggerRef = useRef<HTMLDivElement>(null)
  // See Dropdown's pressedOpenRef: captures the open-state on mousedown so the
  // toggle isn't fooled by the blur-driven 'cancel' that races the click.
  const pressedOpenRef = useRef(false)

  // Subscribe to updater status. The main process marks unpacked / dev builds
  // with phase 'unsupported'; otherwise phases flow checking → available →
  // downloading → downloaded (or not-available / error).
  useEffect(() => {
    const api = (window as any).electronAPI
    if (!api) return
    api.getUpdaterStatus?.().then((s: { phase?: string } | null) => {
      if (s?.phase) setUpdatePhase(s.phase)
    })
    const cleanup = api.onUpdaterStatus?.((s: { phase?: string }) => {
      setUpdatePhase(s?.phase ?? 'idle')
    })
    return cleanup
  }, [])

  useEffect(() => {
    const api = (window as any).electronAPI
    if (!api?.loadSettings) return
    api.loadSettings().then((s: HintSettings | null) => {
      if (s) setHintSettings(s)
    })
    const cleanup = api.onSettingsUpdated?.((s: HintSettings) => {
      if (s) setHintSettings(s)
    })
    return cleanup
  }, [])

  useEffect(() => {
    window.electronAPI.getAppPaths?.().then((paths) => {
      if (paths?.appName === 'Vimperium Dev') setDevBuild(true)
    }).catch((err: unknown) => log.warn('app-menu: getAppPaths failed', err))
  }, [])

  const updatesUnsupported = updatePhase === 'unsupported'
  const updateChecking = updatePhase === 'checking'
  const updateReady = updatePhase === 'downloaded'
  // "A new version is available" — being fetched or already fetched.
  const updateAvailable =
    updatePhase === 'available' || updatePhase === 'downloading' || updatePhase === 'downloaded'

  // Action handlers keyed by id — same dispatch table the popup will route
  // through via the 'action' event.
  const ACTIONS: Record<string, () => void> = {
    'toggle-sidebar': onToggleSidebar,
    'keys': toggleHelpPanel,
    'settings': onOpenSettings,
    'check-updates': () => { (window as any).electronAPI.checkForUpdates?.() },
    'install-update': () => { (window as any).electronAPI.installUpdate?.() },
    'about': onOpenAbout,
    'exit': () => window.electronAPI.quit(),
  }

  useDropdownEvents(openerId, (evt) => {
    if (evt.type === 'action') {
      ACTIONS[evt.actionId]?.()
    }
    setOpen(false)
  })

  const buildActions = (): DropdownAction[] => {
    // Hint each action's COMMAND key, as the user's keymap has it; omit the
    // chip entirely if there's none, so we never advertise a dead shortcut.
    const shortcutFor = (action: string): string[] | undefined => {
      const hint = actionHint(hintSettings, action)
      return hint?.kind === 'vim' ? [hint.keys] : undefined
    }
    return [
      {
        id: 'toggle-sidebar',
        label: sidebarVisible ? 'Hide Sidebar' : 'Show Sidebar',
        iconName: sidebarVisible ? 'PanelLeftClose' : 'PanelLeft',
        shortcut: shortcutFor('toggle-sidebar'),
      },
      // The keys' help page: every key there is, and where to change them.
      { id: 'keys', label: 'Keys', iconName: 'Keyboard', shortcut: shortcutFor('help') },
      { id: 'settings', label: 'Settings', iconName: 'Settings', shortcut: shortcutFor('settings') },
      updateReady
        ? {
            id: 'install-update',
            label: 'Restart to Install Update',
            iconName: 'Download',
            divider: 'before',
          }
        : {
            id: 'check-updates',
            label: updatesUnsupported
              ? 'Updates Unavailable (Dev Build)'
              : updateChecking
                ? 'Checking for Updates…'
                : updateAvailable
                  ? 'Downloading Update…'
                  : 'Check for Updates…',
            iconName: 'Download',
            divider: 'before',
            disabled: updatesUnsupported || updateChecking || updateAvailable,
            disabledTitle: updatesUnsupported
              ? 'Updates are only available in installed builds.'
              : undefined,
          },
      { id: 'about', label: 'About', iconName: 'Info' },
      { id: 'exit', label: 'Exit', iconName: 'LogOut', divider: 'before', destructive: true },
    ]
  }

  /** Drops the menu from its button. One opened from the keys takes them: its
   *  first row starts highlighted, j/k walk the rows, Enter or a row's own
   *  letter picks one. */
  const openMenu = (keyboard: boolean): void => {
    const el = triggerRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const spec: DropdownSpec = {
      openerId,
      kind: 'menu',
      anchor: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
      ...readThemeAttrs(),
      actions: buildActions(),
      ...(keyboard ? { keyboard: true } : {}),
    }
    window.electronAPI.openDropdown?.(spec)
    setOpen(true)
  }

  const handleToggle = (keyboard: boolean): void => {
    // `open` may already be a stale false (the click that's toggling the menu
    // blurred the popup, whose 'cancel' flipped it). pressedOpenRef, set on
    // mousedown before that cancel lands, is the race-free "was it open?" signal.
    const wasOpen = open || pressedOpenRef.current
    pressedOpenRef.current = false
    if (wasOpen) {
      window.electronAPI.closeDropdown?.()
      setOpen(false)
      return
    }
    openMenu(keyboard)
  }

  // The keymap's Open Menu (App.tsx sends the event): the menu, from the
  // keys. Asked again while it is up, it is sent again — the popup takes the
  // same opener's spec in place.
  const openMenuRef = useRef(openMenu)
  openMenuRef.current = openMenu
  useEffect(() => {
    const onOpen = (): void => openMenuRef.current(true)
    window.addEventListener('vimperium-open-app-menu', onOpen)
    return () => window.removeEventListener('vimperium-open-app-menu', onOpen)
  }, [])

  const hint = actionHint(hintSettings, 'app-menu')
  const hintText = hint?.kind === 'vim' ? hint.keys : ''
  // Its key (om), while the help is open.
  const labelHint = useHeaderHint('app-menu')

  return (
    // A plain button like the bar's others: the Vimperium mark lives in
    // About only.
    <div ref={triggerRef} className="relative shrink-0" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
      {labelHint}
      <IconButton bare
        size={32}
        pressed={open ? true : undefined}
        className="relative shrink-0"
        onMouseDown={() => { pressedOpenRef.current = open }}
        // A click with no press behind it (detail 0) came from the keys —
        // Enter or Space on the focused button, a hint label — so the menu
        // comes up keyboard-driven.
        onClick={(e) => handleToggle(e.detail === 0)}
        label="Vimperium menu"
        aria-haspopup="menu"
        aria-expanded={open}
        title={
          updateChecking ? 'Checking for updates…'
            : updateReady ? 'Update ready — open menu to restart & install'
            : updateAvailable ? 'New version available'
            : hintText ? `Menu (${hintText})` : 'Menu'
        }
      >
        <Menu size={16} />
        {devBuild && (
          <span className="absolute left-[1px] bottom-[1px] px-[2px] rounded-[2px] bg-warning text-warning-foreground text-[7px] leading-[9px] font-bold tracking-[0.04em] pointer-events-none select-none" aria-hidden="true">
            DEV
          </span>
        )}
      </IconButton>
      {/* Update status badge — mirrors the downloads button. Spinner while
          checking, a down-arrow when a new version is available (green once
          downloaded and ready to install). Nothing in the default/idle case. */}
      {updateChecking ? (
        <Count className="absolute -top-0.5 -right-0.5" aria-label="Checking for updates">
          <RefreshCw size={9} strokeWidth={3} className="animate-spin" />
        </Count>
      ) : updateAvailable ? (
        <Count tone={updateReady ? 'success' : 'accent'} className="absolute -top-0.5 -right-0.5" aria-label={updateReady ? 'Update ready to install' : 'New version available'}>
          <ArrowDown size={9} strokeWidth={3.5} />
        </Count>
      ) : null}
    </div>
  )
}

export function Toolbar({ windowWorkspaceId, sidebarVisible, pageFullscreen, vimMode, vimPending, hintsOn = true, onToggleSidebar, onOpenSettings, onOpenAbout, onOpenSearch, onManageExtensions, onOpenDarkPagesSettings, onOpenSiteSettings }: Props) {
  const isMac = navigator.platform.includes('Mac')
  const urlEditorOpen = useUrlEditorStore((s) => s.open)
  const profiles = useAppStore((s) => s.profiles)
  const activeProfileId = useAppStore((s) => s.activeProfileId)
  const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId)
  const activeTabId = useAppStore((s) => s.activeTabId)
  const certBypassedOrigins = useAppStore((s) => s.certBypassedOrigins)
  const addProfile = useAppStore((s) => s.addProfile)
  const addWorkspace = useAppStore((s) => s.addWorkspace)
  const removeProfile = useAppStore((s) => s.removeProfile)
  const removeWorkspace = useAppStore((s) => s.removeWorkspace)
  const renameProfile = useAppStore((s) => s.renameProfile)
  const setProfileColor = useAppStore((s) => s.setProfileColor)
  const renameWorkspace = useAppStore((s) => s.renameWorkspace)
  const moveWorkspace = useAppStore((s) => s.moveWorkspace)
  const importSelectedWorkspaces = useAppStore((s) => s.importSelectedWorkspaces)
  const getActiveProfile = useAppStore((s) => s.getActiveProfile)
  const getActiveTab = useAppStore((s) => s.getActiveTab)

  const activeProfile = getActiveProfile()
  const activeTab = getActiveTab()

  // The URL bar box — the address bar's suggestion list opens under it.
  const urlBarRef = useRef<HTMLDivElement>(null)

  const reloadButtonRef = useRef<HTMLButtonElement>(null)
  const vimKeymap = useWindowVimKeymap()?.main ?? null
  const autoReloadSeconds = useAutoReloadStore((s) => (activeTabId ? s.seconds[activeTabId] : undefined))
  const [autoReloadDialogOpen, setAutoReloadDialogOpen] = useState(false)
  // The tab the custom interval is asked for: another may be active by the
  // time the dialog answers.
  const autoReloadTabRef = useRef<string | null>(null)

  // Create/rename dialog state
  const [dialogOpen, setDialogOpen] = useState(false)
  const [dialogTitle, setDialogTitle] = useState('')
  const [dialogPlaceholder, setDialogPlaceholder] = useState('')
  const [dialogDefault, setDialogDefault] = useState('')
  const [dialogAction, setDialogAction] = useState<'profile' | 'workspace' | 'rename-profile' | 'rename-workspace'>('profile')
  const [dialogTargetId, setDialogTargetId] = useState('')
  /** A profile's dialog picks its colour too; undefined for the rest. */
  const [dialogColor, setDialogColor] = useState<string | undefined>(undefined)

  // Confirm delete dialog state
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [confirmTitle, setConfirmTitle] = useState('')
  const [confirmMessage, setConfirmMessage] = useState('')
  const [confirmAction, setConfirmAction] = useState<() => void>(() => {})

  // Import workspace dialog state
  const [importDialogOpen, setImportDialogOpen] = useState(false)
  const [importCandidates, setImportCandidates] = useState<WorkspaceCandidate[]>([])

  // Export workspace dialog state
  const [exportDialogOpen, setExportDialogOpen] = useState(false)

  const [isLoading, setIsLoading] = useState(false)
  const [canGoForward, setCanGoForward] = useState(false)
  // The padlock's popup (SiteInfoPopup); the whole certificate is its own window.
  const [certPopupOpen, setCertPopupOpen] = useState(false)
  const [certDetailsOpen, setCertDetailsOpen] = useState(false)

  // Downloads — the two counts the toolbar button's badge is derived from:
  // in-flight downloads (blue progress badge) and the total number of entries
  // the Downloads page lists (grey resting badge). The button itself only
  // exists while that total is non-zero — once the user clears the list the
  // toolbar affordance disappears and Menu → Downloads (or its shortcut) is
  // the way back in. Both counts stay in sync via onDownloadsUpdated.
  const [activeDownloads, setActiveDownloads] = useState(0)
  const [totalDownloads, setTotalDownloads] = useState(0)
  // True once a download finishes and stays true until the user opens the
  // Downloads page — drives a green ✓ "done" badge so a completed download is
  // visible at a glance even when nothing is in flight, the way Chrome/Edge
  // flag freshly-finished downloads. Read through a ref so the broadcast
  // handler (registered once) can skip the badge while the page is already
  // showing the result.
  const [downloadsDone, setDownloadsDone] = useState(false)
  const downloadsPageActive = internalPageOf(activeTab?.url) === 'downloads'
  const downloadsPageActiveRef = useRef(downloadsPageActive)
  downloadsPageActiveRef.current = downloadsPageActive
  useEffect(() => {
    if (downloadsPageActive) setDownloadsDone(false)
  }, [downloadsPageActive])
  const openDownloadsPage = (): void => {
    setDownloadsDone(false)
    useAppStore.getState().showInternalPage(DOWNLOADS_URL)
  }
  useEffect(() => {
    let alive = true
    // Remember each download's last-seen state so we can detect the
    // active → completed transition. Seeded from the first snapshot without
    // firing the badge, so pre-existing history doesn't light it up on launch.
    const prevStates = new Map<string, string>()
    let seeded = false
    const handle = (list: DownloadEntry[] | undefined): void => {
      const entries = list || []
      let active = 0
      let justCompleted = false
      for (const e of entries) {
        if (e.state === 'progressing' || e.state === 'paused') active++
        if (seeded && e.state === 'completed' && prevStates.get(e.id) !== 'completed') {
          justCompleted = true
        }
      }
      prevStates.clear()
      for (const e of entries) prevStates.set(e.id, e.state)
      seeded = true
      setActiveDownloads(active)
      setTotalDownloads(entries.length)
      // An emptied list (Clear, or every row removed) retires the button, so
      // drop any pending "done" flag with it — otherwise a later download
      // would briefly inherit the stale green tick before its own first tick.
      if (entries.length === 0) setDownloadsDone(false)
      else if (justCompleted && !downloadsPageActiveRef.current) setDownloadsDone(true)
    }
    void window.electronAPI.downloadsList?.().then((list) => {
      if (!alive) return
      handle(list as DownloadEntry[] | undefined)
    })
    const cleanup = window.electronAPI.onDownloadsUpdated?.((list) => {
      handle(list as DownloadEntry[] | undefined)
    })
    return () => { alive = false; cleanup?.() }
  }, [])

  // Security state: 'secure' (valid HTTPS), 'insecure' (HTTP), 'warning' (cert error), 'internal' (about:, file:, etc.)
  type SecurityState = 'secure' | 'insecure' | 'warning' | 'internal'
  const [security, setSecurity] = useState<SecurityState>('internal')
  const [certInfo, setCertInfo] = useState('')
  const certErrorTabs = useRef(new Set<string>())

  // Vim's oi (App.tsx sends the event): the padlock's popup, as a click on
  // it opens it — for a page that has a padlock.
  const securityRef = useRef(security)
  securityRef.current = security
  useEffect(() => {
    const onOpen = (): void => {
      if (securityRef.current === 'internal') {
        log.info('site-info: this page has no site info')
        return
      }
      setCertPopupOpen(true)
    }
    window.addEventListener('vimperium-open-site-info', onOpen)
    return () => window.removeEventListener('vimperium-open-site-info', onOpen)
  }, [])

  // Listen for the renderer-wide "new workspace" shortcut dispatched from
  // App.tsx so the keyboard shortcut (CmdOrCtrl+Shift+N) reuses the same
  // input dialog as the toolbar's New Workspace button. State setters are
  // stable, so no deps are needed.
  useEffect(() => {
    const handler = () => {
      setDialogTitle('New Workspace')
      setDialogPlaceholder('Workspace name (e.g. Tasks, Research)')
      setDialogDefault('')
      setDialogAction('workspace')
      setDialogOpen(true)
    }
    window.addEventListener('vimperium-open-new-workspace-dialog', handler)
    return () => window.removeEventListener('vimperium-open-new-workspace-dialog', handler)
  }, [])

  // The same for New Profile (Vim's np, App.tsx): the profile dropdown's
  // dialog, and on confirm its window.
  useEffect(() => {
    const handler = () => {
      setDialogTitle('New Profile')
      setDialogPlaceholder('Profile name (e.g. Work, Fun)')
      setDialogDefault('')
      setDialogAction('profile')
      setDialogOpen(true)
    }
    window.addEventListener('vimperium-open-new-profile-dialog', handler)
    return () => window.removeEventListener('vimperium-open-new-profile-dialog', handler)
  }, [])

  // The padlock follows the active tab's URL. (The address bar's own text is
  // the Omnibox's business.)
  useEffect(() => {
    if (activeTabId) updateSecurity(activeTab?.url || '', activeTabId)
  }, [activeTab?.url, activeTabId, certBypassedOrigins])

  // Derive security state from URL
  const updateSecurity = (url: string, tabId: string) => {
    if (!url || url === 'about:blank' || url.startsWith('data:') || url.startsWith('file:') || url.startsWith('chrome:')) {
      setSecurity('internal')
      setCertInfo('')
      return
    }
    // Session-bypassed cert? Show warning even though the load succeeded.
    // Read from the store directly to avoid stale closures in webview event
    // listeners (which are registered once per activeTabId change).
    let origin = ''
    try { origin = new URL(url).origin }
    catch (err) {
      // Non-URL strings (e.g. "about:blank", malformed entries) reach
      // this path. Surface anything unexpected; treat the resulting
      // empty origin as "no bypass" and continue.
      console.warn('Toolbar: updateSecurity URL parse failed', { url, err: String(err) })
    }
    const bypassed = useAppStore.getState().certBypassedOrigins
    if (origin && bypassed.has(origin)) {
      setSecurity('warning')
      setCertInfo('You bypassed a certificate warning for this site')
      return
    }
    if (certErrorTabs.current.has(tabId)) {
      setSecurity('warning')
      setCertInfo('Certificate error')
    } else if (url.startsWith('https://')) {
      setSecurity('secure')
      try {
        const host = new URL(url).hostname
        setCertInfo(`Connection to ${host} is secure`)
      } catch {
        setCertInfo('Secure connection')
      }
    } else if (url.startsWith('http://')) {
      setSecurity('insecure')
      setCertInfo('Connection is not secure')
    } else {
      setSecurity('internal')
      setCertInfo('')
    }
  }

  // Track loading state + security for the active tab. Tabs now live in
  // main as WebContentsViews; we subscribe to tab-event via electronAPI
  // instead of wiring DOM events on a <webview> element.
  useEffect(() => {
    if (!activeTabId) {
      // No page (parked on a tab group): drop the last tab's spinner and padlock.
      setIsLoading(false)
      setCanGoForward(false)
      setSecurity('internal')
      return
    }
    let cancelled = false

    // Seed from the live main-process state in case the tab was already
    // navigating/loaded when this effect re-runs (e.g. on tab switch).
    window.electronAPI.tabGetState?.(activeTabId).then((state) => {
      if (cancelled || !state) return
      setIsLoading(state.isLoading)
      setCanGoForward(state.canGoForward)
      updateSecurity(state.url || activeTab?.url || '', activeTabId)
    })

    const refreshNavState = (): void => {
      window.electronAPI.tabGetState?.(activeTabId).then((state) => {
        if (cancelled || !state) return
        setCanGoForward(state.canGoForward)
      })
    }

    const cleanup = window.electronAPI.onTabEvent?.((raw) => {
      const evt = raw as {
        type: string
        tabId: string
        url?: string
      }
      if (evt.tabId !== activeTabId) return
      switch (evt.type) {
        case 'did-start-loading':
          setIsLoading(true)
          break
        case 'did-stop-loading':
          setIsLoading(false)
          if (evt.url) updateSecurity(evt.url, activeTabId)
          break
        case 'render-process-gone':
          setIsLoading(false)
          break
        case 'did-navigate':
        case 'did-navigate-in-page':
          if (evt.url && !evt.url.startsWith('data:')) updateSecurity(evt.url, activeTabId)
          // canGoForward only changes on real history mutations, but
          // refreshing here covers both forward/back and brand-new loads.
          refreshNavState()
          break
        case 'did-fail-load': {
          const full = raw as { errorCode?: number }
          const code = full.errorCode ?? 0
          // ERR_CERT_* (-200..-219) and ERR_INSECURE_RESPONSE (-501) all
          // surface as the warning chip on the URL bar.
          if ((code >= -219 && code <= -200) || code === -501) {
            certErrorTabs.current.add(activeTabId)
            setSecurity('warning')
            setCertInfo('Certificate is not valid')
          }
          break
        }
        default:
          break
      }
    })

    return () => {
      cancelled = true
      cleanup?.()
    }
  }, [activeTabId])

  // A permission reset in the padlock's popup is listed till the page loads again.
  useEffect(() => {
    if (isLoading && activeTabId) forgetSiteInfoResets(activeTabId)
  }, [isLoading, activeTabId])

  const handleBack = () => {
    if (activeTabId) window.electronAPI.tabGoBack?.(activeTabId)
  }
  const handleForward = () => {
    if (activeTabId) window.electronAPI.tabGoForward?.(activeTabId)
  }
  const handleReloadOrStop = () => {
    if (!activeTabId) return
    if (isLoading) {
      window.electronAPI.tabStop?.(activeTabId)
    } else {
      runAction('reload')
    }
  }

  const startAutoReload = (tabId: string, seconds: number): void => {
    setAutoReload(tabId, seconds)
    showNotice(`Reloading every ${autoReloadLabel(seconds)}`)
  }
  /** The Reload button's menu: Chrome's three reloads (theirs only with
   *  DevTools open), then reloading by itself. A right click opens it; Vim's
   *  R too, with the keyboard on it, but R stops a running auto-reload. */
  const openReloadMenu = async (keyboard: boolean): Promise<void> => {
    const tabId = activeTabId
    if (!tabId) return
    const r = reloadButtonRef.current?.getBoundingClientRect()
    if (!r) return
    const running = useAutoReloadStore.getState().seconds[tabId]
    const webPage = !!activeTab?.url && !isInternalUrl(activeTab.url)
    // The keymap's keys, as the help shows them; none for an unbound one.
    const keysOf = (command: string): string[] | undefined => {
      const cap = vimKeymap ? vimKeyCaps(vimKeymap, command)[0] : undefined
      return cap ? [cap] : undefined
    }
    const actions: DropdownAction[] = [
      { id: 'reload', label: 'Reload', iconName: 'RotateCw', key: 'r', shortcut: keysOf('reload'), section: 'Reload this tab' },
      { id: 'hard-reload', label: 'Hard reload', iconName: 'RefreshCcwDot', key: 'f', shortcut: keysOf('hard-reload') },
      { id: 'empty-cache-reload', label: 'Empty cache and hard reload', iconName: 'Eraser', key: 'e', shortcut: keysOf('empty-cache-reload') },
    ]
    if (webPage) {
      if (running) {
        actions.push({ id: 'stop', label: `Stop reloading every ${autoReloadLabel(running)}`, iconName: 'X', key: 's', shortcut: keysOf('auto-reload'), section: 'Auto-reload' })
      } else {
        actions.push(...AUTO_RELOAD_CHOICES.map(([seconds, label, key], i): DropdownAction => ({
          id: String(seconds), label, iconName: 'Timer', key,
          ...(i === 0 ? { section: 'Auto-reload' } : {}),
        })))
        actions.push({ id: 'custom', label: 'Custom…', iconName: 'Pencil', key: 'c' })
      }
    }
    const result = await openDropdownAsync({
      kind: 'menu',
      anchor: { x: r.left, y: r.top, width: r.width, height: r.height },
      ...readThemeAttrs(),
      actions,
      ...(keyboard ? { keyboard: true } : {}),
    })
    if (!result || result.type !== 'action') return
    const picked = result.actionId
    if (picked === 'reload' || picked === 'hard-reload' || picked === 'empty-cache-reload') {
      runAction(picked)
    } else if (picked === 'stop') {
      setAutoReload(tabId, 0)
      showNotice('Auto-reload off')
    } else if (picked === 'custom') {
      autoReloadTabRef.current = tabId
      setAutoReloadDialogOpen(true)
    } else {
      startAutoReload(tabId, Number(picked))
    }
  }
  /** Vim's R (App.tsx sends the event): stops the tab's auto-reload, else
   *  the Reload menu. */
  const toggleAutoReload = async (): Promise<void> => {
    const tabId = activeTabId
    if (!tabId) return
    if (useAutoReloadStore.getState().seconds[tabId]) {
      setAutoReload(tabId, 0)
      showNotice('Auto-reload off')
      return
    }
    await openReloadMenu(true)
  }
  const toggleAutoReloadRef = useRef(toggleAutoReload)
  toggleAutoReloadRef.current = toggleAutoReload
  useEffect(() => {
    const onToggle = (): void => {
      toggleAutoReloadRef.current().catch((err: unknown) => log.warn('auto-reload menu failed', err))
    }
    window.addEventListener('vimperium-toggle-auto-reload', onToggle)
    return () => window.removeEventListener('vimperium-toggle-auto-reload', onToggle)
  }, [])

  const openProfileDialog = () => {
    setDialogTitle('New Profile')
    setDialogPlaceholder('Profile name (e.g. Work, Fun)')
    setDialogDefault('')
    setDialogColor(nextProfileColour(profiles))
    setDialogAction('profile')
    setDialogOpen(true)
  }

  const openWorkspaceDialog = () => {
    setDialogTitle('New Workspace')
    setDialogPlaceholder('Workspace name (e.g. Tasks, Research)')
    setDialogDefault('')
    setDialogColor(undefined)
    setDialogAction('workspace')
    setDialogOpen(true)
  }

  const handleDialogConfirm = async (value: string, color?: string) => {
    if (dialogAction === 'profile') {
      const profile = addProfile(value)
      if (color) setProfileColor(profile.id, color)
      log.action('createProfile', { id: profile.id, name: value, color })
      const ws = profile.workspaces[0]
      if (ws) {
        await saveStateNow()
        window.electronAPI.openWorkspaceWindow(profile.id, ws.id, ws.name)
      }
    } else if (dialogAction === 'workspace' && activeProfileId) {
      const ws = addWorkspace(activeProfileId, value)
      log.action('createWorkspace', { profileId: activeProfileId, wsId: ws.id, name: value })
      await saveStateNow()
      window.electronAPI.openWorkspaceWindow(activeProfileId, ws.id, ws.name)
    } else if (dialogAction === 'rename-profile') {
      renameProfile(dialogTargetId, value)
      if (color) setProfileColor(dialogTargetId, color)
      log.action('editProfile', { id: dialogTargetId, name: value, color })
    } else if (dialogAction === 'rename-workspace') {
      renameWorkspace(dialogTargetId, value)
      log.action('renameWorkspace', { id: dialogTargetId, name: value })
    }
    setDialogOpen(false)
    setDialogDefault('')
  }

  const handleProfileSelect = async (profileId: string) => {
    if (profileId === activeProfileId) return
    const profile = profiles.find((p) => p.id === profileId)
    if (!profile) return
    log.action('selectProfile', { id: profileId, name: profile.name })
    await saveStateNow()
    for (const ws of profile.workspaces) {
      window.electronAPI.openWorkspaceWindow(profile.id, ws.id, ws.name)
    }
  }

  const handleWorkspaceSelect = async (wsId: string) => {
    if (wsId === activeWorkspaceId) return
    if (!activeProfile) return
    const ws = activeProfile.workspaces.find((w) => w.id === wsId)
    if (ws) {
      log.action('selectWorkspace', { id: wsId, name: ws.name })
      await saveStateNow()
      window.electronAPI.openWorkspaceWindow(activeProfile.id, ws.id, ws.name)
    }
  }

  const handleWorkspaceReorder = (sourceId: string, sourceIndex: number, targetIndex: number) => {
    if (!activeProfile) return
    if (sourceIndex === targetIndex) return

    const insertIndex = sourceIndex < targetIndex ? targetIndex + 1 : targetIndex

    moveWorkspace(sourceId, insertIndex)
    void saveStateNow()
    log.action('reorderWorkspace', { sourceId, sourceIndex, targetIndex, insertIndex })
  }

  const handleEditProfile = (profileId: string, currentName: string) => {
    setDialogTitle('Edit Profile')
    setDialogPlaceholder('Profile name')
    setDialogDefault(currentName)
    setDialogColor(profileColour(profiles, profileId))
    setDialogAction('rename-profile')
    setDialogTargetId(profileId)
    setDialogOpen(true)
  }

  const handleEditWorkspace = (wsId: string, currentName: string) => {
    setDialogTitle('Rename Workspace')
    setDialogPlaceholder('New workspace name')
    setDialogDefault(currentName)
    setDialogColor(undefined)
    setDialogAction('rename-workspace')
    setDialogTargetId(wsId)
    setDialogOpen(true)
  }

  const handleDeleteProfile = (profileId: string, profileName: string) => {
    if (profiles.length <= 1) return // can't delete the last profile
    const profile = profiles.find((p) => p.id === profileId)
    if (!profile) return
    const wsCount = profile.workspaces.length
    const tabCount = profile.workspaces.reduce((sum, w) =>
      sum + (w.tabs?.length || 0) + w.tabGroups.reduce((s, g) => s + g.tabs.length, 0), 0)

    setConfirmTitle(`Delete profile "${profileName}"?`)
    setConfirmMessage(
      `This will permanently delete ${wsCount} workspace${wsCount !== 1 ? 's' : ''} and ${tabCount} tab${tabCount !== 1 ? 's' : ''}. All related windows will be closed.`
    )
    setConfirmAction(() => async () => {
      log.action('deleteProfile', { id: profileId, name: profileName })
      // Close all workspace windows for this profile
      const wsIds = profile.workspaces.map((w) => w.id)
      await window.electronAPI.closeWorkspaceWindows(wsIds)
      // Remove from state
      removeProfile(profileId)
      await saveStateNow()
      setConfirmOpen(false)
    })
    setConfirmOpen(true)
  }

  const handleDeleteWorkspace = (wsId: string, wsName: string) => {
    if (!activeProfile || activeProfile.workspaces.length <= 1) return // can't delete the last workspace
    const ws = activeProfile.workspaces.find((w) => w.id === wsId)
    if (!ws) return
    const tabCount = (ws.tabs?.length || 0) + ws.tabGroups.reduce((s, g) => s + g.tabs.length, 0)

    setConfirmTitle(`Delete workspace "${wsName}"?`)
    setConfirmMessage(
      `This will permanently delete ${tabCount} tab${tabCount !== 1 ? 's' : ''}. The workspace window will be closed.`
    )
    setConfirmAction(() => async () => {
      log.action('deleteWorkspace', { id: wsId, name: wsName })
      // Close the workspace window
      await window.electronAPI.closeWorkspaceWindows([wsId])
      // Remove from state
      removeWorkspace(wsId)
      await saveStateNow()
      setConfirmOpen(false)
    })
    setConfirmOpen(true)
  }

  const handleImportWorkspace = async () => {
    if (!activeProfileId) return
    const html = await window.electronAPI.openBookmarkFile()
    if (!html) return
    const candidates = findWorkspaceCandidates(html)
    log.action('importWorkspaceScan', { profileId: activeProfileId, count: candidates.length })
    setImportCandidates(candidates)
    setImportDialogOpen(true)
  }

  const handleImportConfirm = async (selected: WorkspaceCandidate[]) => {
    if (!activeProfileId || selected.length === 0) {
      setImportDialogOpen(false)
      return
    }
    const created = importSelectedWorkspaces(activeProfileId, selected)
    for (const ws of created) {
      log.action('importWorkspace', { profileId: activeProfileId, wsId: ws.id, name: ws.name })
    }
    await saveStateNow()
    setImportDialogOpen(false)
    setImportCandidates([])
  }

  const handleExportWorkspace = () => {
    if (!activeProfile || activeProfile.workspaces.length === 0) return
    setExportDialogOpen(true)
  }

  const handleExportConfirm = async (selected: Workspace[]) => {
    setExportDialogOpen(false)
    if (selected.length === 0) return
    const html = buildBookmarkHTML(selected)
    // Default filename: a single workspace exports as `<name>.html`;
    // multi-select falls back to a profile-scoped name so the user can
    // spot the file at a glance in their downloads folder. Sanitise the
    // base name so reserved filesystem characters (`/ \ : * ? " < > |`)
    // can't reach the OS save dialog — they'd be silently stripped or
    // outright rejected on Windows.
    const sanitise = (s: string): string => s.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'Workspace'
    const suggestedName = selected.length === 1
      ? `${sanitise(selected[0].name)}.html`
      : `${sanitise(activeProfile?.name || 'Vimperium')} Workspaces.html`
    const saved = await window.electronAPI.saveBookmarkFile(html, suggestedName)
    log.action('exportWorkspaces', {
      profileId: activeProfileId,
      count: selected.length,
      saved,
    })
  }

  // Command-palette entry points that piggy-back on Toolbar-owned flows
  // (file picker, candidate parsing, ExportWorkspaceDialog state, the
  // rename InputDialog, the delete ConfirmDialog, the save-bookmark-file
  // IPC). Refs keep the listeners thin while still dispatching the
  // latest closure — empty-deps capture would freeze activeProfile /
  // activeWorkspaceId on the first render. MUST be declared after every
  // handler in this block; `const` TDZ means useRef(handleX) at the top
  // of the component would throw ReferenceError before handleX existed,
  // blanking the renderer.
  const handleImportRef = useRef(handleImportWorkspace)
  const handleExportRef = useRef(handleExportWorkspace)
  const handleEditProfileRef = useRef(handleEditProfile)
  const handleDeleteProfileRef = useRef(handleDeleteProfile)
  const handleEditWorkspaceRef = useRef(handleEditWorkspace)
  const handleDeleteWorkspaceRef = useRef(handleDeleteWorkspace)
  const activeProfileRef = useRef(activeProfile)
  const activeWorkspaceIdRef = useRef(activeWorkspaceId)
  handleImportRef.current = handleImportWorkspace
  handleExportRef.current = handleExportWorkspace
  handleEditProfileRef.current = handleEditProfile
  handleDeleteProfileRef.current = handleDeleteProfile
  handleEditWorkspaceRef.current = handleEditWorkspace
  handleDeleteWorkspaceRef.current = handleDeleteWorkspace
  activeProfileRef.current = activeProfile
  activeWorkspaceIdRef.current = activeWorkspaceId
  useEffect(() => {
    const onImport = () => { void handleImportRef.current() }
    const onExport = () => { handleExportRef.current() }
    const onRenameProfile = () => {
      const p = activeProfileRef.current
      if (p) handleEditProfileRef.current(p.id, p.name)
    }
    const onDeleteProfile = () => {
      const p = activeProfileRef.current
      if (p) handleDeleteProfileRef.current(p.id, p.name)
    }
    const onRenameWorkspace = () => {
      const p = activeProfileRef.current
      const wsId = activeWorkspaceIdRef.current
      if (!p || !wsId) return
      const ws = p.workspaces.find((w) => w.id === wsId)
      if (ws) handleEditWorkspaceRef.current(ws.id, ws.name)
    }
    const onDeleteWorkspace = () => {
      const p = activeProfileRef.current
      const wsId = activeWorkspaceIdRef.current
      if (!p || !wsId) return
      const ws = p.workspaces.find((w) => w.id === wsId)
      if (ws) handleDeleteWorkspaceRef.current(ws.id, ws.name)
    }
    window.addEventListener('vimperium-open-import-workspaces', onImport)
    window.addEventListener('vimperium-open-export-workspaces', onExport)
    window.addEventListener('vimperium-rename-active-profile', onRenameProfile)
    window.addEventListener('vimperium-delete-active-profile', onDeleteProfile)
    window.addEventListener('vimperium-rename-active-workspace', onRenameWorkspace)
    window.addEventListener('vimperium-delete-active-workspace', onDeleteWorkspace)
    return () => {
      window.removeEventListener('vimperium-open-import-workspaces', onImport)
      window.removeEventListener('vimperium-open-export-workspaces', onExport)
      window.removeEventListener('vimperium-rename-active-profile', onRenameProfile)
      window.removeEventListener('vimperium-delete-active-profile', onDeleteProfile)
      window.removeEventListener('vimperium-rename-active-workspace', onRenameWorkspace)
      window.removeEventListener('vimperium-delete-active-workspace', onDeleteWorkspace)
    }
  }, [])

  // While the keys' help is open each button shows its key (HeaderHint.tsx).
  const helpOpen = useHelpPanelStore((s) => s.open)
  const headerHints = useMemo(() => ({ on: helpOpen && hintsOn, pending: vimPending ?? '' }), [helpOpen, hintsOn, vimPending])
  const downloadsHint = useHeaderHint('open-downloads', totalDownloads > 0, undefined, headerHints)
  // Shown on the keys' help too — a page this window draws, where Back and
  // Reload themselves do nothing: the help is the only place these badges
  // show at all, and it's where you look a key up to use on a web page.
  const backHint = useHeaderHint('back', true, undefined, headerHints)
  const forwardHint = useHeaderHint('forward', canGoForward, undefined, headerHints)
  const reloadHint = useHeaderHint('reload', true, undefined, headerHints)
  const urlHint = useHeaderHint('focus-url', !urlEditorOpen, undefined, headerHints)
  const securityHint = useHeaderHint('site-info', security !== 'internal', HEADER_HINT_BOTTOM_RIGHT, headerHints)

  // The header's icon buttons land between pixels — half a pixel down (a 32px
  // row centred in 47px) and wherever the text buttons before them end — and
  // a plate's 1px frame then smears, thicker on two sides than on the other
  // two. Each is nudged onto the device's pixel grid, on every render (what
  // moves them re-renders the bar) and as the window is resized.
  const toolbarRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const root = toolbarRef.current
    if (!root) return
    const snap = (): void => {
      const dpr = window.devicePixelRatio || 1
      const buttons = root.querySelectorAll<HTMLElement>('.bw-iconbtn')
      buttons.forEach((el) => { el.style.translate = '' })
      const rects = [...buttons].map((el) => el.getBoundingClientRect())
      buttons.forEach((el, i) => {
        const dx = Math.round(rects[i].left * dpr) / dpr - rects[i].left
        const dy = Math.round(rects[i].top * dpr) / dpr - rects[i].top
        if (Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001) el.style.translate = `${dx}px ${dy}px`
      })
    }
    snap()
    const observer = new ResizeObserver(snap)
    observer.observe(root)
    return () => observer.disconnect()
  })

  return (
    <>
      <HeaderHintsContext.Provider value={headerHints}>
      <div
        ref={toolbarRef}
        data-cinema={pageFullscreen ? '' : undefined}
        className="flex items-center gap-2 h-12 border-b border-border bg-toolbar shrink-0"
        style={{
          // The Menu button comes first: on macOS after the window's buttons
          // (80 px), elsewhere the bar's usual 8 px in.
          paddingLeft: isMac ? 80 : 8,
          paddingRight: pageFullscreen ? 8 : isMac ? 8 : 142,
          WebkitAppRegion: 'drag',
        } as React.CSSProperties}
      >
        {/* App menu */}
        <AppMenu sidebarVisible={sidebarVisible} onToggleSidebar={onToggleSidebar} onOpenSettings={onOpenSettings} onOpenAbout={onOpenAbout} onOpenSearch={onOpenSearch} onOpenDownloads={openDownloadsPage} />

        {/* Profile selector */}
        <Dropdown
          items={profiles.map((p) => ({ id: p.id, name: p.name, color: profileColour(profiles, p.id) }))}
          value={activeProfileId}
          onChange={handleProfileSelect}
          onDelete={handleDeleteProfile}
          onEdit={handleEditProfile}
          canDelete={profiles.length > 1}
          iconName="User"
          label="Profile"
          onNew={openProfileDialog}
          newLabel="New Profile"
          openEvent="vimperium-open-profile-menu"
          keyCommand="profile-menu"
        />

        {/* Workspace selector */}
        <Dropdown
          items={activeProfile?.workspaces.map((w) => ({ id: w.id, name: w.name })) || []}
          value={activeWorkspaceId}
          onChange={handleWorkspaceSelect}
          onReorder={handleWorkspaceReorder}
          onDelete={handleDeleteWorkspace}
          onEdit={handleEditWorkspace}
          canDelete={(activeProfile?.workspaces.length || 0) > 1}
          iconName="Layout"
          label="Workspace"
          onNew={openWorkspaceDialog}
          newLabel="New Workspace"
          openEvent="vimperium-open-workspace-menu"
          keyCommand="workspace-menu"
          actions={[
            { id: 'import-workspace', label: 'Import Workspace', iconName: 'Import', onClick: handleImportWorkspace },
            { id: 'export-workspace', label: 'Export Workspaces', iconName: 'Upload', onClick: handleExportWorkspace, disabled: (activeProfile?.workspaces.length || 0) === 0 },
          ]}
        />

        <div className="w-px h-5 bg-border shrink-0" />

        {/* Downloads — opens the Downloads page (vimperium://downloads) in a tab,
            or switches to it. The badge has three resting states: a blue
            count while downloads are in flight, a green ✓ once they finish
            (so a completed download is visible without opening the page),
            and — after the page has been seen — a grey count of everything
            the page still lists. The button is dropped entirely when that
            list is empty; Menu → Downloads remains the way in. All of it
            seeds/clears via onDownloadsUpdated. */}
        {totalDownloads > 0 && (
          <IconButton bare size={32}
            onClick={openDownloadsPage}
            className="relative shrink-0"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            label={
              activeDownloads > 0
                ? `${activeDownloads} active download${activeDownloads === 1 ? '' : 's'}`
                : downloadsDone
                  ? 'Downloads complete'
                  : `Downloads (${totalDownloads})`
            }
          >
            {downloadsHint}
            <DownloadIcon size={15} />
            {activeDownloads > 0 ? (
              <Count aria-label={`${activeDownloads} active downloads`}>
                {activeDownloads > 9 ? '9+' : activeDownloads}
              </Count>
            ) : downloadsDone ? (
              <Count tone="success" aria-label="Downloads complete">
                <Check size={9} strokeWidth={3.5} />
              </Count>
            ) : (
              <Count tone="muted" aria-label={`${totalDownloads} downloads`}>
                {totalDownloads > 9 ? '9+' : totalDownloads}
              </Count>
            )}
          </IconButton>
        )}

        {/* Nav buttons */}
        <IconButton bare
          size={32}
          label="Back"
          className="relative shrink-0"
          onClick={handleBack}
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          {backHint}
          <ChevronLeft size={16} />
        </IconButton>
        {canGoForward && (
          <IconButton bare size={32}
            onClick={handleForward}
            className="relative shrink-0"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            label="Forward"
          >
            {forwardHint}
            <ChevronRight size={16} />
          </IconButton>
        )}
        <IconButton bare
          size={32}
          pressed={autoReloadSeconds ? true : undefined}
          className="relative shrink-0"
          ref={reloadButtonRef}
          onClick={handleReloadOrStop}
          onContextMenu={(e) => {
            e.preventDefault()
            openReloadMenu(false).catch((err: unknown) => log.warn('reload menu failed', err))
          }}
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          label={
            autoReloadSeconds
              ? `Reloading every ${autoReloadLabel(autoReloadSeconds)} — right-click to stop`
              : isLoading ? 'Stop loading' : 'Reload page — right-click for hard reload and auto-reload'
          }
        >
          {reloadHint}
          {isLoading ? <X size={14} /> : <RotateCw size={14} />}
          {autoReloadSeconds ? (
            <Count bottom>
              {autoReloadLabel(autoReloadSeconds)}
            </Count>
          ) : null}
        </IconButton>

        <StoreInstallBadge activeTabUrl={activeTab?.url} onManageExtensions={onManageExtensions} />

        {/* URL bar with security indicator + tab title */}
        <div
          ref={urlBarRef}
          // The address editor lines up with it (UrlEditor.tsx).
          data-url-bar=""
          // Not a .field: no frame or fill, a line under it (.url-line).
          className="url-line relative flex-[5] min-w-0 flex items-center h-8"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          {urlHint}
          {security !== 'internal' && (<>
            {/* A native title, not the package's Tooltip: that one draws
                below the bar, where the page's own view covers the window. */}
            {security === 'warning' ? (
              <Button
                variant="danger"
                size="sm"
                icon={<ShieldAlert size={13} />}
                className="relative ml-2 shrink-0"
                title={certPopupOpen ? '' : certInfo}
                onClick={() => setCertPopupOpen((v) => !v)}
              >
                {securityHint}
                Not secure
              </Button>
            ) : (
              <IconButton
                bare
                size={24}
                label="Site information"
                title={certPopupOpen ? '' : certInfo || 'Site information'}
                pressed={certPopupOpen ? true : undefined}
                // url-lock: framed in the light theme (globals.css). ml-2 mirrors
                // the mode label's mr-2: the yellow INSERT bar has an inset at both ends.
                className="url-lock relative ml-2 shrink-0"
                onClick={() => setCertPopupOpen((v) => !v)}
              >
                {securityHint}
                {security === 'secure' ? <Lock size={13} /> : <Unlock size={13} />}
              </IconButton>
            )}
            <div className="ml-1.5 my-1.5 w-px self-stretch shrink-0 bg-border" />
          </>)}
          {/* The address editor (e) has the address: the bar shows stats. */}
          {urlEditorOpen
            ? <WorkspaceStats />
            : <Omnibox tabId={activeTab?.id ?? null} tabUrl={activeTab?.url || ''} anchorRef={urlBarRef} />}
          {/* Dark pages: the page dark or not, and its popover. */}
          {!urlEditorOpen && <DarkPagesButton url={activeTab?.url || ''} onOpenSettings={onOpenDarkPagesSettings} />}
          {/* Vim's mode at the bar's end, as in every text field. */}
          {vimMode && <VimModeBadge mode={vimMode} pending={vimPending} size="field" />}
          <ModeEdge mode={vimMode ?? null} addressBar shape="line" />
        </div>

        {/* A spot to drag the window by: the URL bar would otherwise reach the
            puzzle. Inherits the bar's drag region; up to two buttons wide, it
            gives way with the URL bar (1 : 5) on a narrow window. */}
        <div className="w-px h-5 bg-border shrink-0" />
        <div className="flex-1 min-w-0 max-w-[72px] self-stretch" aria-hidden />
        <div className="w-px h-5 bg-border shrink-0" />

        {/* Pinned extension icons after the puzzle (extensions' menu); click
            toggles a popup, right-click a Chrome-style menu. */}
        <ExtensionActions activeTabId={activeTabId} onManageExtensions={onManageExtensions} />
      </div>
      </HeaderHintsContext.Provider>

      <InputDialog
        open={dialogOpen}
        title={dialogTitle}
        placeholder={dialogPlaceholder}
        defaultValue={dialogDefault}
        confirmLabel={dialogAction === 'rename-profile' ? 'Save' : dialogAction.startsWith('rename') ? 'Rename' : 'Create'}
        colors={dialogAction === 'profile' || dialogAction === 'rename-profile' ? PROFILE_COLOURS : undefined}
        defaultColor={dialogColor}
        onConfirm={handleDialogConfirm}
        onCancel={() => setDialogOpen(false)}
      />

      <InputDialog
        open={autoReloadDialogOpen}
        title="Reload every…"
        placeholder="Seconds — or 2m, 1h"
        confirmLabel="Start"
        onConfirm={(value) => {
          // An answer that's no interval leaves the dialog up to fix.
          const seconds = parseAutoReloadInterval(value)
          if (seconds === null) return
          setAutoReloadDialogOpen(false)
          if (autoReloadTabRef.current) startAutoReload(autoReloadTabRef.current, seconds)
        }}
        onCancel={() => setAutoReloadDialogOpen(false)}
      />

      <ConfirmDialog
        open={confirmOpen}
        title={confirmTitle}
        message={confirmMessage}
        onConfirm={confirmAction}
        onCancel={() => setConfirmOpen(false)}
      />

      <ImportWorkspaceDialog
        open={importDialogOpen}
        candidates={importCandidates}
        onConfirm={handleImportConfirm}
        onCancel={() => { setImportDialogOpen(false); setImportCandidates([]) }}
      />

      <ExportWorkspaceDialog
        open={exportDialogOpen}
        workspaces={activeProfile?.workspaces || []}
        profileName={activeProfile?.name}
        onConfirm={handleExportConfirm}
        onCancel={() => setExportDialogOpen(false)}
      />

      {certPopupOpen && activeTabId && activeProfile && (
        <SiteInfoPopup
          url={activeTab?.url || ''}
          tabId={activeTabId}
          partition={activeProfile.partition}
          security={security}
          placement={{
            left: Math.round((urlBarRef.current?.getBoundingClientRect().left ?? 0) + 4),
            top: Math.round((urlBarRef.current?.getBoundingClientRect().bottom ?? 0) + 6),
          }}
          onClose={() => setCertPopupOpen(false)}
          onCertificate={() => {
            setCertPopupOpen(false)
            setCertDetailsOpen(true)
          }}
          onSiteSettings={() => {
            setCertPopupOpen(false)
            onOpenSiteSettings()
          }}
          onManageExtension={(id) => {
            setCertPopupOpen(false)
            onManageExtensions(id)
          }}
        />
      )}
      {certDetailsOpen && (
        <CertificatePopup
          open={certDetailsOpen}
          url={activeTab?.url || ''}
          security={security}
          onClose={() => setCertDetailsOpen(false)}
        />
      )}

    </>
  )
}
