import { Badge, Button, ChoiceCards, Hint, HintBar, HotkeyButton, LinkButton, OverrideNote, ListRow, Nav, NavItem, Panel, PanelRow, Segmented, Switch, Textarea, InputField as TextField, IconButton, Slider, PageHeader, SectionTitle } from '@bedware/ui'
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { flushSync } from 'react-dom'
import { X, RotateCcw, Sun, Moon, Monitor, AlertTriangle, Trash2, Download, Bell, CheckCircle2, Loader2, Puzzle, ExternalLink, Plus, Globe, Pin, PinOff, SlidersHorizontal, Palette, Keyboard, Info, Compass, ShieldCheck, Cloud, FolderOpen, RefreshCw, Wifi, Building2, SquareTerminal, KeyRound, Search, FileUp, FileDown, Pencil, Copy, Check, Eye, EyeOff, ChevronDown, ChevronRight, UserRound, FingerprintPattern } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { CloudSyncInfo, SyncCategory, SavedCredentialInfo, PasswordEntryInfo, PasskeyInfo, PasswordImportResult, EdgePasswordSourceInfo, EdgePasswordImportResult, OtherBrowser } from '../App'
import { DetachedWindow } from './DetachedWindow'
import { ConfirmDialog } from './ConfirmDialog'
import { DarkPagesSettings } from './DarkPagesSettings'
import { ExtensionPermissionList } from './ExtensionPermissionList'
import { requestExtensionInstall } from '../lib/extension-install'
import { updateExtension } from '../lib/extension-update'
import { isNewerVersion, storeListingUrl, STORE_NAMES } from '../lib/extension-version'
import { LIGHT_VARIANTS, DARK_VARIANTS, normalizeLightVariant, normalizeDarkVariant, normalizeDensity, DEFAULT_DENSITY, type ThemeChoice, type Density } from '../lib/theme'
import { VIM_INDICATORS, DEFAULT_VIM_INDICATOR, normalizeVimIndicator, type VimIndicator } from '../lib/vim-indicator'
import { VimModeBadge } from './VimModeBadge'
import { ModeEdge } from './ModeEdge'
import { BrandMark } from './BrandMark'
import { WorkspaceStatsCard } from './WorkspaceStats'
import { VIM_EDGES, DEFAULT_VIM_EDGE, DEFAULT_VIM_EDGE_EVERYWHERE, VIM_EDGE_SPEED, VIM_EDGE_REST, normalizeVimEdge, normalizeVimEdgeSpeed, normalizeVimEdgeRest, type VimEdge } from '../lib/vim-edge'
import { MOTIONS, effectiveMotion, normalizeMotion, type MotionChoice } from '../lib/motion'
import { useAppStore } from '../store/app-store'
import { DEFAULT_VIM_KEYMAP, parseVimKeymap, settingsKeymap, settingsNavKeymap, settingsCommandLabel, settingsCommandsInOrder, settingsNavCommandsInOrder, type ParsedVimKeymap, type VimKeymap } from '../lib/vim-keymap'
import { SEQUENCE_OPTIONS, type VimMode } from '../lib/vim-mode'
import { VimFormContext, stepIndex, useCloseWarning, useVimFormSnapshot, type VimFormController } from '../lib/vim-form'
import { SETTINGS_SECTIONS, filterSettingsIndex, settingsIndex, settingsSectionLabel, type SettingsIndexEntry, type SettingsSection } from '../lib/settings-index'
import { cn } from '../lib/utils'
import { InputField } from './InputField'
import { KeysHelp, LEAVE_INSERT_CAP, vimKeyCaps, vimKeyCapsAll } from './KeyHints'
import { VimFormCursorHints, VimFormLabels, VimSectionLetter, VimSelect, useVimSettingsKeys, type VimFormRowHint, type VimSettingsZone } from '@bedware/ui/vim-form'
import { ShortcutSearch, type ExtensionShortcut } from './ShortcutSearch'
import type { ExternalEditor } from '../../../shared/external-editor'
import { DEFAULT_SEARCH_FIELDS, SEARCH_FIELD_KINDS, SEARCH_FIELD_OPTIONS, normalizeSearchFields, type SearchFields } from '../../../shared/search-fields'
import { ACTION_LABELS } from '../lib/action-labels'
import { SEARCH_ENGINES } from '../../../shared/search-engines'
import { withoutLoopbackOverride } from '../../../shared/proxy-bypass'
import { BANGS_URL } from '../lib/internal-pages'
import { AUTHORS, CREDIT_GROUPS, INSPIRATIONS } from '../lib/credits'
import {
  PERMISSION_KINDS,
  PERMISSION_LABEL,
  type PermissionKind,
  type PermissionPolicy,
  type PermissionGrant,
} from '../lib/permissions'

// A saved password's row: its Copy password button, and the key for it.
const PASSWORD_ROW_HINTS: readonly VimFormRowHint[] = [{ cell: 'copy-password', command: 'row-copy-password', label: 'Password' }]

interface ProxySettings {
  mode: 'system' | 'direct' | 'custom'
  proxyRules: string
  proxyBypassRules: string
}

interface Settings {
  theme: ThemeChoice
  lightVariant: string
  darkVariant: string
  density: Density
  newTabFocus: 'site' | 'url'
  pageFocus?: 'ignore' | 'take'
  urlEditorClickMode?: 'insert' | 'command'
  urlEditorNewTabMode?: 'insert' | 'command'
  urlEditorEditMode?: 'insert' | 'command'
  /** Always saved true: Vim is the only mode (older builds read it). */
  vimMode: boolean
  /** INSERT in a page hides the Sidebar; COMMAND brings it back. */
  hideSidebarInInsert: boolean
  vimIndicator: VimIndicator
  vimEdge: VimEdge
  vimEdgeEverywhere: boolean
  vimEdgeSpeed?: number
  vimEdgeRest?: number
  /** Null = no choice made: the platform's default (lib/motion.ts). */
  motion: MotionChoice | null
  /** Null = the built-in default keymap. */
  vimKeymap: string | null
  defaultPageUrl: string
  searchEngine: string
  searchSuggestions: boolean
  searchFields?: SearchFields
  bangsEnabled: boolean
  keepSessionCookies?: boolean
  proxy: ProxySettings
  dohMode: 'off' | 'automatic' | 'secure'
  authServerAllowlist: string
  passwordManager: {
    enabled: boolean
    offerToSave: boolean
    autofill: 'automatic' | 'on-focus' | 'off'
    bitwardenPasskeyPick?: 'off' | 'sites' | 'all'
    bitwardenPasskeySites?: string[]
  }
  /** Each action accepts up to {@link MAX_BINDINGS_PER_ACTION} accelerators. */
  keybindings: Record<string, string[]>
  permissionDefaults: Record<PermissionKind, PermissionPolicy>
}

const MAX_BINDINGS_PER_ACTION = 2

function buildDefaultPermissionDefaults(): Record<PermissionKind, PermissionPolicy> {
  return Object.fromEntries(PERMISSION_KINDS.map((k) => [k, 'ask'])) as Record<
    PermissionKind,
    PermissionPolicy
  >
}

const PERMISSION_POLICY_LABEL: Record<PermissionPolicy, string> = {
  ask: 'Ask first',
  allow: 'Allow',
  block: 'Block',
}

interface AppearancePreview {
  theme: ThemeChoice
  lightVariant: string
  darkVariant: string
  density: Density
  vimIndicator: VimIndicator
  vimEdge: VimEdge
  vimEdgeEverywhere: boolean
  vimEdgeSpeed: number
  vimEdgeRest: number
  motion: MotionChoice | null
}

type UpdateStatus =
  | { phase: 'idle' }
  | { phase: 'checking' }
  | { phase: 'not-available'; version: string }
  | { phase: 'available'; version: string; releaseNotes?: string | null }
  | { phase: 'downloading'; version: string; percent: number; bytesPerSecond: number }
  | { phase: 'downloaded'; version: string; releaseNotes?: string | null }
  | { phase: 'error'; message: string }
  | { phase: 'unsupported' }


const DEFAULT_PROXY_SETTINGS: ProxySettings = {
  mode: 'system',
  proxyRules: '',
  proxyBypassRules: '',
}

const DEFAULT_KEYBINDINGS: Record<string, string[]> = {
  'new-tab': ['CmdOrCtrl+T'],
  'close-tab': ['CmdOrCtrl+W'],
  'reopen-closed-tab': ['CmdOrCtrl+Shift+T'],
  'close-window': ['CmdOrCtrl+Shift+W'],
  'new-workspace': ['CmdOrCtrl+Shift+N'],
  'next-tab': ['CmdOrCtrl+Tab'],
  'prev-tab': ['CmdOrCtrl+Shift+Tab'],
  'toggle-sidebar': ['CmdOrCtrl+\\'],
  'focus-url': ['CmdOrCtrl+L'],
  search: ['CmdOrCtrl+P'],
  'command-palette': ['CmdOrCtrl+Shift+P'],
  back: ['CmdOrCtrl+['],
  forward: ['CmdOrCtrl+]'],
  reload: ['CmdOrCtrl+R'],
  settings: ['CmdOrCtrl+,'],
  'page-devtools': ['CmdOrCtrl+Shift+I'],
  'ui-devtools': [],
  'find-in-page': ['CmdOrCtrl+F'],
  'save-page': ['CmdOrCtrl+S'],
  'tab-1': ['CmdOrCtrl+1'],
  'tab-2': ['CmdOrCtrl+2'],
  'tab-3': ['CmdOrCtrl+3'],
  'tab-4': ['CmdOrCtrl+4'],
  'tab-5': ['CmdOrCtrl+5'],
  'tab-6': ['CmdOrCtrl+6'],
  'tab-7': ['CmdOrCtrl+7'],
  'tab-8': ['CmdOrCtrl+8'],
  'tab-9': ['CmdOrCtrl+9'],
  // Move/Duplicate actions ship unbound — they're surfaced through context
  // menus and the command palette by default. An empty array keeps the
  // parsing path in main/index.ts a no-op (parseAcceleratorShortcut returns
  // null) until the user records a binding here.
  'duplicate-tab': [],
  'move-tab': [],
  'rename-tab-group': [],
  'move-group': [],
  'duplicate-group': [],
  'add-to-bookshelf': [],
  'toggle-bookshelf': ['CmdOrCtrl+Shift+B'],
  'open-downloads': ['CmdOrCtrl+J'],
  // Settings lists it (ACTION_LABELS), so a shortcut recorded for it must
  // survive the filter too.
  'open-bangs': [],
  'dark-pages': ['Alt+Shift+D'],
  'dark-pages-site': ['Alt+Shift+A'],
  // The rest of the app's commands ship unbound; listed so a recorded
  // shortcut survives (main's table has the same keys).
  'new-group': [],
  'close-group': [],
  'close-duplicate-tabs': [],
  'add-to-new-group': [],
  'ungroup-tab': [],
  'ungroup-all-tabs': [],
  'expand-all-groups': [],
  'collapse-all-groups': [],
  'rename-workspace': [],
  'close-workspace': [],
  'delete-workspace': [],
  'import-workspaces': [],
  'export-workspaces': [],
  'workspace-menu': [],
  'new-profile': [],
  'rename-profile': [],
  'delete-profile': [],
  'profile-menu': [],
  'app-menu': [],
  'extensions-menu': [],
  'manage-extensions': [],
  'site-info': [],
  'auto-reload': [],
  'hard-reload': [],
  'empty-cache-reload': [],
  go: [],
  'dark-pages-menu': [],
  'dark-pages-settings': [],
  'zoom-in': [],
  'zoom-out': [],
  'zoom-reset': [],
  'check-updates': [],
  'install-update': [],
  about: [],
  'minimize-window': [],
  'maximize-window': [],
  'restore-window': [],
  quit: [],
}

function cloneDefaultKeybindings(): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const [key, list] of Object.entries(DEFAULT_KEYBINDINGS)) {
    out[key] = [...list]
  }
  return out
}

interface Props {
  open: boolean
  onClose: () => void
  settings: Settings | null
  onSave: (settings: Settings) => void
  onAppearancePreview?: (preview: AppearancePreview) => void
  /** Versioned request to switch panes. See {@link SettingsTabRequest}. */
  tabRequest?: SettingsTabRequest | null
  /** The window's parsed Vim keymap, as saved; null (the beat at launch
   *  before the window's Vim starts) gives Settings no Vim keys. */
  vimKeymap?: ParsedVimKeymap | null
}

// Bitwarden from the Chrome Web Store and from Edge Add-ons.
const BITWARDEN_EXTENSION_IDS = new Set(['nngceckbapebfimnlniiiahkandclblb', 'jbkfoedolllekgbhcbcoahefnbanhhlh'])

function siteHostOf(input: string): string {
  const text = input.trim().toLowerCase()
  if (!text) return ''
  try {
    return new URL(text.includes('://') ? text : `https://${text}`).hostname
  } catch {
    return ''
  }
}

function originHost(origin: string): string {
  try { return new URL(origin).host } catch { return origin }
}

function formatPasswordDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

/** Convert a KeyboardEvent into an Electron accelerator string */
function eventToKeyToken(e: KeyboardEvent): string | null {
  // Ignore bare modifier presses
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null

  // Prefer physical key code so Alt/Option combos don't become layout symbols.
  if (/^Key[A-Z]$/.test(e.code)) {
    return e.code.slice(3)
  }
  if (/^Digit[0-9]$/.test(e.code)) {
    return e.code.slice(5)
  }

  const codeMap: Record<string, string> = {
    Numpad0: '0',
    Numpad1: '1',
    Numpad2: '2',
    Numpad3: '3',
    Numpad4: '4',
    Numpad5: '5',
    Numpad6: '6',
    Numpad7: '7',
    Numpad8: '8',
    Numpad9: '9',
    NumpadAdd: '+',
    NumpadSubtract: '-',
    NumpadMultiply: '*',
    NumpadDivide: '/',
    NumpadDecimal: '.',
    Backquote: '`',
    Minus: '-',
    Equal: '=',
    BracketLeft: '[',
    BracketRight: ']',
    Backslash: '\\',
    Semicolon: ';',
    Quote: "'",
    Comma: ',',
    Period: '.',
    Slash: '/',
  }
  if (codeMap[e.code]) return codeMap[e.code]

  // Map key names to Electron names
  const keyMap: Record<string, string> = {
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    ' ': 'Space',
    Enter: 'Return',
    Escape: 'Escape',
    Backspace: 'Backspace',
    Delete: 'Delete',
    Tab: 'Tab',
    ',': ',',
    '.': '.',
    '/': '/',
    '\\': '\\',
    '[': '[',
    ']': ']',
    '-': '-',
    '=': '=',
    '`': '`',
    ';': ';',
    "'": "'",
  }

  let key = keyMap[e.key] || e.key.toUpperCase()
  // Single char keys
  if (key.length === 1) key = key.toUpperCase()
  return key
}

/** Convert a KeyboardEvent into an Electron accelerator string */
function eventToAccelerator(e: KeyboardEvent): string | null {
  const parts: string[] = []

  if (e.metaKey || e.ctrlKey) parts.push('CmdOrCtrl')
  if (e.shiftKey) parts.push('Shift')
  if (e.altKey) parts.push('Alt')

  const key = eventToKeyToken(e)
  if (!key) return null
  parts.push(key)
  return parts.join('+')
}

/** An Electron accelerator as the key caps to show. */
function acceleratorKeys(accel: string): string[] {
  const isMac = navigator.platform.includes('Mac')
  return accel
    .replace(/CmdOrCtrl/g, isMac ? '⌘' : 'Ctrl')
    .replace(/Shift/g, isMac ? '⇧' : 'Shift')
    .replace(/Alt/g, isMac ? '⌥' : 'Alt')
    .split('+')
    .filter(Boolean)
}

export type SettingsTab = SettingsSection
type Tab = SettingsTab

const SECTION_ICONS: Record<SettingsSection, LucideIcon> = {
  general: SlidersHorizontal,
  search: Search,
  appearance: Palette,
  darkPages: Moon,
  passwords: KeyRound,
  network: Wifi,
  enterprise: Building2,
  vim: SquareTerminal,
  shortcuts: Keyboard,
  extensions: Puzzle,
  permissions: ShieldCheck,
  sync: Cloud,
  about: Info,
}

/** The search engine segment's Custom choice (an address of one's own). */
const CUSTOM_ENGINE = '\u0000custom'

/** The keymap's file in main/external-editor.ts. */
const KEYMAP_EDITOR_KEY = 'vim-keymap'

/** Order + labels for the Cloud Sync category checkboxes. */
const SYNC_CATEGORY_LABELS: { id: SyncCategory; label: string; hint: string }[] = [
  { id: 'state', label: 'Tabs & workspaces', hint: 'Profiles, workspaces, tab groups and tabs' },
  { id: 'bookshelf', label: 'Bookshelf', hint: 'Reading queue and groups' },
  { id: 'settings', label: 'Settings & keybindings', hint: 'Appearance, search, shortcuts, proxy' },
  { id: 'history', label: 'History', hint: 'Address-bar autocomplete history' },
  { id: 'permissions', label: 'Site permissions', hint: 'Per-site mic / camera / location decisions' },
  { id: 'extensions', label: 'Extensions', hint: 'Installed extensions (re-downloaded per device)' },
  { id: 'darkPages', label: 'Dark pages', hint: 'On / off, style, comfort and per-site rules' },
]

/** Under the keymap's buttons: the editor it opens in, or the choice of one. */
function ExternalEditorLine({ editor, choosing, watching, error, onChoose, onChange }: {
  editor: ExternalEditor | null
  choosing: boolean
  watching: boolean
  error: string | null
  onChoose: (choice: 'system' | 'pick' | 'cancel') => void
  onChange: () => void
}) {
  if (choosing) {
    return (
      <div className="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-border px-3 py-2 text-xs">
        <span className="text-muted-foreground">Open the keymap in</span>
        <Button variant="secondary" data-vim-item="vim:editor-system" onClick={() => onChoose('system')}>
          The system&apos;s default editor
        </Button>
        <Button variant="secondary" data-vim-item="vim:editor-pick" onClick={() => onChoose('pick')}>
          <FolderOpen size={12} />
          A program…
        </Button>
        <Button variant="ghost" data-vim-item="vim:editor-cancel" onClick={() => onChoose('cancel')}>Cancel</Button>
      </div>
    )
  }
  if (!editor && !error) return null
  const name = !editor ? '' : editor.kind === 'system' ? "the system's default editor" : editor.path.split(/[\\/]/).pop()
  return (
    <p className="mb-2 text-[11px] text-muted-foreground">
      {editor && <>
        Opens in <span className="text-foreground" title={editor.kind === 'program' ? editor.path : undefined}>{name}</span>
        {watching && ' — each save there comes back here; Save keeps it'}
        {' · '}
        <LinkButton data-vim-item="vim:editor-change" onClick={onChange}>Change</LinkButton>
      </>}
      {error && <span className="block text-destructive">Couldn&apos;t open it: {error}</span>}
    </p>
  )
}

function syncStatusLabel(info: CloudSyncInfo | null): string {
  if (!info || !info.enabled) return 'Off'
  if (info.state === 'syncing') return 'Syncing…'
  if (info.state === 'error') return `Error: ${info.error ?? 'sync failed'}`
  if (info.lastSync) return `Last synced ${new Date(info.lastSync).toLocaleString()}`
  return 'Idle'
}

/**
 * Versioned request from the parent to switch to a specific tab. The
 * version bump is what fires the effect — re-issuing the same tab after a
 * dismiss-and-reopen still triggers a switch. Used by the macOS app menu
 * "About Vimperium" entry to deep-link into the About pane.
 */
export interface SettingsTabRequest {
  tab: SettingsTab
  /** With the Extensions pane: the extension whose details (permissions,
   *  keyboard shortcuts) open, scrolled to. */
  extensionId?: string
  /** A place in the pane to scroll to the top: its data-settings-anchor. */
  anchor?: string
  v: number
}

interface DefaultBrowserStatus {
  platform: string
  isDefault: boolean
  isDefaultHttp: boolean
  isDefaultHttps: boolean
  /** False on Windows: changing the default needs a manual confirm step in
   *  Settings → Default Apps, so the renderer surfaces a different button
   *  label and an extra hint when the system pane has just been opened. */
  canSetProgrammatically: boolean
}

interface SetAsDefaultBrowserResult {
  status: DefaultBrowserStatus
  openedSystemPane: boolean
}

interface ExtensionInfo {
  id: string
  name: string
  shortName?: string
  version: string
  description?: string
  enabled: boolean
  pinned: boolean
  path: string
  hostPermissions: string[]
  permissions: string[]
  optionalPermissions?: string[]
  contentScriptMatches?: string[]
  permissionsFromOriginal?: boolean
  hasOptionsPage: boolean
  hasAction: boolean
  actionDefaultTitle?: string
  iconUrl?: string | null
  installedAt: number
  store?: 'chrome' | 'edge'
  storeVersion?: string
  updateCheckedAt?: number
}

/** The store's version when it is newer than the installed one. */
function availableUpdate(ext: ExtensionInfo): string | null {
  return ext.storeVersion && isNewerVersion(ext.storeVersion, ext.version) ? ext.storeVersion : null
}

function agoLabel(at: number): string {
  const min = Math.round((Date.now() - at) / 60_000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  const h = Math.round(min / 60)
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`
}

/** One manifest `commands` entry and its current binding ('' = none). */
interface ExtensionCommand {
  name: string
  description: string
  shortcut: string
  suggested: string
}

function normalizeKeybindingValue(raw: string): string {
  let value = raw.trim()
  if (!value) return ''

  value = value
    .replace(/\u21E5/g, 'Tab+')
    .replace(/\u2318/g, 'CmdOrCtrl+')
    .replace(/\u2325/g, 'Alt+')
    .replace(/\u21E7/g, 'Shift+')
    .replace(/\s+/g, '')
    .replace(/\+{2,}/g, '+')
    .replace(/^\+|\+$/g, '')

  return value
}

function readBindingList(value: unknown): string[] {
  if (typeof value === 'string') return value ? [value] : []
  if (!Array.isArray(value)) return []
  return value.filter((entry): entry is string => typeof entry === 'string')
}

/** Normalize and dedupe the user's keybindings into a Record<string, string[]>.
 *  Tolerates legacy single-string values (one-element array on output) and
 *  fills in defaults for any action absent from the input — matching the
 *  shape we send back to main on save. */
function normalizeKnownKeybindings(
  raw: Record<string, unknown> | undefined,
): Record<string, string[]> {
  const next: Record<string, string[]> = cloneDefaultKeybindings()
  if (!raw) return next
  for (const key of Object.keys(DEFAULT_KEYBINDINGS)) {
    if (!(key in raw)) continue
    const list: string[] = []
    for (const candidate of readBindingList(raw[key])) {
      const normalized = normalizeKeybindingValue(candidate)
      if (!normalized) continue
      if (list.includes(normalized)) continue
      list.push(normalized)
      if (list.length >= MAX_BINDINGS_PER_ACTION) break
    }
    next[key] = list
  }
  return next
}

/** What each page is about: its header's second line. */
const PAGE_DESCRIPTIONS: Record<SettingsSection, string> = {
  general: 'What a new tab opens, the search engine and bangs, the default browser, and wiping everything.',
  search: 'Which fields Search Everything and the Downloads page look through.',
  appearance: 'The theme and its background, and whether the interface moves.',
  darkPages: 'Vimperium\'s own dark mode for web pages — done by Chromium as the page paints, so it\'s instant on every page, its frames included, and never slows a page down. Changes apply right away.',
  passwords: 'Fill website sign-ins and offer to save changes. Passwords are encrypted with Windows DPAPI or macOS Keychain and stay on this device.',
  network: 'How Vimperium reaches the internet: the proxy and DNS-over-HTTPS.',
  enterprise: 'Single sign-on for corporate sites, and the sign-ins saved for them.',
  vim: 'COMMAND and INSERT: where the keyboard goes, how the mode is shown, and the keymap — every binding as a line of text.',
  shortcuts: 'Every command and the keys it\'s on, found by what it does or by a key.',
  extensions: 'Install Chrome extensions from the Chrome Web Store or Edge Add-ons, and manage the ones installed.',
  permissions: 'What sites may use — camera, microphone, location and the rest — by default and site by site.',
  sync: 'Sync your data across devices through a folder that OneDrive, Dropbox, Google Drive or iCloud Drive already keeps in the cloud. No account needed — Vimperium just reads and writes JSON files directly in the folder you pick.',
  about: 'The version, updates, where Vimperium keeps its data, and who made it.',
}

export function SettingsDialog({ open, onClose, settings, onSave, onAppearancePreview, tabRequest, vimKeymap }: Props) {
  const [activeTab, setActiveTab] = useState<Tab>(() => tabRequest?.tab ?? 'general')

  // Switch to the parent-requested tab whenever a fresh request arrives —
  // even if the dialog was already open, so re-clicking "About" in the
  // macOS app menu always lands on About regardless of the previous tab.
  // The keys go into that section too (by the Vim keys' hook, below).
  useEffect(() => {
    if (tabRequest) setActiveTab(tabRequest.tab)
  }, [tabRequest?.v])
  const [theme, setTheme] = useState<ThemeChoice>('dark')
  const [lightVariant, setLightVariant] = useState<string>(LIGHT_VARIANTS[0].id)
  const [darkVariant, setDarkVariant] = useState<string>(DARK_VARIANTS[0].id)
  const [density, setDensity] = useState<Density>(DEFAULT_DENSITY)
  const [newTabFocus, setNewTabFocus] = useState<'site' | 'url'>('site')
  const [pageFocus, setPageFocus] = useState<'ignore' | 'take'>('ignore')
  // The mode the address editor opens in, each way it opens.
  const [urlEditorClickMode, setUrlEditorClickMode] = useState<'insert' | 'command'>('insert')
  const [urlEditorNewTabMode, setUrlEditorNewTabMode] = useState<'insert' | 'command'>('insert')
  const [urlEditorEditMode, setUrlEditorEditMode] = useState<'insert' | 'command'>('insert')
  const [hideSidebarInInsert, setHideSidebarInInsert] = useState(false)
  const [vimIndicator, setVimIndicator] = useState<VimIndicator>(DEFAULT_VIM_INDICATOR)
  const [vimEdge, setVimEdge] = useState<VimEdge>(DEFAULT_VIM_EDGE)
  const [vimEdgeEverywhere, setVimEdgeEverywhere] = useState(DEFAULT_VIM_EDGE_EVERYWHERE)
  const [vimEdgeSpeed, setVimEdgeSpeed] = useState<number>(VIM_EDGE_SPEED.default)
  const [vimEdgeRest, setVimEdgeRest] = useState<number>(VIM_EDGE_REST.default)
  // Null till one is picked, here or before: saved as null, so the
  // platform's default stays the platform's.
  const [motion, setMotion] = useState<MotionChoice | null>(null)
  const [vimKeymapText, setVimKeymapText] = useState(DEFAULT_VIM_KEYMAP)
  const [defaultUrl, setDefaultUrl] = useState('')
  const [searchEngine, setSearchEngine] = useState(SEARCH_ENGINES.Google)
  const [searchSuggestions, setSearchSuggestions] = useState(true)
  // What Search Everything's filter goes by, per kind.
  const [searchFields, setSearchFields] = useState<SearchFields>(DEFAULT_SEARCH_FIELDS)
  const [bangsEnabled, setBangsEnabled] = useState(true)
  const [keepSessionCookies, setKeepSessionCookies] = useState(true)
  const [proxy, setProxy] = useState<ProxySettings>({ ...DEFAULT_PROXY_SETTINGS })
  const [dohMode, setDohMode] = useState<'off' | 'automatic' | 'secure'>('automatic')
  const [authServerAllowlist, setAuthServerAllowlist] = useState('')
  const [passwordManagerEnabled, setPasswordManagerEnabled] = useState(true)
  const [passwordOfferToSave, setPasswordOfferToSave] = useState(true)
  // An extension that took Offer to save over through chrome.privacy
  // (Bitwarden as default password manager): the switch shows its value.
  const [saveController, setSaveController] = useState<{ extensionId: string; name: string; value: boolean | string } | null>(null)
  const [passwordAutofill, setPasswordAutofill] = useState<'automatic' | 'on-focus' | 'off'>('automatic')
  const [passkeyPick, setPasskeyPick] = useState<'off' | 'sites' | 'all'>('sites')
  const [passkeySites, setPasskeySites] = useState<string[]>([])
  const [passkeySiteInput, setPasskeySiteInput] = useState('')
  const [keybindings, setKeybindings] = useState<Record<string, string[]>>(() => cloneDefaultKeybindings())
  const [permissionDefaults, setPermissionDefaults] = useState<Record<PermissionKind, PermissionPolicy>>(
    () => buildDefaultPermissionDefaults(),
  )
  // Per-site exceptions live in their own main-process store (not in Settings),
  // so they load/clear independently of the Save button.
  const [permissionGrants, setPermissionGrants] = useState<PermissionGrant[]>([])
  // Saved HTTP-auth sign-ins also live in their own main-process store (never
  // synced), so they load/remove independently of the Save button.
  const [savedCredentials, setSavedCredentials] = useState<SavedCredentialInfo[]>([])
  const profiles = useAppStore((s) => s.profiles)
  const activeProfileId = useAppStore((s) => s.activeProfileId)
  const [passwordEntries, setPasswordEntries] = useState<PasswordEntryInfo[]>([])
  // Passkeys exist only on macOS, where Vimperium is its own authenticator.
  const passkeysSupported = navigator.platform.includes('Mac')
  const [passkeys, setPasskeys] = useState<PasskeyInfo[]>([])
  const [passkeyToRemove, setPasskeyToRemove] = useState<PasskeyInfo | null>(null)
  const [passwordPartition, setPasswordPartition] = useState('')
  const [passwordSearch, setPasswordSearch] = useState('')
  const [passwordImporting, setPasswordImporting] = useState(false)
  const [passwordExporting, setPasswordExporting] = useState(false)
  const [edgeSource, setEdgeSource] = useState<EdgePasswordSourceInfo | null>(null)
  const [edgeDetecting, setEdgeDetecting] = useState(false)
  const [edgeImporting, setEdgeImporting] = useState(false)
  const [edgeImportConfirmOpen, setEdgeImportConfirmOpen] = useState(false)
  const [edgeExportHelpOpen, setEdgeExportHelpOpen] = useState(false)
  const [edgeExportOpeningProfile, setEdgeExportOpeningProfile] = useState<string | null>(null)
  const [passwordNotice, setPasswordNotice] = useState<string | null>(null)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [passwordClearConfirmOpen, setPasswordClearConfirmOpen] = useState(false)
  const [passwordEditor, setPasswordEditor] = useState<{
    id?: string
    origin: string
    username: string
    password: string
    /** The saved password the editor was filled with, when it could be
     *  fetched — saving it unchanged keeps the stored value as is. */
    original?: string
  } | null>(null)
  const [editorPasswordVisible, setEditorPasswordVisible] = useState(false)
  // Edge-style record view: the open entry shows its details, the password
  // masked until clicked. Revealed passwords are kept only while this pane
  // shows the profile they belong to.
  const [openPasswordId, setOpenPasswordId] = useState<string | null>(null)
  const [revealedPasswords, setRevealedPasswords] = useState<Record<string, string>>({})
  const [passwordBusyId, setPasswordBusyId] = useState<string | null>(null)
  const [copiedPasswordField, setCopiedPasswordField] = useState<{ id: string; field: 'username' | 'password' } | null>(null)
  // Manual "add a site" form (for when a site never triggers an auto-prompt).
  const [addSiteOrigin, setAddSiteOrigin] = useState('')
  const [addSiteKind, setAddSiteKind] = useState<PermissionKind>('microphone')
  const [addSiteDecision, setAddSiteDecision] = useState<'allow' | 'block'>('allow')
  const [addSitePartition, setAddSitePartition] = useState('')
  const [addSiteError, setAddSiteError] = useState<string | null>(null)
  const [hostWindow, setHostWindow] = useState<Window | null>(null)
  // Vim mode's keys (further down): what Save would keep as Settings
  // opened, the filter, the hint bar's states, and the form's elements.
  const [baselineTick, setBaselineTick] = useState(0)
  const [filterQuery, setFilterQuery] = useState('')
  const [filterActive, setFilterActive] = useState(false)
  const [filterSelected, setFilterSelected] = useState(0)
  const [formRoot, setFormRoot] = useState<HTMLDivElement | null>(null)
  const [contentEl, setContentEl] = useState<HTMLDivElement | null>(null)
  const [syncRestartConfirmOpen, setSyncRestartConfirmOpen] = useState(false)
  const [wipeConfirmOpen, setWipeConfirmOpen] = useState(false)
  const [appVersion, setAppVersion] = useState<string>('')
  const [appPaths, setAppPaths] = useState<{ userData: string; cache: string; logs: string; appName: string } | null>(null)
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>({ phase: 'idle' })
  const [extensions, setExtensions] = useState<ExtensionInfo[]>([])
  // Bitwarden as default password manager: Vimperium's manager is off as a whole (main checks it too).
  const pmOverridden = saveController?.value === false
  const pmOn = passwordManagerEnabled && !pmOverridden
  const saveControllerIcon = saveController ? extensions.find((e) => e.id === saveController.extensionId)?.iconUrl ?? null : null
  // Same shape as Runwa's "Overridden by remapper": warning badge, then what overrides.
  const saveControllerNote = (action?: React.ReactNode) => saveController && (
    <OverrideNote
      by="extension"
      className="mt-3"
      icon={saveControllerIcon ? <img src={saveControllerIcon} alt="" /> : <Puzzle />}
      action={action}
      title={saveController.value === false
        ? "It is the default password manager, so Vimperium's own password manager is off."
        : 'It decides whether Vimperium offers to save passwords.'}
    >
      {saveController.name}
    </OverrideNote>
  )
  const bitwarden = extensions.find((e) => e.enabled && BITWARDEN_EXTENSION_IDS.has(e.id)) ?? null
  const addPasskeySite = (): void => {
    const host = siteHostOf(passkeySiteInput)
    if (host && !passkeySites.includes(host)) setPasskeySites([...passkeySites, host])
    setPasskeySiteInput('')
  }
  const [extInput, setExtInput] = useState('')
  // Rows showing their permissions & shortcuts.
  const [expandedExtensions, setExpandedExtensions] = useState<Set<string>>(new Set())
  const [extCommands, setExtCommands] = useState<Record<string, ExtensionCommand[]>>({})
  const [recordingCommand, setRecordingCommand] = useState<{ extensionId: string; command: string } | null>(null)
  const [commandError, setCommandError] = useState<{ extensionId: string; command: string; message: string } | null>(null)
  const [extInstalling, setExtInstalling] = useState(false)
  const [extError, setExtError] = useState<string | null>(null)
  const [defaultBrowserStatus, setDefaultBrowserStatus] = useState<DefaultBrowserStatus | null>(null)
  const edgeAppBoundPasswordCount = edgeSource?.appBoundPasswordCount || 0
  const edgeDirectPasswordCount = Math.max(0, (edgeSource?.passwordCount || 0) - edgeAppBoundPasswordCount)
  const [defaultBrowserBusy, setDefaultBrowserBusy] = useState(false)
  // Set after the user clicks "Make default" on Windows — the OS pane has
  // been opened and we want to remind them to actually pick Vimperium there
  // until the next status refresh confirms the change took effect.
  const [defaultBrowserSystemPaneOpened, setDefaultBrowserSystemPaneOpened] = useState(false)
  // The browser the Open Link picker's ⌘↵ / Ctrl+Enter passes links on to —
  // this computer's,
  // saved as soon as it's picked rather than with the other settings.
  const otherBrowserOnMac = navigator.platform.includes('Mac')
  const otherBrowserSupported = otherBrowserOnMac || navigator.platform.startsWith('Win')
  const passOnKeys = otherBrowserOnMac ? '⌘↵' : 'Ctrl+Enter'
  const [otherBrowser, setOtherBrowser] = useState<OtherBrowser | null>(null)
  const [installedBrowsers, setInstalledBrowsers] = useState<OtherBrowser[]>([])
  const originalAppearanceRef = useRef<AppearancePreview>({
    theme: 'dark',
    lightVariant: LIGHT_VARIANTS[0].id,
    darkVariant: DARK_VARIANTS[0].id,
    density: DEFAULT_DENSITY,
    vimIndicator: DEFAULT_VIM_INDICATOR,
    vimEdge: DEFAULT_VIM_EDGE,
    vimEdgeEverywhere: DEFAULT_VIM_EDGE_EVERYWHERE,
    vimEdgeSpeed: VIM_EDGE_SPEED.default,
    vimEdgeRest: VIM_EDGE_REST.default,
    motion: null,
  })

  // Subscribe to updater status while the dialog is open so the
  // General → Updates section reflects live download / install events.
  useEffect(() => {
    if (!open) return
    const api = (window as any).electronAPI
    if (!api) return
    api.getAppVersion?.().then((v: string) => { if (v) setAppVersion(v) })
    api.getAppPaths?.().then((p: typeof appPaths) => { if (p) setAppPaths(p) })
    api.getUpdaterStatus?.().then((s: UpdateStatus) => { if (s) setUpdateStatus(s) })
    const cleanup = api.onUpdaterStatus?.((s: UpdateStatus) => setUpdateStatus(s))
    return cleanup
  }, [open])

  const [testNotice, setTestNotice] = useState<{ ok: boolean; text: string } | null>(null)
  const handleTestNotification = useCallback(async () => {
    setTestNotice({ ok: true, text: 'Sending…' })
    const api = (window as any).electronAPI
    const result = (await api?.sendTestNotification?.()) as
      | { shown: boolean; error?: string; unconfirmed?: boolean }
      | undefined
    if (!result) setTestNotice({ ok: false, text: 'Not available in this build.' })
    else if (!result.shown) setTestNotice({ ok: false, text: `Windows didn't show it: ${result.error ?? 'unknown error'}` })
    else {
      setTestNotice({
        ok: true,
        text: result.unconfirmed
          ? 'Sent. If nothing appeared, check Focus assist / Do not disturb and that Vimperium is allowed in Windows notification settings.'
          : 'Shown — look at the corner of the screen or the notification center.',
      })
    }
  }, [])

  const handleCheckForUpdates = useCallback(async () => {
    const api = (window as any).electronAPI
    if (!api) return
    setUpdateStatus({ phase: 'checking' })
    try {
      const s = await api.checkForUpdates?.()
      if (s) setUpdateStatus(s)
    } catch (err: unknown) {
      setUpdateStatus({ phase: 'error', message: err instanceof Error ? err.message : String(err) })
    }
  }, [])

  const handleInstallUpdate = useCallback(() => {
    const api = (window as any).electronAPI
    api?.installUpdate?.()
  }, [])

  // Load the default-browser status whenever the Settings dialog opens, and
  // refresh whenever the popup regains focus. macOS shows a system prompt
  // that we can't observe directly — refreshing on focus catches the user
  // returning to the app after accepting it. Same idea for Windows after the
  // user picks Vimperium in Settings → Default Apps and Cmd/Alt-Tabs back.
  useEffect(() => {
    if (!open) return
    const api = (window as any).electronAPI
    if (!api?.getDefaultBrowserStatus) return

    const refresh = (): void => {
      api.getDefaultBrowserStatus().then((s: DefaultBrowserStatus) => {
        if (!s) return
        setDefaultBrowserStatus(s)
        if (s.isDefault) setDefaultBrowserSystemPaneOpened(false)
      })
    }

    refresh()
    setDefaultBrowserSystemPaneOpened(false)
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [open])

  useEffect(() => {
    if (!open || !otherBrowserSupported) return
    Promise.all([window.electronAPI.otherBrowserGet(), window.electronAPI.otherBrowserList()])
      .then(([chosen, browsers]) => {
        setOtherBrowser(chosen)
        setInstalledBrowsers(browsers)
      })
      .catch((err) => {
        console.warn('SettingsDialog: other browser load failed', String(err))
      })
  }, [open, otherBrowserSupported])

  const handleOtherBrowserChange = useCallback((id: string) => {
    const pick = installedBrowsers.find((browser) => browser.id === id) ?? null
    window.electronAPI.otherBrowserSet(pick).then(setOtherBrowser).catch((err) => {
      console.warn('SettingsDialog: other browser save failed', String(err))
    })
  }, [installedBrowsers])

  const handleMakeDefaultBrowser = useCallback(async () => {
    const api = (window as any).electronAPI
    if (!api?.setAsDefaultBrowser) return
    setDefaultBrowserBusy(true)
    try {
      const result: SetAsDefaultBrowserResult = await api.setAsDefaultBrowser()
      if (result?.status) setDefaultBrowserStatus(result.status)
      setDefaultBrowserSystemPaneOpened(!!result?.openedSystemPane)
      // setAsDefaultProtocolClient returns synchronously, but on macOS the
      // OS prompt shown to the user is asynchronous — the actual default
      // doesn't change until they click "Use Vimperium". Re-poll a few times
      // so the UI updates without requiring a manual focus/refresh.
      const delays = [800, 2000, 5000]
      for (const delay of delays) {
        setTimeout(() => {
          api.getDefaultBrowserStatus().then((s: DefaultBrowserStatus) => {
            if (!s) return
            setDefaultBrowserStatus(s)
            if (s.isDefault) setDefaultBrowserSystemPaneOpened(false)
          })
        }, delay)
      }
    } finally {
      setDefaultBrowserBusy(false)
    }
  }, [])

  const handleRefreshDefaultBrowser = useCallback(async () => {
    const api = (window as any).electronAPI
    if (!api?.getDefaultBrowserStatus) return
    const s: DefaultBrowserStatus = await api.getDefaultBrowserStatus()
    if (s) setDefaultBrowserStatus(s)
    if (s?.isDefault) setDefaultBrowserSystemPaneOpened(false)
  }, [])

  // ── Extensions ──
  // Load + subscribe when the Extensions tab becomes visible, or when the
  // dialog first opens — broadcasts from main keep the list fresh even if
  // the user stays on this tab across installs/uninstalls from elsewhere.
  useEffect(() => {
    if (!open) return
    const api = (window as any).electronAPI
    if (!api?.listExtensions) return
    const loadCommands = (): void => {
      api.listExtensionCommands?.().then((list: Array<{ extensionId: string; commands: ExtensionCommand[] }>) =>
        setExtCommands(Object.fromEntries((list || []).map((e) => [e.extensionId, e.commands]))),
      )
    }
    api.listExtensions().then((list: ExtensionInfo[]) => setExtensions(list || []))
    loadCommands()
    const cleanup = api.onExtensionsChanged?.((list: ExtensionInfo[]) => {
      setExtensions(list || [])
      loadCommands()
    })
    return cleanup
  }, [open])

  useEffect(() => {
    if (!open) return
    const api = window.electronAPI
    const refresh = (): void => {
      void api.passwordSaveController?.().then(setSaveController, () => setSaveController(null))
    }
    refresh()
    const offPrivacy = api.onPrivacySettingsChanged?.(refresh)
    const offExtensions = api.onExtensionsChanged?.(refresh)
    return () => {
      offPrivacy?.()
      offExtensions?.()
    }
  }, [open])

  const showExtension = useCallback((id: string) => {
    setActiveTab('extensions')
    setExpandedExtensions((prev) => (prev.has(id) ? prev : new Set(prev).add(id)))
  }, [])

  // A request for a place in a pane (the keys page's s: the keymap), at the top.
  useEffect(() => {
    const anchor = tabRequest?.anchor
    if (!open || !anchor || !contentEl) return
    const timer = setTimeout(() => {
      contentEl.querySelector(`[data-settings-anchor="${anchor}"]`)?.scrollIntoView({ block: 'start' })
    }, 250)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tabRequest?.v, contentEl])

  // A request for one extension's keyboard shortcuts (its menu's entry in
  // the toolbar): its details open, in sight.
  useEffect(() => {
    const id = tabRequest?.extensionId
    if (!open || !id) return
    setExpandedExtensions((prev) => (prev.has(id) ? prev : new Set(prev).add(id)))
    const timer = setTimeout(() => {
      contentEl?.querySelector(`[data-vim-item^="ext-cmd:${id}:"]`)?.scrollIntoView({ block: 'center' })
    }, 250)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tabRequest?.v, contentEl])

  const toggleExtensionDetails = useCallback((id: string) => {
    setExpandedExtensions((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const applyExtensionCommand = useCallback((extensionId: string, command: string, accelerator: string) => {
    const api = (window as any).electronAPI
    api.setExtensionCommand?.(extensionId, command, accelerator).then(
      (list: Array<{ extensionId: string; commands: ExtensionCommand[] }>) =>
        setExtCommands(Object.fromEntries((list || []).map((e) => [e.extensionId, e.commands]))),
    )
  }, [])

  // Record an extension shortcut: the next key combination (Escape
  // cancels). Like Chrome, it must use Ctrl or Alt, and may not take a
  // combination Vimperium or another extension already uses.
  useEffect(() => {
    if (!recordingCommand || !hostWindow) return
    const { extensionId, command } = recordingCommand
    const onKeyDown = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setRecordingCommand(null)
        return
      }
      const accel = eventToAccelerator(e)
      if (!accel) return // a bare modifier — wait for the key
      const fail = (message: string): void => {
        setCommandError({ extensionId, command, message })
        setRecordingCommand(null)
      }
      if (!/(^|\+)(CmdOrCtrl|Alt)\+/.test(accel)) {
        fail('Extension shortcuts need Ctrl or Alt.')
        return
      }
      const pretty = accel.replace(/CmdOrCtrl/g, navigator.platform.includes('Mac') ? '⌘' : 'Ctrl')
      const appAction = Object.entries(keybindings).find(([, list]) => list.includes(accel))?.[0]
      if (appAction) {
        fail(`${pretty} is already used by Vimperium (“${ACTION_LABELS[appAction] ?? appAction}”).`)
        return
      }
      for (const [otherId, commands] of Object.entries(extCommands)) {
        const taken = commands.find((c) => c.shortcut === accel && !(otherId === extensionId && c.name === command))
        if (taken) {
          const owner = extensions.find((x) => x.id === otherId)?.name ?? otherId
          fail(`${pretty} is already used by ${owner} (“${taken.description}”).`)
          return
        }
      }
      setCommandError(null)
      setRecordingCommand(null)
      applyExtensionCommand(extensionId, command, accel)
    }
    hostWindow.addEventListener('keydown', onKeyDown, true)
    return () => hostWindow.removeEventListener('keydown', onKeyDown, true)
  }, [recordingCommand, hostWindow, keybindings, extCommands, extensions, applyExtensionCommand])

  const handleInstallExtension = useCallback(async () => {
    const trimmed = extInput.trim()
    if (!trimmed) return
    setExtError(null)
    setExtInstalling(true)
    try {
      if ((await requestExtensionInstall(trimmed)) === 'installed') setExtInput('')
    } catch (err: unknown) {
      setExtError(err instanceof Error ? err.message : String(err))
    } finally {
      setExtInstalling(false)
    }
  }, [extInput])

  const [extUpdating, setExtUpdating] = useState<Set<string>>(new Set())
  const [extUpdateErrors, setExtUpdateErrors] = useState<Record<string, string>>({})
  const [extChecking, setExtChecking] = useState(false)

  const handleCheckExtensionUpdates = useCallback(async () => {
    setExtChecking(true)
    try {
      const list = await window.electronAPI.checkExtensionUpdates?.()
      if (Array.isArray(list)) setExtensions(list as ExtensionInfo[])
    } finally {
      setExtChecking(false)
    }
  }, [])

  const handleUpdateExtension = useCallback(async (ext: ExtensionInfo) => {
    setExtUpdating((prev) => new Set(prev).add(ext.id))
    setExtUpdateErrors(({ [ext.id]: _gone, ...rest }) => rest)
    try {
      await updateExtension(ext)
    } catch (err) {
      setExtUpdateErrors((prev) => ({ ...prev, [ext.id]: err instanceof Error ? err.message : String(err) }))
    } finally {
      setExtUpdating((prev) => { const next = new Set(prev); next.delete(ext.id); return next })
    }
  }, [])

  // One after another: an update that needs a new permission opens its
  // prompt, and two prompts can't be up at once.
  const handleUpdateAllExtensions = useCallback(async () => {
    for (const ext of extensions.filter((e) => availableUpdate(e))) await handleUpdateExtension(ext)
  }, [extensions, handleUpdateExtension])

  const handleToggleExtension = useCallback(async (id: string, next: boolean) => {
    const api = (window as any).electronAPI
    const updated = await api.setExtensionEnabled(id, next)
    if (Array.isArray(updated)) setExtensions(updated)
  }, [])

  const handleTogglePinned = useCallback(async (id: string, next: boolean) => {
    const api = (window as any).electronAPI
    const updated = await api.setExtensionPinned?.(id, next)
    if (Array.isArray(updated)) setExtensions(updated)
  }, [])

  const handleUninstallExtension = useCallback(async (id: string) => {
    const api = (window as any).electronAPI
    const updated = await api.uninstallExtension(id)
    if (Array.isArray(updated)) setExtensions(updated)
  }, [])

  const handleOpenExtensionOptions = useCallback(async (id: string) => {
    const api = (window as any).electronAPI
    await api.openExtensionOptions(id)
    // After opening a new tab with chrome-extension:// URL, close the
    // settings dialog so the tab is visible behind it.
    onClose()
  }, [onClose])

  // Open an extension store URL as a new tab in the active workspace, then
  // close Settings so the user lands on the freshly-opened page.
  const handleOpenStoreUrl = useCallback((url: string) => {
    const s = useAppStore.getState()
    if (s.activeWorkspaceId) s.addTabNearActive(s.activeWorkspaceId, url)
    onClose()
  }, [onClose])

  // Init from settings
  useEffect(() => {
    if (open && settings) {
      const lv = normalizeLightVariant(settings.lightVariant)
      const dv = normalizeDarkVariant(settings.darkVariant)
      const dens = normalizeDensity(settings.density)
      const indicator = normalizeVimIndicator(settings.vimIndicator)
      const edge = normalizeVimEdge(settings.vimEdge)
      const edgeEverywhere = settings.vimEdgeEverywhere === true
      const edgeSpeed = normalizeVimEdgeSpeed(settings.vimEdgeSpeed)
      const edgeRest = normalizeVimEdgeRest(settings.vimEdgeRest)
      const savedMotion = normalizeMotion(settings.motion)
      setTheme(settings.theme)
      setLightVariant(lv)
      setDarkVariant(dv)
      setDensity(dens)
      setNewTabFocus(settings.newTabFocus === 'url' ? 'url' : 'site')
      setPageFocus(settings.pageFocus === 'take' ? 'take' : 'ignore')
      setUrlEditorClickMode(settings.urlEditorClickMode === 'command' ? 'command' : 'insert')
      setUrlEditorNewTabMode(settings.urlEditorNewTabMode === 'command' ? 'command' : 'insert')
      setUrlEditorEditMode(settings.urlEditorEditMode === 'command' ? 'command' : 'insert')
      setHideSidebarInInsert(settings.hideSidebarInInsert === true)
      setVimIndicator(indicator)
      setVimEdge(edge)
      setVimEdgeEverywhere(edgeEverywhere)
      setVimEdgeSpeed(edgeSpeed)
      setVimEdgeRest(edgeRest)
      setMotion(savedMotion)
      setVimKeymapText(settings.vimKeymap ?? DEFAULT_VIM_KEYMAP)
      originalAppearanceRef.current = { theme: settings.theme, lightVariant: lv, darkVariant: dv, density: dens, vimIndicator: indicator, vimEdge: edge, vimEdgeEverywhere: edgeEverywhere, vimEdgeSpeed: edgeSpeed, vimEdgeRest: edgeRest, motion: savedMotion }
      setDefaultUrl(settings.defaultPageUrl)
      setSearchEngine(settings.searchEngine || SEARCH_ENGINES.Google)
      setSearchSuggestions(settings.searchSuggestions !== false)
      setSearchFields(normalizeSearchFields(settings.searchFields))
      setBangsEnabled(settings.bangsEnabled !== false)
      setKeepSessionCookies(settings.keepSessionCookies !== false)
      setProxy({ ...DEFAULT_PROXY_SETTINGS, ...settings.proxy })
      setDohMode(
        settings.dohMode === 'off' || settings.dohMode === 'secure' ? settings.dohMode : 'automatic'
      )
      setAuthServerAllowlist(typeof settings.authServerAllowlist === 'string' ? settings.authServerAllowlist : '')
      setPasswordManagerEnabled(settings.passwordManager?.enabled !== false)
      setPasswordOfferToSave(settings.passwordManager?.offerToSave !== false)
      setPasswordAutofill(
        settings.passwordManager?.autofill === 'on-focus' || settings.passwordManager?.autofill === 'off'
          ? settings.passwordManager.autofill
          : 'automatic',
      )
      const pick = settings.passwordManager?.bitwardenPasskeyPick
      setPasskeyPick(pick === 'off' || pick === 'all' ? pick : 'sites')
      setPasskeySites(Array.isArray(settings.passwordManager?.bitwardenPasskeySites) ? settings.passwordManager.bitwardenPasskeySites : [])
      setKeybindings(normalizeKnownKeybindings(settings.keybindings))
      setPermissionDefaults({
        ...buildDefaultPermissionDefaults(),
        ...(settings.permissionDefaults || {}),
      })
      // What Save would keep now is what there is to lose (below).
      setBaselineTick((tick) => tick + 1)
    }
  }, [open, settings])

  // Load the per-site permission exceptions when that tab is shown (and
  // refresh on open) so the list reflects decisions made since last view.
  useEffect(() => {
    if (!open || activeTab !== 'permissions') return
    window.electronAPI.permissionsList?.().then(setPermissionGrants).catch((err) => {
      console.warn('SettingsDialog: site permissions load failed', String(err))
    })
  }, [open, activeTab])

  // Passwords are scoped to a browser profile, just like cookies and login
  // sessions. Select the active profile on first open, then keep the list in
  // sync with the profile picker in this pane.
  useEffect(() => {
    if (!open || activeTab !== 'passwords') return
    const active = profiles.find((profile) => profile.id === activeProfileId)?.partition
    const partition = passwordPartition || active || profiles[0]?.partition || ''
    if (!partition) return
    if (partition !== passwordPartition) setPasswordPartition(partition)
    window.electronAPI.passwordsList(partition).then(setPasswordEntries).catch((err) => {
      setPasswordError(err instanceof Error ? err.message : String(err))
    })
    if (passkeysSupported) {
      window.electronAPI.passkeysList(partition).then(setPasskeys).catch((err) => {
        setPasswordError(err instanceof Error ? err.message : String(err))
      })
    }
  }, [open, activeTab, profiles, activeProfileId, passwordPartition, passkeysSupported])

  // Revealed passwords don't outlive the pane: forget them (and close the open
  // record) when Settings closes or moves to another pane.
  useEffect(() => {
    if (open && activeTab === 'passwords') return
    setRevealedPasswords({})
    setOpenPasswordId(null)
  }, [open, activeTab])

  useEffect(() => {
    if (!copiedPasswordField) return
    const t = setTimeout(() => setCopiedPasswordField(null), 1400)
    return () => clearTimeout(t)
  }, [copiedPasswordField])

  // Edge detection reads profile names and password counts only. The actual
  // password database is not decrypted until the user confirms an import.
  useEffect(() => {
    if (!open || activeTab !== 'passwords' || !window.electronAPI.edgePasswordsDetect) return
    let cancelled = false
    setEdgeDetecting(true)
    window.electronAPI.edgePasswordsDetect()
      .then((source) => { if (!cancelled) setEdgeSource(source) })
      .catch((err) => {
        console.warn('SettingsDialog: looking for Edge passwords failed', String(err))
        if (!cancelled) setEdgeSource(null)
      })
      .finally(() => { if (!cancelled) setEdgeDetecting(false) })
    return () => { cancelled = true }
  }, [open, activeTab])

  // Load saved HTTP-auth sign-ins when the Enterprise tab is shown (they live in
  // their own store and never sync). Passwords are never returned — metadata only.
  useEffect(() => {
    if (!open || activeTab !== 'enterprise') return
    window.electronAPI.savedCredentialsList?.().then(setSavedCredentials).catch((err) => {
      console.warn('SettingsDialog: saved sign-ins load failed', String(err))
    })
  }, [open, activeTab])

  // ── Cloud sync (synced-folder) ──
  const [syncInfo, setSyncInfo] = useState<CloudSyncInfo | null>(null)
  // Fetch current config/status on open, and live-subscribe to status pushes
  // (a background sync, or a change from another window).
  useEffect(() => {
    if (!open) return
    window.electronAPI.cloudSyncGetInfo?.().then((i) => setSyncInfo(i)).catch((err) => {
      console.warn('SettingsDialog: cloud sync info load failed', String(err))
    })
    const cleanup = window.electronAPI.onCloudSyncStatus?.((i) => setSyncInfo(i))
    return cleanup
  }, [open])

  const chooseSyncFolder = useCallback(() => {
    window.electronAPI.cloudSyncSetFolder?.().then(setSyncInfo).catch((err) => {
      console.warn('SettingsDialog: choosing the sync folder failed', String(err))
    })
  }, [])
  const setSyncEnabled = useCallback((enabled: boolean) => {
    window.electronAPI.cloudSyncSetEnabled?.(enabled).then(setSyncInfo).catch((err) => {
      console.warn('SettingsDialog: switching cloud sync failed', { enabled, err: String(err) })
    })
  }, [])
  const toggleSyncCategory = useCallback((cat: SyncCategory, on: boolean) => {
    window.electronAPI.cloudSyncSetCategories?.({ [cat]: on }).then(setSyncInfo).catch((err) => {
      console.warn('SettingsDialog: changing what syncs failed', { cat, on, err: String(err) })
    })
  }, [])
  const runSyncNow = useCallback(() => {
    window.electronAPI.cloudSyncNow?.().then(setSyncInfo).catch((err) => {
      console.warn('SettingsDialog: sync now failed', String(err))
    })
  }, [])
  const restartSyncSetup = useCallback(() => {
    setSyncRestartConfirmOpen(false)
    window.electronAPI.cloudSyncRestartSetup?.().then(setSyncInfo).catch((err) => {
      console.warn('SettingsDialog: restarting cloud sync setup failed', String(err))
    })
  }, [])

  const clearPermissionGrant = useCallback((grant: PermissionGrant) => {
    window.electronAPI
      .permissionsClear?.(grant.partition, grant.origin, grant.kind)
      .then(setPermissionGrants)
      .catch((err) => {
        console.warn('SettingsDialog: removing a site permission failed', { origin: grant.origin, kind: grant.kind, err: String(err) })
      })
  }, [])

  const clearAllPermissionGrants = useCallback(() => {
    window.electronAPI.permissionsClearAll?.().then(setPermissionGrants).catch((err) => {
      console.warn('SettingsDialog: clearing site permissions failed', String(err))
    })
  }, [])

  const removeSavedCredential = useCallback((host: string) => {
    window.electronAPI.savedCredentialDelete?.(host).then(setSavedCredentials).catch((err) => {
      console.warn('SettingsDialog: removing a saved sign-in failed', { host, err: String(err) })
    })
  }, [])

  const clearAllSavedCredentials = useCallback(() => {
    window.electronAPI.savedCredentialsClearAll?.().then(setSavedCredentials).catch((err) => {
      console.warn('SettingsDialog: clearing saved sign-ins failed', String(err))
    })
  }, [])

  const handlePasswordProfileChange = useCallback((partition: string) => {
    setPasswordPartition(partition)
    setPasswordSearch('')
    setPasswordNotice(null)
    setPasswordError(null)
    setPasswordEditor(null)
    setOpenPasswordId(null)
    setRevealedPasswords({})
  }, [])

  /** Fetch a saved password from main. The first call in a session may show
   *  the OS device check (Touch ID); null when it was declined or failed. */
  const fetchSavedPassword = useCallback(async (id: string): Promise<string | null> => {
    if (!passwordPartition) return null
    setPasswordBusyId(id)
    try {
      const value = await window.electronAPI.passwordReveal(passwordPartition, id)
      if (value === null) setPasswordError('Showing saved passwords needs your device confirmation.')
      return value
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : String(err))
      return null
    } finally {
      setPasswordBusyId(null)
    }
  }, [passwordPartition])

  /** Click on the dots / the eye: show the password, or hide it again. */
  const togglePasswordReveal = useCallback(async (id: string) => {
    if (revealedPasswords[id] !== undefined) {
      setRevealedPasswords(({ [id]: _hidden, ...rest }) => rest)
      return
    }
    setPasswordError(null)
    const value = await fetchSavedPassword(id)
    if (value !== null) setRevealedPasswords((current) => ({ ...current, [id]: value }))
  }, [revealedPasswords, fetchSavedPassword])

  const copyPasswordEntryField = useCallback(async (entry: PasswordEntryInfo, field: 'username' | 'password') => {
    setPasswordError(null)
    if (field === 'username') {
      window.electronAPI.clipboardWriteText(entry.username)
    } else if (revealedPasswords[entry.id] !== undefined) {
      window.electronAPI.clipboardWriteText(revealedPasswords[entry.id])
    } else {
      if (!passwordPartition) return
      // Copied in main, so the password doesn't have to be shown first.
      setPasswordBusyId(entry.id)
      try {
        const copied = await window.electronAPI.passwordCopy(passwordPartition, entry.id)
        if (!copied) {
          setPasswordError('Copying saved passwords needs your device confirmation.')
          return
        }
      } catch (err) {
        setPasswordError(err instanceof Error ? err.message : String(err))
        return
      } finally {
        setPasswordBusyId(null)
      }
    }
    setCopiedPasswordField({ id: entry.id, field })
  }, [passwordPartition, revealedPasswords])

  /** Edit opens with the current password filled in (behind the same device
   *  check as showing it); if it can't be fetched the field starts blank and
   *  a blank field keeps the saved password. */
  const startEditPassword = useCallback(async (entry: PasswordEntryInfo) => {
    setPasswordError(null)
    setPasswordNotice(null)
    setEditorPasswordVisible(false)
    setPasswordEditor({ id: entry.id, origin: entry.origin, username: entry.username, password: '' })
    const current = revealedPasswords[entry.id] ?? await fetchSavedPassword(entry.id)
    if (current === null) return
    // Only fill a form still editing this entry and untouched meanwhile.
    setPasswordEditor((editor) =>
      editor && editor.id === entry.id && editor.password === '' && editor.original === undefined
        ? { ...editor, password: current, original: current }
        : editor)
  }, [revealedPasswords, fetchSavedPassword])

  const handleImportPasswords = useCallback(async () => {
    if (!passwordPartition) return
    setPasswordImporting(true)
    setPasswordNotice(null)
    setPasswordError(null)
    try {
      const imported = await window.electronAPI.passwordsImportCsv(passwordPartition)
      if (!imported) return
      setPasswordEntries(imported.entries)
      const r: PasswordImportResult = imported.result
      const parts = [`${r.imported} imported`, `${r.updated} updated`]
      if (r.skipped) parts.push(`${r.skipped} skipped`)
      if (r.invalid) parts.push(`${r.invalid} invalid`)
      setPasswordNotice(`${parts.join(' · ')}. Delete the plaintext CSV when you no longer need it.`)
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : String(err))
    } finally {
      setPasswordImporting(false)
    }
  }, [passwordPartition])

  const handleExportPasswords = useCallback(async () => {
    if (!passwordPartition) return
    setPasswordExporting(true)
    setPasswordNotice(null)
    setPasswordError(null)
    try {
      const exported = await window.electronAPI.passwordsExportCsv(passwordPartition)
      if (!exported) return
      const failed = exported.failed ? ` ${exported.failed} could not be decrypted and were left out.` : ''
      setPasswordNotice(`${exported.exported} exported to ${exported.filePath}.${failed} The file is not encrypted: anyone who can open it can read your passwords. Delete it when you no longer need it.`)
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : String(err))
    } finally {
      setPasswordExporting(false)
    }
  }, [passwordPartition])

  const handleImportEdgePasswords = useCallback(async () => {
    setEdgeImportConfirmOpen(false)
    if (!passwordPartition) return
    setEdgeImporting(true)
    setPasswordNotice(null)
    setPasswordError(null)
    try {
      const imported = await window.electronAPI.passwordsImportEdge(passwordPartition)
      setPasswordEntries(imported.entries)
      const r: EdgePasswordImportResult = imported.result
      const parts = [`${r.imported} imported`, `${r.updated} updated`]
      if (r.skipped) parts.push(`${r.skipped} skipped`)
      if (r.invalid) parts.push(`${r.invalid} invalid`)
      if (r.appBound) parts.push(`${r.appBound} require Edge export`)
      if (r.unsupported) parts.push(`${r.unsupported} unsupported`)
      setPasswordNotice(
        `${parts.join(' · ')}. Microsoft Edge was left unchanged.${r.appBound ? ' Use Import from Edge for the protected passwords.' : ''}`,
      )
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : String(err))
    } finally {
      setEdgeImporting(false)
    }
  }, [passwordPartition])

  const handleOpenEdgePasswordExport = useCallback(async (profileId: string) => {
    setEdgeExportOpeningProfile(profileId)
    setPasswordNotice(null)
    setPasswordError(null)
    try {
      await window.electronAPI.edgePasswordsOpenExport(profileId)
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : String(err))
    } finally {
      setEdgeExportOpeningProfile(null)
    }
  }, [])

  const handleSavePasswordEntry = useCallback(async () => {
    if (!passwordPartition || !passwordEditor) return
    setPasswordNotice(null)
    setPasswordError(null)
    try {
      const keepPassword = !!passwordEditor.id &&
        (!passwordEditor.password || passwordEditor.password === passwordEditor.original)
      const entries = await window.electronAPI.passwordUpsert({
        id: passwordEditor.id,
        partition: passwordPartition,
        origin: passwordEditor.origin,
        username: passwordEditor.username,
        // Blank (or unchanged) while editing means "keep the encrypted value".
        password: keepPassword ? undefined : passwordEditor.password,
      })
      setPasswordEntries(entries)
      if (passwordEditor.id && !keepPassword) {
        const editedId = passwordEditor.id
        setRevealedPasswords(({ [editedId]: _stale, ...rest }) => rest)
      }
      setPasswordEditor(null)
      setPasswordNotice(passwordEditor.id ? 'Password entry updated.' : 'Password entry added.')
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : String(err))
    }
  }, [passwordPartition, passwordEditor])

  const handleDeletePassword = useCallback(async (id: string) => {
    if (!passwordPartition) return
    setPasswordEntries(await window.electronAPI.passwordDelete(passwordPartition, id))
    setPasswordEditor((editor) => editor?.id === id ? null : editor)
    setOpenPasswordId((current) => current === id ? null : current)
    setRevealedPasswords(({ [id]: _deleted, ...rest }) => rest)
  }, [passwordPartition])

  const handleRemovePasskey = useCallback(async () => {
    const passkey = passkeyToRemove
    setPasskeyToRemove(null)
    if (!passkey) return
    try {
      setPasskeys(await window.electronAPI.passkeyDelete(passkey.partition, passkey.id))
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : String(err))
    }
  }, [passkeyToRemove])

  const handleClearPasswords = useCallback(async () => {
    setPasswordClearConfirmOpen(false)
    if (!passwordPartition) return
    setPasswordEntries(await window.electronAPI.passwordsClear(passwordPartition))
    setPasswordEditor(null)
    setOpenPasswordId(null)
    setRevealedPasswords({})
    setPasswordNotice('All saved passwords were removed from this profile.')
  }, [passwordPartition])

  const vimKeymapErrors = useMemo(() => parseVimKeymap(vimKeymapText).errors, [vimKeymapText])

  // ── The keymap in an outside editor (main/external-editor.ts) ──
  const [externalEditor, setExternalEditor] = useState<ExternalEditor | null>(null)
  const [choosingEditor, setChoosingEditor] = useState(false)
  /** The keymap is open outside: its saves land in the field. */
  const [keymapExternal, setKeymapExternal] = useState(false)
  const [externalEditorError, setExternalEditorError] = useState<string | null>(null)
  /** The button was pressed before an editor was chosen: choosing one opens it. */
  const openAfterChoiceRef = useRef(false)
  const keymapTextRef = useRef(vimKeymapText)
  keymapTextRef.current = vimKeymapText

  useEffect(() => {
    if (!open) return
    window.electronAPI.externalEditorGet?.().then(setExternalEditor).catch(() => {})
    const off = window.electronAPI.onExternalEditorChanged?.((key, text) => {
      if (key === KEYMAP_EDITOR_KEY) setVimKeymapText(text)
    })
    return () => {
      off?.()
      window.electronAPI.externalEditorClose?.(KEYMAP_EDITOR_KEY)
      setKeymapExternal(false)
      setChoosingEditor(false)
      setExternalEditorError(null)
    }
  }, [open])

  const openKeymapExternally = useCallback(async (): Promise<void> => {
    setExternalEditorError(null)
    const result = await window.electronAPI.externalEditorOpen(KEYMAP_EDITOR_KEY, keymapTextRef.current)
    if (result.needsEditor) {
      openAfterChoiceRef.current = true
      setChoosingEditor(true)
      return
    }
    if (result.error) setExternalEditorError(result.error)
    else setKeymapExternal(true)
  }, [])

  const chooseExternalEditor = useCallback(async (choice: 'system' | 'pick' | 'cancel'): Promise<void> => {
    if (choice === 'cancel') {
      openAfterChoiceRef.current = false
      setChoosingEditor(false)
      return
    }
    const editor = await window.electronAPI.externalEditorSet(choice)
    if (!editor) return
    setExternalEditor(editor)
    setChoosingEditor(false)
    if (openAfterChoiceRef.current) {
      openAfterChoiceRef.current = false
      await openKeymapExternally()
    }
  }, [openKeymapExternally])

  const extensionShortcuts = useMemo((): ExtensionShortcut[] => extensions.flatMap((ext) =>
    (extCommands[ext.id] ?? []).map((c) => ({ extension: ext.name, description: c.description || c.name, shortcut: c.shortcut }))),
  [extensions, extCommands])

  /** ↑ / ↓ step between saved passwords, from wherever focus sits in an entry. */
  const handlePasswordListKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    // Settings renders into its own window; its document holds the focus.
    const focused = event.currentTarget.ownerDocument.activeElement
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[data-password-item]'))
    // Not instanceof Node: the popup's nodes are of its realm, not this one's.
    const at = items.findIndex((item) => !!focused && item.contains(focused))
    if (at === -1) return
    const next = items[at + (event.key === 'ArrowDown' ? 1 : -1)]
    const row = next?.querySelector<HTMLElement>('[data-password-row]')
    if (!row) return
    event.preventDefault()
    row.focus()
  }, [])

  const filteredPasswordEntries = passwordEntries.filter((entry) => {
    const query = passwordSearch.trim().toLowerCase()
    if (!query) return true
    return entry.origin.toLowerCase().includes(query)
      || entry.username.toLowerCase().includes(query)
      || entry.name.toLowerCase().includes(query)
  })

  const handleAddSite = useCallback(() => {
    const partition = addSitePartition || profiles[0]?.partition
    if (!partition) {
      setAddSiteError('No profile available to attach the rule to.')
      return
    }
    let raw = addSiteOrigin.trim()
    if (!raw) {
      setAddSiteError('Enter a site, e.g. https://meet.google.com')
      return
    }
    if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`
    let origin: string
    try {
      origin = new URL(raw).origin
    } catch {
      setAddSiteError("That doesn't look like a valid site URL.")
      return
    }
    setAddSiteError(null)
    window.electronAPI
      .permissionsSet?.(partition, origin, addSiteKind, addSiteDecision)
      .then(setPermissionGrants)
      .catch((err) => {
        console.warn('SettingsDialog: adding a site permission failed', { origin, kind: addSiteKind, err: String(err) })
      })
    setAddSiteOrigin('')
  }, [addSitePartition, profiles, addSiteOrigin, addSiteKind, addSiteDecision])

  const profileNameForPartition = useCallback(
    (partition: string): string =>
      profiles.find((p) => p.partition === partition)?.name ?? partition,
    [profiles],
  )

  /** What Save keeps. */
  const buildDraft = (): Settings => {
    const normalizedProxy: ProxySettings = {
      ...proxy,
      proxyRules: proxy.proxyRules.trim(),
      proxyBypassRules: withoutLoopbackOverride(proxy.proxyBypassRules),
    }

    return {
      theme,
      lightVariant,
      darkVariant,
      density,
      newTabFocus,
      pageFocus,
      urlEditorClickMode,
      urlEditorNewTabMode,
      urlEditorEditMode,
      // Vim is the only mode; kept for older builds reading synced settings.
      vimMode: true,
      hideSidebarInInsert,
      vimIndicator,
      vimEdge,
      vimEdgeEverywhere,
      vimEdgeSpeed,
      vimEdgeRest,
      motion,
      // Left at the default it stays null, so later default bindings reach it.
      vimKeymap: vimKeymapText === DEFAULT_VIM_KEYMAP ? null : vimKeymapText,
      defaultPageUrl: defaultUrl,
      searchEngine,
      searchSuggestions,
      searchFields,
      bangsEnabled,
      keepSessionCookies,
      proxy: normalizedProxy,
      dohMode,
      authServerAllowlist: authServerAllowlist.trim(),
      passwordManager: {
        enabled: passwordManagerEnabled,
        offerToSave: passwordOfferToSave,
        autofill: passwordAutofill,
        bitwardenPasskeyPick: passkeyPick,
        bitwardenPasskeySites: passkeySites,
      },
      keybindings: normalizeKnownKeybindings(keybindings),
      permissionDefaults,
    }
  }

  const handleSave = () => {
    onSave(buildDraft())
    onClose()
  }

  const handleCancel = () => {
    onAppearancePreview?.(originalAppearanceRef.current)
    onClose()
  }

  const previewAppearance = (next: Partial<AppearancePreview>): void => {
    onAppearancePreview?.({ theme, lightVariant, darkVariant, density, vimIndicator, vimEdge, vimEdgeEverywhere, vimEdgeSpeed, vimEdgeRest, motion, ...next })
  }

  const handleWipeAllData = () => {
    setWipeConfirmOpen(false)
    // Fire-and-forget — the main process will relaunch the app immediately.
    window.electronAPI.wipeAllData()
  }

  // ── Vim mode's keys ──
  // Settings has a COMMAND / INSERT of its own, on the window's keymap as
  // saved (an edit to it takes effect on Save); lib/vim-keymap.ts has the
  // keys. The section list and the section (its cursor, its labels only on
  // what's on screen) are the package's useVimSettingsKeys; Settings adds
  // save, discard, close, the filter and the close warning. Before the
  // window's Vim starts (vimKeymap null, a beat at launch) it's a form like
  // any other, Tab going round it, a ring on what has the keyboard.
  const settingsVimKeymap = useMemo(() => (vimKeymap ? settingsKeymap(vimKeymap) : null), [vimKeymap])
  const navVimKeymap = useMemo(() => (vimKeymap ? settingsNavKeymap(vimKeymap) : null), [vimKeymap])
  const vimNav = settingsVimKeymap !== null
  const filterRef = useRef<HTMLInputElement>(null)
  const filterBoxRef = useRef<HTMLDivElement>(null)
  const filterListRef = useRef<HTMLDivElement>(null)
  const recordingCommandRef = useRef(recordingCommand)
  recordingCommandRef.current = recordingCommand
  const filterShown = filterActive && filterQuery.trim() !== ''
  const settingsSections = useMemo(() => SETTINGS_SECTIONS.map((section) => ({ id: section.id, name: section.label })), [])
  // The handlers are declared further down; the hook calls them only on a key.
  const vim = useVimSettingsKeys({
    enabled: vimNav,
    win: hostWindow,
    open,
    root: formRoot,
    scrollRoot: contentEl,
    sections: settingsSections,
    current: activeTab,
    onSection: (id) => setActiveTab(id as Tab),
    keymap: settingsVimKeymap ?? undefined,
    listKeymap: navVimKeymap ?? undefined,
    box: filterRef,
    // The filter's results are the form's overlay: the section's keys work them, even from the list.
    sectionKeys: filterShown,
    // An extension shortcut being recorded takes the next keys, whatever they are.
    passThrough: () => recordingCommandRef.current !== null,
    onCommand: (command) => runSettingsCommand(command),
    escapeFirst: (zone) => escapeSettings(zone),
    onEscape: () => requestClose(),
    ...SEQUENCE_OPTIONS,
  })
  const form = vim.form
  const inNav = vim.keysZone === 'list'
  useEffect(() => {
    if (tabRequest) vim.setZone('section')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabRequest?.v])

  // Changes Save would keep: what it would save now against what it would
  // have saved as the settings came in.
  const draftJson = JSON.stringify(buildDraft())
  const baselineRef = useRef<string | null>(null)
  useEffect(() => {
    if (baselineTick > 0) baselineRef.current = draftJson
    // Only as the settings come in, when the draft is all theirs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baselineTick])
  const unsaved = baselineRef.current !== null && baselineRef.current !== draftJson
  // Closing with those asks first (requestClose); any change after the
  // warning, made with the keys, the mouse or by typing, takes it down, so
  // the next close asks again rather than throwing the new change away.
  const [closeWarning, setCloseWarning] = useCloseWarning(draftJson)

  useEffect(() => {
    if (open) return
    baselineRef.current = null
    setCloseWarning(false)
    vim.setHelpOpen(false)
    setFilterQuery('')
    setFilterActive(false)
  }, [open])

  // Finding a setting (/): a static index, as only the section shown is
  // rendered (lib/settings-index.ts).
  const indexEntries = useMemo(
    () => settingsIndex({ otherBrowser: otherBrowserSupported }),
    [otherBrowserSupported],
  )
  const filterResults = useMemo(() => filterSettingsIndex(filterQuery, indexEntries).slice(0, 12), [filterQuery, indexEntries])
  useEffect(() => { setFilterSelected(0) }, [filterQuery])
  useEffect(() => {
    filterListRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [filterSelected, filterShown])

  const closeFilter = useCallback(() => {
    setFilterQuery('')
    setFilterActive(false)
    filterRef.current?.blur()
  }, [])

  const openFilter = (): void => {
    setFilterActive(true)
    const input = filterRef.current
    if (!input) return
    input.focus()
    input.select()
  }

  const pickFilterResult = (entry: SettingsIndexEntry): void => {
    // The form on before the cursor is asked for: off, the controller would
    // give the control the keyboard instead.
    flushSync(() => vim.setZone('section'))
    // Asked for first, so the section's first look puts the cursor there.
    form.requestCursor(entry.item, entry.fallback)
    setActiveTab(entry.section)
    closeFilter()
  }

  const stepFilterSelection = (delta: number): void => {
    setFilterSelected((at) => Math.max(0, stepIndex(at, filterResults.length, delta, false)))
  }

  const onFilterKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      stepFilterSelection(e.key === 'ArrowDown' ? 1 : -1)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const entry = filterResults[filterSelected]
      if (entry) pickFilterResult(entry)
    } else if (e.key === 'Escape' && filterQuery) {
      // Out of Vim mode (in it, Esc never gets here: Vim's keys take it,
      // useVimSettingsKeys):
      // the first Esc clears the filter rather than closing Settings.
      e.preventDefault()
      e.stopPropagation()
      setFilterQuery('')
    }
  }

  // In COMMAND, the results take j / k and Enter while they're up.
  const filterStateRef = useRef({ results: filterResults, selected: filterSelected, pick: pickFilterResult })
  filterStateRef.current = { results: filterResults, selected: filterSelected, pick: pickFilterResult }
  useEffect(() => {
    if (!vimNav || !filterShown) return
    return form.openOverlay({
      command: (command) => {
        const { results, selected, pick } = filterStateRef.current
        const step = (delta: number): void => setFilterSelected((at) => Math.max(0, stepIndex(at, results.length, delta, false)))
        switch (command) {
          case 'cursor-down':
          case 'scroll-down':
            step(1); break
          case 'cursor-up':
          case 'scroll-up':
            step(-1); break
          case 'cursor-first': setFilterSelected(0); break
          case 'cursor-last': setFilterSelected(Math.max(0, results.length - 1)); break
          case 'activate':
          case 'toggle': {
            const entry = results[selected]
            if (entry) pick(entry)
            break
          }
          case 'insert-mode': filterRef.current?.focus(); break
        }
        return true
      },
      escape: closeFilter,
    })
  }, [vimNav, filterShown, form, closeFilter])

  // A press anywhere else puts the results away.
  useEffect(() => {
    if (!filterShown || !hostWindow) return
    const doc = hostWindow.document
    const onPress = (e: MouseEvent): void => {
      if (!filterBoxRef.current?.contains(e.target as Node | null)) setFilterActive(false)
    }
    doc.addEventListener('mousedown', onPress, true)
    return () => doc.removeEventListener('mousedown', onPress, true)
  }, [filterShown, hostWindow])

  // A confirmation is a window of its own: once it's gone, Settings takes
  // the keyboard back, rather than whichever window the OS picks next.
  const confirmOpen = syncRestartConfirmOpen || edgeImportConfirmOpen || passwordClearConfirmOpen || passkeyToRemove !== null || wipeConfirmOpen
  const confirmWasOpenRef = useRef(confirmOpen)
  useEffect(() => {
    const wasOpen = confirmWasOpenRef.current
    confirmWasOpenRef.current = confirmOpen
    if (!wasOpen || confirmOpen || !open || !hostWindow) return
    const t = setTimeout(() => { if (!hostWindow.closed) hostWindow.focus() }, 50)
    return () => clearTimeout(t)
  }, [confirmOpen, open, hostWindow])

  /** Closing, as Esc or , does: once there are changes Save would keep, it
   *  asks first (the hint bar), and closing again straight after throws
   *  them away. A change in between asks again (useCloseWarning). */
  const requestClose = (): void => {
    if (unsaved && !closeWarning) {
      setCloseWarning(true)
      return
    }
    handleCancel()
  }

  /** A link in About: its page in a new tab of the active workspace, then
   *  Settings closes as Cancel does, so the page is what's in front. With
   *  changes Save would keep, Settings stays — the tab opens in the
   *  background rather than the changes going. A button, never an <a>: the popup has
   *  no window-open handler of its own, so a link would open a bare window
   *  or navigate Settings away. */
  const openLink = (url: string): void => {
    const s = useAppStore.getState()
    if (!s.activeWorkspaceId) return
    // With changes to keep, the tab opens behind: activating it would bring
    // the main window up over Settings, its draft out of sight.
    s.addTabNearActive(s.activeWorkspaceId, url, !unsaved)
    if (!unsaved) handleCancel()
  }

  /** Settings' own commands; false leaves the command to the hook. Any key but
   *  close takes a close warning down. */
  const runSettingsCommand = (command: string): boolean => {
    if (command !== 'close') setCloseWarning(false)
    switch (command) {
      case 'save': handleSave(); return true
      case 'discard': handleCancel(); return true
      case 'close': requestClose(); return true
      case 'filter': openFilter(); return true
      case 'section-next':
      case 'section-prev':
        if (filterShown) closeFilter()
        return false
    }
    return false
  }

  /** Esc's own steps, after an open list and the keys' table. */
  const escapeSettings = (zone: VimSettingsZone): boolean => {
    // The filter's results up: Esc takes them down first. A filter with
    // nothing showing (empty, or left behind by a click elsewhere) is
    // tidied away on the way out, as the hint bar's Close says.
    if (filterShown) {
      closeFilter()
      return true
    }
    if (filterActive || filterQuery) closeFilter()
    // A close warning up in a section: Esc is its "close without saving".
    if (zone === 'section' && closeWarning) {
      requestClose()
      return true
    }
    return false
  }

  // A field taking the keyboard takes a close warning down: Esc in it
  // closes (escapeSettings), and with unsaved changes that asks again
  // rather than throwing them away on the earlier warning's word.
  useEffect(() => {
    if (vim.mode === 'insert') setCloseWarning(false)
  }, [vim.mode, setCloseWarning])

  const canRestartSyncSetup = !!syncInfo
    && syncInfo.state !== 'syncing'
    && (syncInfo.enabled || !!syncInfo.folderPath || !!syncInfo.lastSync)

  if (!open) return null

  return (
    <DetachedWindow
      open={open}
      title="Settings - Vimperium"
      width={920}
      height={720}
      // In Vim mode Esc steps back out (escapeSettings) instead.
      closeOnEscape={!vimNav}
      onClose={handleCancel}
      onWindowChange={setHostWindow}
    >
      <VimFormContext.Provider value={vimNav ? form : null}>
      <div data-vim-form className="h-full bg-card text-card-foreground flex flex-col overflow-hidden">
        {/* Header: the title, the filter that finds a setting, close */}
        <div
          data-detached-drag-handle
          className="flex items-center gap-4 px-6 py-3 border-b border-border"
        >
          <h2 className="text-base font-semibold text-foreground shrink-0">Settings</h2>
          <div ref={filterBoxRef} data-detached-no-drag className="relative ml-auto w-80">
            <InputField
              mode={vim.mode} pending={vim.pending}
              leading={<Search size={14} className="shrink-0 text-muted-foreground" />}
              ref={filterRef}
              type="text"
              value={filterQuery}
              onChange={(e) => { setFilterQuery(e.target.value); setFilterActive(true) }}
              onFocus={() => setFilterActive(true)}
              // In Vim mode the results stay for COMMAND's keys.
              onBlur={() => { if (!vimNav) setFilterActive(false) }}
              onKeyDown={onFilterKeyDown}
              spellCheck={false}
              aria-label="Find a setting"
              placeholder={vim.mode === 'command' && vimKeyCaps(settingsVimKeymap, 'filter')[0]
                ? `Find a setting… (${vimKeyCaps(settingsVimKeymap, 'filter')[0]} to type)`
                : 'Find a setting…'}
            />
            {filterShown && (
              <div
                ref={filterListRef}
                role="listbox"
                aria-label="Settings found"
                // The filter keeps the keyboard while a result is pressed.
                onMouseDown={(e) => e.preventDefault()}
                className="absolute right-0 top-full z-50 mt-1.5 max-h-[360px] w-[440px] overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
              >
                {filterResults.length === 0 ? (
                  <div className="px-2.5 py-2 text-xs text-muted-foreground">No settings match</div>
                ) : filterResults.map((entry, i) => (
                  <ListRow
                    key={entry.item}
                    selected={i === filterSelected}
                    onMouseEnter={() => setFilterSelected(i)}
                    onClick={() => pickFilterResult(entry)}
                  >
                    <span className="text-muted-foreground">{settingsSectionLabel(entry.section)} › </span>
                    {entry.title}
                  </ListRow>
                ))}
              </div>
            )}
          </div>
          <IconButton
            data-detached-no-drag
            onClick={handleCancel}
            label="Close Settings"
          >
            <X size={16} />
          </IconButton>
        </div>

        {/* Body: sidebar + content */}
        <div ref={setFormRoot} className="flex-1 min-h-0 flex">
          {/* Sidebar — top group for the main panes, About pinned to the
              bottom under a separator (Edge / runwa-style). Labels reach
              each, j / k don't: J / K go through them. */}
          <aside className="w-52 bg-card border-r border-border p-3 flex flex-col shrink-0">
            {[SETTINGS_SECTIONS.filter((section) => section.id !== 'about'), SETTINGS_SECTIONS.filter((section) => section.id === 'about')].map((group, g) => (
              <Nav key={g} className={cn(g === 1 && 'mt-auto pt-3 border-t border-border')}>
                {group.map(({ id, label }) => {
                  const Icon = SECTION_ICONS[id]
                  return (
                    <NavItem
                      key={id}
                      current={activeTab === id}
                      icon={<Icon size={14} />}
                      onClick={() => setActiveTab(id)}
                    >
                      {label}
                      {inNav && (
                        <VimSectionLetter
                          mode={vim.mode}
                          label={vim.sectionLabels[SETTINGS_SECTIONS.findIndex((section) => section.id === id)]}
                          pending={vim.pending}
                        />
                      )}
                    </NavItem>
                  )
                })}
              </Nav>
            ))}
          </aside>

          {/* Content */}
          {/* relative: VimFormLabels draws the labels inside it. */}
          <div ref={setContentEl} className="relative flex-1 min-h-0 overflow-y-auto px-6 py-5">
          {/* Every page starts with it; the number is the page's place in the navigation. */}
          <PageHeader
            number={String(SETTINGS_SECTIONS.findIndex((s) => s.id === activeTab) + 1).padStart(2, '0')}
            title={settingsSectionLabel(activeTab)}
            description={PAGE_DESCRIPTIONS[activeTab]}
          />
          {activeTab === 'appearance' && (
            <div className="space-y-8">
              {/* Theme */}
              <div>
                <SectionTitle title="Theme" description="Choose the overall family, then pick a brightness variant for each family." />
                <Segmented
                  label="Theme"
                  data-vim-item="appearance:theme"
                  value={theme}
                  onChange={(value) => { setTheme(value); previewAppearance({ theme: value }) }}
                  options={[
                    { value: 'system', label: 'System', icon: <Monitor size={14} /> },
                    { value: 'light', label: 'Light', icon: <Sun size={14} /> },
                    { value: 'dark', label: 'Dark', icon: <Moon size={14} /> },
                  ]}
                />

                {/* Variant pickers — show only the family the current theme
                    can actually render. On 'system' we show both so the
                    user can tune each OS state independently. */}
                {(theme === 'light' || theme === 'system') && (
                  <div className="mt-3">
                    <SectionTitle level={2} title="Light background" />
                    <Segmented
                      label="Light background"
                      data-vim-item="appearance:light-variant"
                      wrap
                      value={lightVariant}
                      onChange={(id) => { setLightVariant(id); previewAppearance({ lightVariant: id }) }}
                      options={LIGHT_VARIANTS.map((v) => ({ value: v.id, label: v.label }))}
                    />
                  </div>
                )}

                {(theme === 'dark' || theme === 'system') && (
                  <div className="mt-3">
                    <SectionTitle level={2} title="Dark variant" />
                    <Segmented
                      label="Dark variant"
                      data-vim-item="appearance:dark-variant"
                      wrap
                      value={darkVariant}
                      onChange={(id) => { setDarkVariant(id); previewAppearance({ darkVariant: id }) }}
                      options={DARK_VARIANTS.map((v) => ({ value: v.id, label: v.label }))}
                    />
                  </div>
                )}
              </div>

              {/* Whether the edge's light and the mark's glitch move. */}
              <div>
                <SectionTitle title="Motion" description={<>
                  Whether the light round the edge and the logo's glitch move. Follow system keeps
                  them still while the OS asks for less motion — Reduce motion on macOS, "Animation
                  effects" turned off on Windows.
                </>} />
                <Segmented
                  label="Motion"
                  data-vim-item="appearance:motion"
                  value={effectiveMotion(motion)}
                  onChange={(id) => { setMotion(id); previewAppearance({ motion: id }) }}
                  options={MOTIONS.map((m) => ({ value: m.id, label: m.label, title: m.hint }))}
                />
              </div>
            </div>
          )}

          {activeTab === 'darkPages' && (
            <DarkPagesSettings hintSettings={{ vimKeymap: vimKeymapText, keybindings }} />
          )}

          {activeTab === 'passwords' && (
            <div className="space-y-7">
              <div>
                <SectionTitle title="Password manager" description="Vimperium's own passwords: filling sign-ins and offering to save them." />
                <div className="space-y-4">
                  <div>
                    <label className={`flex items-center justify-between gap-4 ${pmOverridden ? '' : 'cursor-pointer'}`}>
                      <span>
                        <span className={`block text-sm ${pmOverridden ? 'text-muted-foreground' : 'text-foreground'}`}>Use Vimperium password manager</span>
                        <span className="block text-[11px] text-muted-foreground mt-0.5">Enable filling and save prompts in website forms.</span>
                      </span>
                      <Switch
                        label="Use Vimperium password manager"
                        data-vim-item="pw:enabled"
                        checked={pmOn}
                        disabled={pmOverridden}
                        onChange={setPasswordManagerEnabled}
                      />
                    </label>
                    {pmOverridden && saveControllerNote(
                      <Button size="sm" variant="secondary" data-vim-item="pw:offer-manage" onClick={() => saveController && showExtension(saveController.extensionId)}>
                        Manage
                      </Button>
                    )}
                  </div>
                  <div>
                    <label className={`flex items-center justify-between gap-4 ${pmOn && !saveController ? 'cursor-pointer' : ''}`}>
                      <span>
                        <span className={`block text-sm ${pmOn && !saveController ? 'text-foreground' : 'text-muted-foreground'}`}>Offer to save passwords</span>
                        <span className="block text-[11px] text-muted-foreground mt-0.5">Ask after a website sign-in or password change.</span>
                      </span>
                      <Switch
                        label="Offer to save passwords"
                        data-vim-item="pw:offer"
                        checked={saveController ? saveController.value === true : passwordOfferToSave}
                        disabled={!pmOn || !!saveController}
                        onChange={setPasswordOfferToSave}
                      />
                    </label>
                    {saveControllerNote()}
                  </div>
                </div>
              </div>

              <div>
                <SectionTitle title="Autofill" description="What fills a sign-in form, and how." />
                <div className="space-y-4">
                  <div>
                  <div className="flex items-center justify-between gap-4">
                    <span>
                      <span className={`block text-sm ${pmOn ? 'text-foreground' : 'text-muted-foreground'}`}>Fill saved passwords</span>
                      <span className="block text-[11px] text-muted-foreground mt-0.5">Vimperium's own passwords, exact website matches only.</span>
                    </span>
                    <VimSelect
                      label="Fill saved passwords"
                      vimItem="pw:autofill"
                      value={passwordAutofill}
                      disabled={!pmOn}
                      onChange={setPasswordAutofill}
                      options={[
                        { value: 'automatic', label: 'Fill automatically' },
                        { value: 'on-focus', label: 'Choose on field focus' },
                        { value: 'off', label: 'Never fill' },
                      ]}
                      className="shrink-0"
                    />
                  </div>
                  {pmOverridden && saveControllerNote()}
                  </div>
                  {bitwarden && (
                    <div>
                      <div className="flex items-center justify-between gap-4">
                        <span>
                          <span className="block text-sm text-foreground">Pick the only passkey</span>
                          <span className="block text-[11px] text-muted-foreground mt-0.5">
                            After you start a passkey sign-in, Vimperium picks Bitwarden's only passkey for the site instead of asking.
                          </span>
                        </span>
                        <Segmented
                          label="Pick the only passkey"
                          data-vim-item="pw:passkey-pick"
                          value={passkeyPick}
                          onChange={(id) => setPasskeyPick(id as 'off' | 'sites' | 'all')}
                          options={[
                            { value: 'off', label: 'Off', title: 'Always choose in Bitwarden' },
                            { value: 'sites', label: 'Chosen sites', title: 'The sites listed below' },
                            { value: 'all', label: 'All sites', title: 'Every site with a single passkey' },
                          ]}
                        />
                      </div>
                      {passkeyPick === 'sites' && (
                        <div className="mt-3 space-y-2">
                          {passkeySites.length === 0 ? (
                            <p className="text-[11px] text-muted-foreground">
                              No sites yet. Add one here, or tick "Remember for this site" in Bitwarden's passkey window.
                            </p>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {passkeySites.map((host) => (
                                <span key={host} className="inline-flex items-center gap-1 rounded bg-secondary pl-2 pr-1 py-0.5 text-xs text-foreground">
                                  {host}
                                  <IconButton
                                    label={`Remove ${host}`}
                                    size={20}
                                    bare
                                    danger
                                    onClick={() => setPasskeySites(passkeySites.filter((h) => h !== host))}
                                  >
                                    <X size={12} />
                                  </IconButton>
                                </span>
                              ))}
                            </div>
                          )}
                          <div className="flex items-center gap-2">
                            <TextField
                              data-vim-item="pw:passkey-site"
                              size="sm"
                              type="text"
                              value={passkeySiteInput}
                              onChange={(event) => setPasskeySiteInput(event.target.value)}
                              onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addPasskeySite() } }}
                              placeholder="example.com"
                              spellCheck={false}
                              boxClassName="max-w-64"
                            />
                            <Button size="sm" variant="secondary" disabled={!siteHostOf(passkeySiteInput)} onClick={addPasskeySite}>
                              Add site
                            </Button>
                          </div>
                        </div>
                      )}
                      <OverrideNote
                        by="Vimperium"
                        label={<><span aria-hidden="true">💪</span>Vimperium superpowers</>}
                        className="vimp-superpowers mt-3"
                        icon={bitwarden.iconUrl ? <img src={bitwarden.iconUrl} alt="" /> : <Puzzle />}
                        title="Vimperium adds this to Bitwarden's passkey sign-in."
                      >
                        {bitwarden.name}
                      </OverrideNote>
                    </div>
                  )}
                </div>
              </div>

              <div>
                <SectionTitle title="Saved passwords" description="Each browser profile has its own password vault. Open an entry to see or copy its password." />
                <div className="flex items-center justify-between gap-4 mb-3">
                  <span className="text-sm text-foreground">Profile</span>
                  <VimSelect
                    label="Profile"
                    vimItem="pw:profile"
                    value={passwordPartition}
                    onChange={handlePasswordProfileChange}
                    options={profiles.map((profile) => ({ value: profile.partition, label: profile.name }))}
                    className="max-w-52"
                  />
                </div>

                <div className="flex items-center gap-3 border-y border-border py-3 mb-3">
                  <div className="h-9 w-9 rounded-md bg-secondary flex items-center justify-center text-muted-foreground shrink-0">
                    {edgeDetecting ? <Loader2 size={15} className="animate-spin" /> : <Compass size={15} />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-foreground">Microsoft Edge</p>
                    {edgeDetecting ? (
                      <p className="text-[11px] text-muted-foreground mt-0.5">Looking for saved passwords…</p>
                    ) : edgeSource?.installed && edgeSource.passwordCount > 0 ? (
                      <p className="text-[11px] text-muted-foreground mt-0.5 truncate" title={edgeSource.profiles.filter((profile) => profile.passwordCount > 0).map((profile) => profile.name).join(', ')}>
                        {edgeSource.passwordCount} saved {edgeSource.passwordCount === 1 ? 'password' : 'passwords'} in {edgeSource.profiles.filter((profile) => profile.passwordCount > 0).length} {edgeSource.profiles.filter((profile) => profile.passwordCount > 0).length === 1 ? 'profile' : 'profiles'}
                      </p>
                    ) : edgeSource?.installed ? (
                      <p className="text-[11px] text-muted-foreground mt-0.5">Edge was found, but it has no saved passwords to import.</p>
                    ) : (
                      <p className="text-[11px] text-muted-foreground mt-0.5">Microsoft Edge password data was not found on this computer.</p>
                    )}
                    {!edgeDetecting && edgeAppBoundPasswordCount > 0 && (
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        {edgeAppBoundPasswordCount === edgeSource?.passwordCount ? 'All' : edgeAppBoundPasswordCount} protected by Edge; Using temporary CSV-file is required.
                      </p>
                    )}
                  </div>
                  {edgeSource?.supported && edgeSource.passwordCount > 0 && (
                    <div className="flex items-center gap-2 shrink-0">
                      {edgeDirectPasswordCount > 0 && (
                        <Button variant="primary"
                          data-vim-item="pw:edge-import"
                          onClick={() => setEdgeImportConfirmOpen(true)}
                          disabled={!passwordPartition || edgeImporting}
                        >
                          {edgeImporting ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                          {edgeImporting ? 'Importing…' : 'Import from Edge'}
                        </Button>
                      )}
                      {edgeAppBoundPasswordCount > 0 && (
                        <Button variant={edgeDirectPasswordCount > 0 ? 'secondary' : 'primary'}
                          data-vim-item="pw:edge-export-help"
                          onClick={() => setEdgeExportHelpOpen((current) => !current)}
                          disabled={!passwordPartition}
                        >
                          <ExternalLink size={13} />
                          Import from Edge…
                        </Button>
                      )}
                    </div>
                  )}
                </div>

                {edgeExportHelpOpen && edgeAppBoundPasswordCount > 0 && edgeSource && (
                  <div className="mb-3 rounded-md border border-input bg-secondary/40 p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <SectionTitle level={2} flush title="Move Edge-protected passwords" />
                        <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                          Edge's app-bound encryption only lets Edge unlock these passwords. Export each profile below, then import each CSV into {profileNameForPartition(passwordPartition)}. Exported CSV files contain plaintext passwords.
                        </p>
                      </div>
                      <IconButton size={24}
                        data-vim-item="pw:edge-help-close"
                        onClick={() => setEdgeExportHelpOpen(false)}
                        className="shrink-0"
                        label="Close Edge export help"
                      >
                        <X size={13} />
                      </IconButton>
                    </div>
                    <div className="mt-3 space-y-2">
                      {edgeSource.profiles.filter((profile) => profile.appBoundPasswordCount > 0).map((profile) => (
                        <div key={profile.id} className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="truncate text-xs text-foreground">{profile.name}</p>
                            <p className="text-[10px] text-muted-foreground">
                              {profile.appBoundPasswordCount} protected {profile.appBoundPasswordCount === 1 ? 'password' : 'passwords'}
                            </p>
                          </div>
                          <Button variant="secondary"
                            data-vim-item={`pw:edge-open:${profile.id}`}
                            onClick={() => handleOpenEdgePasswordExport(profile.id)}
                            disabled={edgeExportOpeningProfile !== null}
                            className="shrink-0"
                          >
                            {edgeExportOpeningProfile === profile.id
                              ? <Loader2 size={12} className="animate-spin" />
                              : <ExternalLink size={12} />}
                            Open in Edge
                          </Button>
                        </div>
                      ))}
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-3 border-t border-border pt-3">
                      <p className="text-[10px] leading-relaxed text-muted-foreground">
                        In Edge choose More → Export passwords, approve Windows authentication, and save the CSV. Delete it after import.
                      </p>
                      <Button variant="primary"
                        data-vim-item="pw:edge-choose-csv"
                        onClick={handleImportPasswords}
                        disabled={!passwordPartition || passwordImporting}
                        className="shrink-0"
                      >
                        {passwordImporting ? <Loader2 size={12} className="animate-spin" /> : <FileUp size={12} />}
                        Choose CSV to import
                      </Button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 mb-3">
                  <Button variant="primary"
                    data-vim-item="pw:add"
                    onClick={() => { setPasswordEditor({ origin: '', username: '', password: '' }); setPasswordError(null); setPasswordNotice(null) }}
                    disabled={!passwordPartition}
                  >
                    <Plus size={13} />
                    Add password
                  </Button>
                  <Button variant="secondary"
                    data-vim-item="pw:import-csv"
                    onClick={handleImportPasswords}
                    disabled={!passwordPartition || passwordImporting}
                  >
                    {passwordImporting ? <Loader2 size={13} className="animate-spin" /> : <FileUp size={13} />}
                    Import CSV…
                  </Button>
                  {passwordEntries.length > 0 && (
                    <Button variant="secondary"
                      data-vim-item="pw:export-csv"
                      onClick={handleExportPasswords}
                      disabled={!passwordPartition || passwordExporting}
                    >
                      {passwordExporting ? <Loader2 size={13} className="animate-spin" /> : <FileDown size={13} />}
                      Export CSV…
                    </Button>
                  )}
                  {passwordEntries.length > 0 && (
                    <Button variant="quiet-danger" size="sm"
                      data-vim-item="pw:remove-all"
                      data-vim-danger
                      onClick={() => setPasswordClearConfirmOpen(true)}
                      className="ml-auto"
                    >
                      Remove all
                    </Button>
                  )}
                </div>

                {passwordNotice && (
                  <p className="mb-3 text-[11px] leading-relaxed text-foreground/80">{passwordNotice}</p>
                )}
                {passwordError && (
                  <p className="mb-3 text-[11px] leading-relaxed text-destructive">{passwordError}</p>
                )}

                {passwordEditor && (
                  <div className="mb-4 border-y border-border py-4">
                    <div className="flex items-center justify-between mb-3">
                      <SectionTitle level={2} flush title={passwordEditor.id ? 'Edit password entry' : 'Add password entry'} />
                      <IconButton size={24}
                        data-vim-item="pw:editor-close"
                        onClick={() => setPasswordEditor(null)}
                        label="Close password editor"
                      >
                        <X size={13} />
                      </IconButton>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="col-span-2">
                        <span className="block text-[11px] font-medium text-muted-foreground mb-1">Website</span>
                        <TextField
                          data-vim-item="pw:editor-origin"
                          type="text"
                          value={passwordEditor.origin}
                          onChange={(event) => setPasswordEditor((current) => current ? { ...current, origin: event.target.value } : current)}
                          placeholder="https://example.com"
                          spellCheck={false}
                        />
                      </label>
                      <label>
                        <span className="block text-[11px] font-medium text-muted-foreground mb-1">Username or email</span>
                        <TextField
                          data-vim-item="pw:editor-username"
                          type="text"
                          value={passwordEditor.username}
                          onChange={(event) => setPasswordEditor((current) => current ? { ...current, username: event.target.value } : current)}
                          autoComplete="off"
                        />
                      </label>
                      <label>
                        <span className="block text-[11px] font-medium text-muted-foreground mb-1">
                          Password {passwordEditor.id && passwordEditor.original === undefined && passwordBusyId !== passwordEditor.id && (
                            <span className="font-normal">(blank keeps current)</span>
                          )}
                        </span>
                        <div>
                          <TextField
                            data-vim-item="pw:editor-password"
                            type={editorPasswordVisible ? 'text' : 'password'}
                            value={passwordEditor.password}
                            onChange={(event) => setPasswordEditor((current) => current ? { ...current, password: event.target.value } : current)}
                            autoComplete="new-password"
                            spellCheck={false}
                            placeholder={passwordEditor.id && passwordBusyId === passwordEditor.id ? 'Loading…' : undefined}
                            trailing={(
                                <IconButton size={24}
                                  pressed={editorPasswordVisible}
                                  data-vim-item="pw:editor-show"
                                  onClick={() => setEditorPasswordVisible((visible) => !visible)}
                                  label={editorPasswordVisible ? 'Hide password' : 'Show password'}
                                >
                                  {editorPasswordVisible ? <EyeOff size={13} /> : <Eye size={13} />}
                                </IconButton>
                            )}
                          />
                        </div>
                      </label>
                    </div>
                    <div className="flex justify-end gap-2 mt-3">
                      <Button variant="ghost"
                        data-vim-item="pw:editor-cancel"
                        onClick={() => setPasswordEditor(null)}
                      >
                        Cancel
                      </Button>
                      <Button variant="primary"
                        data-vim-item="pw:editor-save"
                        onClick={handleSavePasswordEntry}
                      >
                        {passwordEditor.id ? 'Save changes' : 'Add password'}
                      </Button>
                    </div>
                  </div>
                )}

                {passwordEntries.length > 0 && (
                  <div className="mb-2">
                    <TextField
                      leading={<Search size={13} />}
                      data-vim-item="pw:search"
                      type="search"
                      value={passwordSearch}
                      onChange={(event) => setPasswordSearch(event.target.value)}
                      placeholder="Search websites and usernames"
                    />
                  </div>
                )}

                {passwordEntries.length === 0 ? (
                  <div className="py-10 text-center border-y border-border">
                    <KeyRound size={21} className="mx-auto mb-2 text-muted-foreground" />
                    <p className="text-sm text-foreground">No saved passwords in this profile</p>
                    <p className="text-[11px] text-muted-foreground mt-1">Import from Edge or save one the next time you sign in.</p>
                  </div>
                ) : filteredPasswordEntries.length === 0 ? (
                  <p className="py-8 text-center text-xs text-muted-foreground border-y border-border">No passwords match your search.</p>
                ) : (
                  <div className="border-y border-border divide-y divide-border" onKeyDown={handlePasswordListKeyDown}>
                    {filteredPasswordEntries.map((entry) => {
                      const host = originHost(entry.origin)
                      const isOpen = openPasswordId === entry.id
                      const revealed = revealedPasswords[entry.id]
                      const busy = passwordBusyId === entry.id
                      const copied = (field: 'username' | 'password'): boolean =>
                        copiedPasswordField?.id === entry.id && copiedPasswordField.field === field
                      return (
                        <div key={entry.id} data-password-item>
                          <div data-vim-item={`pw-row:${entry.id}`} data-vim-kind="row" className="group flex items-center gap-1 py-2 rounded-md">
                            {/* The row opens the record — Edge's password details. */}
                            <button
                              type="button"
                              data-password-row
                              data-vim-cell="open"
                              onClick={() => setOpenPasswordId(isOpen ? null : entry.id)}
                              aria-expanded={isOpen}
                              className="min-w-0 flex-1 flex items-center gap-3 rounded-md py-1 pl-1 pr-2 text-left outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <div className="h-8 w-8 rounded-md bg-secondary flex items-center justify-center text-muted-foreground shrink-0">
                                <Globe size={14} />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="text-sm text-foreground truncate" title={entry.origin}>
                                  {entry.name || host}
                                </p>
                                <p className="text-[11px] text-muted-foreground truncate">
                                  {entry.username} · {host}
                                </p>
                              </div>
                              <ChevronDown size={14} className={`shrink-0 text-muted-foreground transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                            </button>
                            <IconButton
                              data-vim-cell="copy"
                              onClick={() => copyPasswordEntryField(entry, 'username')}
                              label={`Copy username ${entry.username}`}
                              title="Copy username"
                            >
                              {copied('username') ? <Check size={12} className="text-success" /> : <UserRound size={12} />}
                            </IconButton>
                            <IconButton
                              data-vim-cell="copy-password"
                              onClick={() => copyPasswordEntryField(entry, 'password')}
                              disabled={busy}
                              label={`Copy password for ${entry.username}`}
                              title="Copy password"
                            >
                              {busy ? <Loader2 size={12} className="animate-spin" /> : copied('password') ? <Check size={12} className="text-success" /> : <KeyRound size={12} />}
                            </IconButton>
                            <IconButton
                              data-vim-cell="edit"
                              onClick={() => startEditPassword(entry)}
                              label={`Edit ${entry.username}`}
                              title="Edit"
                            >
                              <Pencil size={12} />
                            </IconButton>
                            <IconButton danger
                              data-vim-cell="remove"
                              onClick={() => handleDeletePassword(entry.id)}
                              label={`Remove ${entry.username}`}
                              title="Remove"
                            >
                              <Trash2 size={12} />
                            </IconButton>
                          </div>

                          {isOpen && (
                            <div data-vim-item={`pw-detail:${entry.id}`} data-vim-kind="row" className="mb-3 ml-11 mr-1 rounded-md border border-border bg-secondary/40 px-3 py-1">
                              <dl className="divide-y divide-border">
                                <div className="flex items-center gap-3 py-2">
                                  <dt className="w-20 shrink-0 text-[11px] font-medium text-muted-foreground">Website</dt>
                                  <dd className="min-w-0 flex-1 truncate text-sm text-foreground select-text" title={entry.origin}>{entry.origin}</dd>
                                </div>
                                <div className="flex items-center gap-3 py-2">
                                  <dt className="w-20 shrink-0 text-[11px] font-medium text-muted-foreground">Username</dt>
                                  <dd className="min-w-0 flex-1 truncate text-sm text-foreground select-text">{entry.username}</dd>
                                  <Button variant="ghost"
                                    data-vim-cell="copy"
                                    onClick={() => copyPasswordEntryField(entry, 'username')}
                                    className="shrink-0"
                                  >
                                    {copied('username') ? <Check size={12} className="text-success" /> : <Copy size={12} />}
                                    {copied('username') ? 'Copied' : 'Copy'}
                                  </Button>
                                </div>
                                <div className="flex items-center gap-3 py-2">
                                  <dt className="w-20 shrink-0 text-[11px] font-medium text-muted-foreground">Password</dt>
                                  <dd className="min-w-0 flex-1">
                                    {revealed !== undefined ? (
                                      <span className="font-mono text-sm text-foreground break-all select-text">{revealed}</span>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => togglePasswordReveal(entry.id)}
                                        disabled={busy}
                                        className="font-mono text-sm tracking-[0.2em] text-foreground hover:text-ink disabled:opacity-60"
                                        title="Show password"
                                      >
                                        ••••••••••
                                      </button>
                                    )}
                                  </dd>
                                  <IconButton
                                    pressed={revealed !== undefined}
                                    data-vim-cell="reveal"
                                    onClick={() => togglePasswordReveal(entry.id)}
                                    disabled={busy}
                                    className="shrink-0"
                                    label={revealed !== undefined ? 'Hide password' : 'Show password'}
                                  >
                                    {busy ? <Loader2 size={12} className="animate-spin" /> : revealed !== undefined ? <EyeOff size={12} /> : <Eye size={12} />}
                                  </IconButton>
                                  <Button variant="ghost"
                                    data-vim-cell="copy-password"
                                    onClick={() => copyPasswordEntryField(entry, 'password')}
                                    disabled={busy}
                                    className="shrink-0"
                                  >
                                    {copied('password') ? <Check size={12} className="text-success" /> : <Copy size={12} />}
                                    {copied('password') ? 'Copied' : 'Copy'}
                                  </Button>
                                </div>
                                <div className="flex items-center gap-3 py-2">
                                  <dt className="w-20 shrink-0 text-[11px] font-medium text-muted-foreground">Activity</dt>
                                  <dd className="min-w-0 flex-1 text-[11px] text-muted-foreground">
                                    {entry.lastUsedAt ? `Last used ${formatPasswordDate(entry.lastUsedAt)}` : 'Never used to sign in'}
                                    {' · '}Saved {formatPasswordDate(entry.createdAt)}
                                    {entry.updatedAt > entry.createdAt && ` · Changed ${formatPasswordDate(entry.updatedAt)}`}
                                  </dd>
                                </div>
                              </dl>
                              <div className="flex justify-end gap-2 py-2">
                                <Button variant="secondary"
                                  data-vim-cell="edit"
                                  onClick={() => startEditPassword(entry)}
                                >
                                  <Pencil size={12} />
                                  Edit
                                </Button>
                                <Button variant="quiet-danger"
                                  data-vim-cell="remove"
                                  onClick={() => handleDeletePassword(entry.id)}
                                  icon={<Trash2 size={12} />}
                                >
                                  Remove
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
                <p className="text-[11px] text-muted-foreground mt-3 leading-relaxed">
                  Direct Edge import asks the operating system to unlock the local Edge vault and leaves Edge unchanged.
                  CSV files contain readable passwords, so delete them when you no longer need them. Passwords are not included in Cloud Sync.
                </p>
              </div>

              {passkeysSupported && (
                <div>
                  <SectionTitle title="Passkeys" description={<>
                    Saved when a website offers to create a passkey. Signing in with one asks for Touch ID.
                    They stay on this Mac and aren&apos;t included in Cloud Sync. For a passkey from iCloud Keychain
                    (Safari, the Passwords app), choose Use iPhone when signing in, or sign in to a site with no
                    passkey here: Vimperium shows a QR code to scan with your iPhone.
                  </>} />
                  {passkeys.length === 0 ? (
                    <div className="py-8 text-center border-y border-border">
                      <FingerprintPattern size={21} className="mx-auto mb-2 text-muted-foreground" />
                      <p className="text-sm text-foreground">No passkeys in this profile</p>
                      <p className="text-[11px] text-muted-foreground mt-1">Add one in a website&apos;s security settings to sign in with Touch ID.</p>
                    </div>
                  ) : (
                    <div className="border-y border-border divide-y divide-border">
                      {passkeys.map((passkey) => (
                        <div key={passkey.id} data-vim-item={`passkey:${passkey.id}`} data-vim-kind="row" className="flex items-center gap-3 py-2 rounded-md">
                          <div className="h-8 w-8 rounded-md bg-secondary flex items-center justify-center text-muted-foreground shrink-0">
                            <FingerprintPattern size={14} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm text-foreground truncate">{passkey.rpId}</p>
                            <p className="text-[11px] text-muted-foreground truncate">
                              {passkey.userName || passkey.userDisplayName || 'No username'}
                              {' · '}
                              {passkey.lastUsedAt ? `Last used ${formatPasswordDate(passkey.lastUsedAt)}` : 'Never used to sign in'}
                              {' · '}Saved {formatPasswordDate(passkey.createdAt)}
                            </p>
                          </div>
                          <Button variant="quiet-danger" size="sm"
                            data-vim-cell="remove"
                            onClick={() => setPasskeyToRemove(passkey)}
                            icon={<Trash2 size={12} />}
                            className="shrink-0"
                          >
                            Remove
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'sync' && (
            <div className="space-y-8">
              <div>
                {/* Enable toggle */}
                <label className="flex items-center gap-2.5 mb-4 cursor-pointer">
                  <Switch
                    label="Enable cloud sync"
                    data-vim-item="sync:enabled"
                    checked={!!syncInfo?.enabled}
                    disabled={!syncInfo?.folderPath}
                    onChange={setSyncEnabled}
                  />
                  <span className="text-sm text-foreground">Enable cloud sync</span>
                  {!syncInfo?.folderPath && (
                    <span className="text-[11px] text-muted-foreground">(choose a folder first)</span>
                  )}
                </label>

                {/* Folder picker */}
                <div className="mb-1">
                  <div className="text-[11px] font-medium text-muted-foreground mb-1.5">Sync folder</div>
                  <div className="flex items-center gap-2">
                    <div className="flex-1 min-w-0 text-xs font-mono px-2.5 py-1.5 rounded-md bg-secondary text-secondary-foreground truncate">
                      {syncInfo?.folderPath || 'Not set'}
                    </div>
                    <Button variant="secondary"
                      data-vim-item="sync:choose-folder"
                      onClick={chooseSyncFolder}
                      className="shrink-0"
                    >
                      <FolderOpen size={14} />
                      Choose folder…
                    </Button>
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-1.5">
                    Pick a folder inside OneDrive / Dropbox / Google Drive / iCloud Drive so the files
                    reach your other devices. They go straight into it, named like
                    settings.&lt;device-id&gt;.json; anything else in the folder is left alone.
                  </p>
                </div>
              </div>

              {/* What to sync */}
              <div>
                <SectionTitle title="What to sync" description="Window positions, logins / cookies, and offline saved pages stay on each device." />
                <div className="space-y-2">
                  {SYNC_CATEGORY_LABELS.map(({ id, label, hint }) => (
                    <label key={id} className="flex items-start gap-2.5 cursor-pointer">
                      <Switch
                        label={label}
                        data-vim-item={`sync-cat:${id}`}
                        checked={syncInfo?.categories?.[id] ?? true}
                        disabled={!syncInfo?.enabled}
                        onChange={(on) => toggleSyncCategory(id, on)}
                        className="mt-0.5"
                      />
                      <span>
                        <span className="text-sm text-foreground block leading-tight">{label}</span>
                        <span className="text-[11px] text-muted-foreground">{hint}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              {/* Status + manual sync */}
              <div>
                <div className="flex items-center gap-3">
                  <Button variant="primary"
                    data-vim-item="sync:now"
                    onClick={runSyncNow}
                    disabled={!syncInfo?.enabled || syncInfo?.state === 'syncing'}
                  >
                    <RefreshCw size={14} className={syncInfo?.state === 'syncing' ? 'animate-spin' : ''} />
                    Sync now
                  </Button>
                  <span className="text-[11px] text-muted-foreground">{syncStatusLabel(syncInfo)}</span>
                </div>
              </div>

              {/* Restart setup */}
              <div className="pt-4 border-t border-border">
                <SectionTitle title="Setup" description={<>
                  Restart setup to choose a fresh sync folder. Local data and files already in the
                  sync folder are left untouched.
                </>} />
                <Button variant="secondary"
                  data-vim-item="sync:restart"
                  onClick={() => setSyncRestartConfirmOpen(true)}
                  disabled={!canRestartSyncSetup}
                >
                  <RotateCcw size={14} />
                  Restart setup
                </Button>
              </div>

              <p className="text-[11px] text-muted-foreground">
                If two devices change the same thing, the most recent change wins. Extensions are
                re-downloaded from the Chrome Web Store on each device (needs internet); their own
                data and logins are not synced.
              </p>
            </div>
          )}

          {activeTab === 'general' && (
            <div className="space-y-6">
              {/* Default page URL */}
              <div>
                <SectionTitle title="Default New Tab URL" />
                <TextField
                  data-vim-item="general:default-url"
                  type="text"
                  value={defaultUrl}
                  onChange={(e) => setDefaultUrl(e.target.value)}
                  placeholder="about:blank (leave empty for blank page)"
                />
                <p className="text-[11px] text-muted-foreground mt-1">
                  The URL to load when creating a new tab. Leave empty for a blank page.
                </p>
              </div>

              {/* New-tab focus target */}
              <div>
                <SectionTitle title="Focus on New Tab" />
                <Segmented
                  label="Focus on New Tab"
                  data-vim-item="general:new-tab-focus"
                  value={newTabFocus}
                  onChange={setNewTabFocus}
                  options={[
                    { value: 'site', label: 'Site', title: 'Keystrokes go straight to the loaded page.' },
                    { value: 'url', label: 'URL bar', title: 'Type a URL right away, like a fresh Chrome tab.' },
                  ]}
                />
                <p className="text-[11px] text-muted-foreground mt-1">
                  Where the keyboard is when a new tab opens on the Default New Tab URL. A tab the keys open (nt, nn) always starts in the address bar; once you press Enter there, the page has the keyboard, in COMMAND.
                </p>
              </div>

              {/* Search engine */}
              <div>
                <SectionTitle title="Default Search Engine" />
                <Segmented
                  label="Default Search Engine"
                  data-vim-item="general:search-engine"
                  wrap
                  value={Object.values(SEARCH_ENGINES).includes(searchEngine) ? searchEngine : CUSTOM_ENGINE}
                  onChange={(url) => setSearchEngine(url === CUSTOM_ENGINE ? '' : url)}
                  options={[
                    ...Object.entries(SEARCH_ENGINES).map(([name, url]) => ({ value: url, label: name })),
                    { value: CUSTOM_ENGINE, label: 'Custom' },
                  ]}
                />
                {(() => {
                  const isCustom = !Object.values(SEARCH_ENGINES).includes(searchEngine)
                  return (
                    <>
                      <TextField
                        // Read-only, it's no setting for the keys to stop at.
                        data-vim-item={isCustom ? 'general:custom-engine' : undefined}
                        type="text"
                        value={searchEngine}
                        onChange={(e) => isCustom && setSearchEngine(e.target.value)}
                        disabled={!isCustom}
                        placeholder="https://example.com/search?q=%s"
                        mono
                        boxClassName="mt-2"
                        // Not in Vim mode, where h / l stepping onto Custom
                        // would land the next key in the field.
                        autoFocus={isCustom && !vimNav}
                      />
                      {isCustom && (
                        <p className="text-[11px] text-muted-foreground mt-1">
                          Use %s as placeholder for the search query.
                        </p>
                      )}
                    </>
                  )
                })()}
                <label className="flex items-center justify-between gap-4 mt-3 cursor-pointer">
                  <span>
                    <span className="block text-sm text-foreground">Show search suggestions</span>
                    <span className="block text-[11px] text-muted-foreground mt-0.5">
                      Ask the search engine for suggestions while you type in the address bar (Google, Yandex, DuckDuckGo, Bing).
                    </span>
                  </span>
                  <Switch label="Show search suggestions" data-vim-item="general:suggestions" checked={searchSuggestions} onChange={setSearchSuggestions} />
                </label>
                <label className="flex items-center justify-between gap-4 mt-3 cursor-pointer">
                  <span>
                    <span className="block text-sm text-foreground">Bangs</span>
                    <span className="block text-[11px] text-muted-foreground mt-0.5">
                      <span className="font-mono">!w vim</span> or <span className="font-mono">vim !w</span> in the address bar goes straight to Wikipedia's search — resolved here in the browser, whichever engine is chosen.
                    </span>
                  </span>
                  <Switch label="Bangs" data-vim-item="general:bangs" checked={bangsEnabled} onChange={setBangsEnabled} />
                </label>
                <LinkButton
                  data-vim-item="general:manage-bangs"
                  onClick={() => {
                    handleSave()
                    useAppStore.getState().showInternalPage(BANGS_URL)
                  }}
                  className="mt-2"
                  title="Save Settings and open the Bangs page (vimperium://bangs)"
                  icon={<ExternalLink size={12} />}
                >
                  Manage bangs…
                </LinkButton>
              </div>

              {/* Default browser */}
              <div>
                <SectionTitle title="Default browser" />
                <Panel className="flex items-start gap-4 px-4 py-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-foreground flex items-center gap-1.5">
                      {defaultBrowserStatus?.isDefault ? (
                        <>
                          <CheckCircle2 size={12} className="text-ink shrink-0" />
                          Vimperium is your default browser
                        </>
                      ) : (
                        <>
                          <Compass size={12} className="text-muted-foreground shrink-0" />
                          {defaultBrowserStatus
                            ? "Vimperium isn't your default browser"
                            : 'Checking default browser status…'}
                        </>
                      )}
                    </p>
                    {defaultBrowserStatus && !defaultBrowserStatus.isDefault && (
                      <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">
                        {defaultBrowserStatus.platform === 'darwin'
                          ? 'macOS will ask you to confirm the change.'
                          : defaultBrowserStatus.platform === 'win32'
                            ? 'Windows opens its Default Apps page; pick Vimperium for HTTP and HTTPS there.'
                            : 'Best effort via xdg-mime — your desktop environment may still prompt or ignore the change.'}
                      </p>
                    )}
                    {defaultBrowserSystemPaneOpened && !defaultBrowserStatus?.isDefault && (
                      <p className="text-[11px] text-foreground/80 mt-1 leading-relaxed">
                        Settings opened. After picking Vimperium for HTTP and HTTPS, click Refresh.
                      </p>
                    )}
                  </div>
                  {defaultBrowserStatus?.isDefault ? null : defaultBrowserSystemPaneOpened ? (
                    <Button variant="secondary"
                      data-vim-item="general:default-browser"
                      onClick={handleRefreshDefaultBrowser}
                      disabled={defaultBrowserBusy}
                      className="shrink-0"
                    >
                      <RotateCcw size={12} />
                      Refresh
                    </Button>
                  ) : (
                    <Button variant="primary"
                      data-vim-item="general:default-browser"
                      onClick={handleMakeDefaultBrowser}
                      disabled={defaultBrowserBusy || !defaultBrowserStatus}
                      className="shrink-0"
                    >
                      {defaultBrowserBusy ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : defaultBrowserStatus?.canSetProgrammatically ? (
                        <Compass size={12} />
                      ) : (
                        <ExternalLink size={12} />
                      )}
                      {defaultBrowserStatus?.canSetProgrammatically === false
                        ? 'Open Default Apps'
                        : 'Make default'}
                    </Button>
                  )}
                </Panel>
              </div>

              {/* Another browser for links — the Open Link picker's ⌘↵ / Ctrl+Enter. */}
              {otherBrowserSupported && (
                <div className="flex items-start gap-4">
                  <div className="flex-1 min-w-0">
                    <SectionTitle title="Open links in another browser" description={<>
                      When a link from another app asks where to open, {passOnKeys} sends it to this browser instead
                      {otherBrowserOnMac
                        ? ' — say, for a site whose passkey is in iCloud Keychain, to sign in with Touch ID there.'
                        : ' — say, for a site that works better there.'}
                    </>} />
                  </div>
                  <VimSelect
                    label="Open links in another browser"
                    vimItem="general:other-browser"
                    value={otherBrowser?.id ?? ''}
                    onChange={handleOtherBrowserChange}
                    options={[
                      { value: '', label: `Ask on first ${passOnKeys}` },
                      ...installedBrowsers.map((browser) => ({ value: browser.id, label: browser.name })),
                      ...(otherBrowser && !installedBrowsers.some((browser) => browser.id === otherBrowser.id)
                        ? [{ value: otherBrowser.id, label: `${otherBrowser.name} (not found)` }]
                        : []),
                    ]}
                    className="max-w-52 shrink-0"
                  />
                </div>
              )}

              <div>
                <SectionTitle title="Sign-ins After Restart" />
                <label className="flex items-center justify-between gap-4 cursor-pointer">
                  <span>
                    <span className="block text-sm text-foreground">Stay signed in after quitting</span>
                    <span className="block text-[11px] text-muted-foreground mt-0.5">
                      Keep the cookies a site sets only until the browser closes, as Chrome does when it continues where you left off — so sign-in pages without “Remember me” don&apos;t ask again after a restart. They are encrypted on this device and never synced; the site still ends its sign-in when its own session runs out. Turned off, they are forgotten at the next quit.
                    </span>
                  </span>
                  <Switch label="Stay signed in after quitting" data-vim-item="general:keep-session-cookies" checked={keepSessionCookies} onChange={setKeepSessionCookies} />
                </label>
              </div>

              {/* Notifications — checks that the OS shows Vimperium's toasts, the
                  kind extensions (Claude's "needs your attention") send. */}
              <div className="flex items-start gap-4">
                <div className="flex-1 min-w-0">
                  <SectionTitle title="Notifications" description="Send a test notification — the same kind extensions such as Claude use to ask for your attention." />
                  {testNotice && (
                    <p className={`text-[11px] mt-1 ${testNotice.ok ? 'text-foreground' : 'text-destructive'}`}>
                      {testNotice.text}
                    </p>
                  )}
                </div>
                <Button variant="secondary"
                  data-vim-item="general:test-notification"
                  onClick={handleTestNotification}
                  className="shrink-0"
                >
                  <Bell size={12} />
                  Send test notification
                </Button>
              </div>

              {/* Danger Zone */}
              <div className="pt-4 mt-2 border-t border-destructive/30">
                <SectionTitle danger title="Danger Zone" />
                <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 flex items-start gap-4">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-foreground">Wipe all data</p>
                    <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">
                      Permanently deletes the entire Vimperium application directory, including every
                      workspace, tab, bookmark, cookie, login session, cache, history, setting, and
                      keybinding. The app will relaunch as if freshly installed. This action cannot
                      be undone.
                    </p>
                  </div>
                  <Button variant="danger"
                    data-vim-item="general:wipe"
                    data-vim-danger
                    onClick={() => setWipeConfirmOpen(true)}
                    className="shrink-0"
                  >
                    <Trash2 size={12} />
                    Wipe all data
                  </Button>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'search' && (
            <div className="space-y-6">
              {/* Search Everything: what its filter goes by. */}
              <div>
                <SectionTitle title="Search Goes By" description={<>
                  What the filter of Search Everything (and the Downloads page&apos;s) looks through, for each kind of thing, in the order it goes by them: a match in an earlier one comes up higher. In Search Everything <span className="font-mono">&gt;</span> first in the filter looks through all of it whatever is picked here; <span className="font-mono">=</span> first finds only what&apos;s typed as it is, not its letters spread about.
                </>} />
                <div className="flex flex-col gap-2">
                  {SEARCH_FIELD_KINDS.map(({ kind, label }) => (
                    <div key={kind} className="flex items-center gap-3">
                      <span className="w-44 shrink-0 text-xs text-muted-foreground">{label}</span>
                      <div className="flex h-8 items-center rounded-md bg-secondary p-0.5" role="group" aria-label={`Search ${label.toLowerCase()} by`}>
                        {SEARCH_FIELD_OPTIONS[kind].map((option) => {
                          const on = searchFields[kind].includes(option.id)
                          // The last one stays: a kind searched by nothing finds nothing.
                          const last = on && searchFields[kind].length === 1
                          return (
                            <button
                              key={option.id}
                              type="button"
                              role="checkbox"
                              aria-checked={on}
                              aria-disabled={last}
                              data-vim-item={`search:fields:${kind}:${option.id}`}
                              title={last ? `${option.hint} — at least one stays on` : option.hint}
                              onClick={() => {
                                if (last) return
                                setSearchFields((prev) => normalizeSearchFields({
                                  ...prev,
                                  [kind]: on ? prev[kind].filter((id) => id !== option.id) : [...prev[kind], option.id],
                                }))
                              }}
                              className={cn(
                                'flex h-7 items-center rounded px-2.5 text-xs font-medium transition-colors',
                                on ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                              )}
                            >
                              {/* Its place among the ones picked: the order the search goes by. */}
                              {on && <span className="mr-1.5 tabular-nums text-muted-foreground">{searchFields[kind].indexOf(option.id) + 1}</span>}
                              {option.label}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'network' && (
            <div className="space-y-6">
              {/* Proxy */}
              <div>
                <SectionTitle title="Proxy" />
                <Segmented
                  label="Proxy"
                  data-vim-item="network:proxy"
                  wrap
                  className="mb-2"
                  value={proxy.mode}
                  onChange={(mode) => setProxy((prev) => ({ ...prev, mode }))}
                  options={[
                    { value: 'system', label: 'System' },
                    { value: 'direct', label: 'Direct (No Proxy)' },
                    { value: 'custom', label: 'Custom Proxy' },
                  ]}
                />

                {proxy.mode === 'custom' && (
                  <div className="space-y-2">
                    <TextField
                      data-vim-item="network:proxy-rules"
                      type="text"
                      value={proxy.proxyRules}
                      onChange={(e) => setProxy((prev) => ({ ...prev, proxyRules: e.target.value }))}
                      placeholder="http://127.0.0.1:8080 or socks5://127.0.0.1:1080"
                    />
                    <TextField
                      data-vim-item="network:proxy-bypass"
                      type="text"
                      value={proxy.proxyBypassRules}
                      onChange={(e) => setProxy((prev) => ({ ...prev, proxyBypassRules: e.target.value }))}
                      placeholder="*.internal;10.0.0.0/8"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Server and bypass list are applied using Chromium proxy rules. localhost and 127.0.0.1 always connect directly.
                    </p>
                  </div>
                )}

                {(proxy.mode === 'system' || proxy.mode === 'direct') && (
                  <p className="text-[11px] text-muted-foreground">
                    {proxy.mode === 'system'
                      ? 'Uses your OS proxy settings.'
                      : 'Disables proxy and connects directly.'}
                  </p>
                )}
              </div>

              {/* DNS-over-HTTPS */}
              <div>
                <SectionTitle title="DNS-over-HTTPS" />
                <VimSelect
                  label="DNS-over-HTTPS"
                  vimItem="network:doh"
                  value={dohMode}
                  onChange={setDohMode}
                  options={[
                    { value: 'off', label: 'Off (use OS DNS only)' },
                    { value: 'automatic', label: 'Automatic (OS DNS first, DoH as fallback) — recommended' },
                    { value: 'secure', label: 'Secure (DoH only — breaks corporate VPN intranet)' },
                  ]}
                  className="w-full"
                />
                <p className="text-xs text-muted-foreground mt-2 leading-relaxed">
                  Resolves DNS through Cloudflare + Google DoH endpoints.
                  {dohMode === 'secure' && (
                    <>
                      {' '}
                      <span className="text-destructive">
                        Warning: corporate-VPN intranet hosts (e.g. internal Jira) may stop resolving — their
                        records exist only in the VPN&apos;s internal DNS, which DoH bypasses.
                      </span>
                    </>
                  )}
                  {' '}Restart Vimperium after changing this — Chromium applies DNS configuration at startup.
                </p>
              </div>
            </div>
          )}

          {activeTab === 'enterprise' && (
            <div className="space-y-6">
              {/* Integrated Windows Authentication (SSO) */}
              <div>
                <SectionTitle title="Integrated Windows Authentication (SSO)" />
                <Textarea
                  mono
                  data-vim-item="enterprise:sso"
                  value={authServerAllowlist}
                  onChange={(e) => setAuthServerAllowlist(e.target.value)}
                  rows={2}
                  spellCheck={false}
                  placeholder="owa.example.com, *.corp.example.com"
                  className="w-full"
                />
                <p className="text-xs text-muted-foreground mt-2 leading-relaxed">
                  Hosts listed here sign in automatically with your <span className="text-foreground">Windows account</span> (NTLM / Kerberos),
                  with no password prompt — like Edge in the Local Intranet zone. Separate entries with
                  commas, spaces, or new lines; wildcards like <span className="font-mono">*.corp.example.com</span> are allowed.
                  {' '}
                  <span className="text-warning">
                    Only add hosts you trust — your Windows credentials are sent to them automatically.
                  </span>
                  {' '}This uses the account this PC is logged in as. If that isn&apos;t your corporate account, leave
                  this empty and use a <span className="text-foreground">saved sign-in</span> below instead. Restart Vimperium after
                  changing this — it applies at startup.
                </p>
              </div>

              {/* Saved sign-ins (remembered HTTP-auth credentials) */}
              <div>
                <SectionTitle title="Saved sign-ins" description={<>
                  Corporate credentials you asked Vimperium to remember from the sign-in prompt. Vimperium answers
                  that site&apos;s password challenge automatically so you don&apos;t retype it on every launch. Passwords
                  are encrypted on this device and never leave it — they are not cloud-synced.
                </>} />
                {savedCredentials.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground italic">
                    No saved sign-ins yet. When a site prompts you to sign in, tick “Remember on this device”.
                  </p>
                ) : (
                  <Panel>
                    {savedCredentials.map((c) => (
                      <PanelRow key={c.host} data-vim-item={`cred:${c.host}`} data-vim-kind="row">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm text-foreground truncate" title={c.host}>{c.host}</p>
                          <p className="text-[11px] text-muted-foreground truncate">
                            {c.username}{c.scheme ? ` · ${c.scheme.toUpperCase()}` : ''}
                          </p>
                        </div>
                        <Button variant="ghost"
                          data-vim-cell="remove"
                          onClick={() => removeSavedCredential(c.host)}
                          className="shrink-0"
                        >
                          <Trash2 size={12} />
                          Remove
                        </Button>
                      </PanelRow>
                    ))}
                    <PanelRow className="justify-end">
                      <Button variant="quiet-danger" size="sm"
                        data-vim-item="enterprise:clear-creds"
                        data-vim-danger
                        onClick={clearAllSavedCredentials}
                      >
                        Remove all
                      </Button>
                    </PanelRow>
                  </Panel>
                )}
              </div>
            </div>
          )}

          {activeTab === 'extensions' && (
            <div className="space-y-5">
              <div>
                <SectionTitle title="Chrome Web Store extensions" description={<>
                  Paste a Chrome Web Store URL or a 32-character extension ID.
                  Vimperium downloads the .crx, unpacks it locally, and loads it
                  into every profile. Manifest V3 extensions work best; some
                  Manifest V2 features (notably blocking webRequest) are not
                  supported by Electron.
                </>} />
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <Button variant="secondary"
                  data-vim-item="ext:store-chrome"
                  onClick={() => handleOpenStoreUrl('https://chromewebstore.google.com/category/extensions')}
                  title="Open Chrome Web Store"
                >
                  <Globe size={13} />
                  Chrome Web Store
                  <ExternalLink size={11} className="text-muted-foreground" />
                </Button>
                <Button variant="secondary"
                  data-vim-item="ext:store-edge"
                  onClick={() => handleOpenStoreUrl('https://microsoftedge.microsoft.com/addons/Microsoft-Edge-Extensions-Home')}
                  title="Open Edge Add-ons store"
                >
                  <Puzzle size={13} />
                  Edge Add-ons
                  <ExternalLink size={11} className="text-muted-foreground" />
                </Button>
              </div>

              <div className="flex items-stretch gap-2">
                <TextField
                  mono
                  boxClassName="flex-1"
                  data-vim-item="ext:install-input"
                  type="text"
                  value={extInput}
                  onChange={(e) => setExtInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !extInstalling) handleInstallExtension() }}
                  placeholder="https://chromewebstore.google.com/detail/…/<id> or <id>"
                  disabled={extInstalling}
                />
                <Button variant="primary"
                  data-vim-item="ext:install"
                  onClick={handleInstallExtension}
                  disabled={extInstalling || !extInput.trim()}
                >
                  {extInstalling ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : (
                    <Plus size={12} />
                  )}
                  Install
                </Button>
              </div>

              {extError && (
                <div className="text-xs text-destructive flex items-start gap-1.5">
                  <AlertTriangle size={12} className="shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{extError}</span>
                </div>
              )}

              {extensions.length > 0 && (() => {
                const updates = extensions.filter((e) => availableUpdate(e))
                const checkedAt = Math.max(0, ...extensions.map((e) => e.updateCheckedAt ?? 0))
                return (
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs text-muted-foreground mr-auto">
                      {extChecking
                        ? 'Checking the stores for updates…'
                        : updates.length > 0
                          ? `${updates.length} update${updates.length === 1 ? '' : 's'} available`
                          : checkedAt
                            ? 'All up to date'
                            : 'Updates are checked hourly'}
                      {!extChecking && checkedAt > 0 && ` · checked ${agoLabel(checkedAt)}, again hourly`}
                    </span>
                    <Button variant="secondary"
                      data-vim-item="ext:check-updates"
                      onClick={() => { void handleCheckExtensionUpdates() }}
                      disabled={extChecking}
                    >
                      {extChecking ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                      Check now
                    </Button>
                    {updates.length > 0 && (
                      <Button variant="primary"
                        data-vim-item="ext:update-all"
                        onClick={() => { void handleUpdateAllExtensions() }}
                        disabled={extUpdating.size > 0}
                      >
                        <Download size={12} />
                        Update all ({updates.length})
                      </Button>
                    )}
                  </div>
                )
              })()}

              <Panel>
                {extensions.length === 0 ? (
                  <PanelRow className="justify-center py-8 text-xs text-muted-foreground">
                    No extensions installed yet.
                  </PanelRow>
                ) : (
                  extensions.map((ext) => (
                    <PanelRow key={ext.id} data-vim-item={`ext-row:${ext.id}`} data-vim-kind="row" className="items-start">
                      <div className="shrink-0 w-8 h-8 rounded-md bg-muted flex items-center justify-center overflow-hidden">
                        {ext.iconUrl ? (
                          <img
                            src={ext.iconUrl}
                            className="w-8 h-8"
                            alt=""
                            onError={(e) => { (e.currentTarget.style.display = 'none') }}
                          />
                        ) : (
                          <Puzzle size={14} className="text-muted-foreground" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm text-foreground font-medium truncate">{ext.name}</div>
                        <div className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-muted-foreground whitespace-nowrap">
                          <span>
                            v{ext.version}
                            {availableUpdate(ext) && (
                              <span className="text-foreground font-medium" title="Newer version in the store"> → v{availableUpdate(ext)}</span>
                            )}
                          </span>
                          {ext.store && (
                            <span className="flex items-center gap-1.5">
                              <span>·</span>
                              <LinkButton
                                data-vim-cell="store"
                                onClick={() => handleOpenStoreUrl(storeListingUrl(ext.id, ext.store!))}
                                title={`Open its page in ${STORE_NAMES[ext.store]}`}
                                icon={<ExternalLink size={10} />}
                              >
                                {STORE_NAMES[ext.store]}
                              </LinkButton>
                            </span>
                          )}
                        </div>
                        {extUpdateErrors[ext.id] && (
                          <div className="text-[11px] text-destructive mt-0.5">Update failed: {extUpdateErrors[ext.id]}</div>
                        )}
                        {ext.description && (
                          <div className="text-[11px] text-muted-foreground mt-0.5 line-clamp-2">
                            {ext.description}
                          </div>
                        )}
                        {(() => {
                          const commands = extCommands[ext.id] ?? []
                          const expanded = expandedExtensions.has(ext.id)
                          const permissionCount = new Set([
                            ...ext.hostPermissions,
                            ...ext.permissions,
                            ...(ext.optionalPermissions ?? []),
                            ...(ext.contentScriptMatches ?? []),
                          ]).size
                          return (
                            <>
                              <LinkButton
                                data-vim-cell="details"
                                aria-expanded={expanded}
                                onClick={() => toggleExtensionDetails(ext.id)}
                                className="mt-1"
                                icon={expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                              >
                                {permissionCount} permission{permissionCount === 1 ? '' : 's'}
                                {commands.length > 0 &&
                                  ` · ${commands.length} keyboard shortcut${commands.length === 1 ? '' : 's'}`}
                              </LinkButton>
                              {expanded && (
                                <div className="mt-2 flex flex-col gap-3 rounded-md border border-border p-3">
                                  {!ext.permissionsFromOriginal && (
                                    <p className="text-[11px] text-muted-foreground leading-relaxed">
                                      Read from Vimperium's adjusted manifest, which also grants access to all
                                      sites. The extension's own list appears once Vimperium re-downloads it.
                                    </p>
                                  )}
                                  <ExtensionPermissionList
                                    permissions={ext.permissions}
                                    hostPermissions={ext.hostPermissions}
                                    optionalPermissions={ext.optionalPermissions}
                                    contentScriptMatches={ext.contentScriptMatches}
                                  />
                                  {commands.length > 0 && (
                                    <div>
                                      <SectionTitle level={2} title="Keyboard shortcuts" />
                                      <div className="flex flex-col gap-1">
                                        {commands.map((c) => {
                                          const recording =
                                            recordingCommand?.extensionId === ext.id && recordingCommand.command === c.name
                                          return (
                                            <div key={c.name} data-vim-item={`ext-cmd:${ext.id}:${c.name}`} data-vim-kind="row" className="flex items-center justify-between gap-3 rounded">
                                              <span className="min-w-0 truncate text-xs text-foreground" title={c.description}>
                                                {c.description}
                                              </span>
                                              <div className="flex shrink-0 items-center gap-1">
                                                <HotkeyButton
                                                  size="sm"
                                                  data-vim-cell="record"
                                                  keys={c.shortcut ? acceleratorKeys(c.shortcut) : []}
                                                  recording={recording}
                                                  invalid={commandError?.extensionId === ext.id && commandError.command === c.name}
                                                  emptyLabel="Not set"
                                                  invalidLabel="Try again"
                                                  onClick={() => {
                                                    setCommandError(null)
                                                    setRecordingCommand(recording ? null : { extensionId: ext.id, command: c.name })
                                                  }}
                                                  title="Click, then press the new shortcut (Escape cancels)"
                                                />
                                                {c.shortcut && !recording && (
                                                  <IconButton size={24}
                                                    data-vim-cell="remove"
                                                    onClick={() => applyExtensionCommand(ext.id, c.name, '')}
                                                    label="Remove shortcut"
                                                  >
                                                    <X size={11} />
                                                  </IconButton>
                                                )}
                                              </div>
                                            </div>
                                          )
                                        })}
                                      </div>
                                      {commandError?.extensionId === ext.id && (
                                        <p className="mt-1 text-[11px] text-destructive">{commandError.message}</p>
                                      )}
                                    </div>
                                  )}
                                </div>
                              )}
                            </>
                          )
                        })()}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {availableUpdate(ext) && (
                          <Button variant="primary"
                            data-vim-cell="update"
                            onClick={() => { void handleUpdateExtension(ext) }}
                            disabled={extUpdating.has(ext.id)}
                            title={`Update from v${ext.version} to v${availableUpdate(ext)}`}
                          >
                            {extUpdating.has(ext.id) ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
                            Update
                          </Button>
                        )}
                        {ext.hasAction && (
                          <IconButton
                            data-vim-cell="pin"
                            pressed={ext.pinned ?? true}
                            onClick={() => handleTogglePinned(ext.id, !(ext.pinned ?? true))}
                            label={(ext.pinned ?? true) ? 'Hide from toolbar (unpin)' : 'Show in toolbar (pin)'}
                          >
                            {(ext.pinned ?? true) ? <Pin size={12} /> : <PinOff size={12} />}
                          </IconButton>
                        )}
                        {ext.hasOptionsPage && (
                          <Button variant="secondary"
                            data-vim-cell="options"
                            onClick={() => handleOpenExtensionOptions(ext.id)}
                            title="Open options page"
                          >
                            <ExternalLink size={11} />
                            Options
                          </Button>
                        )}
                        <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer">
                          <Switch
                            label={`${ext.name} enabled`}
                            data-vim-cell="enabled"
                            checked={ext.enabled}
                            onChange={(on) => handleToggleExtension(ext.id, on)}
                          />
                          Enabled
                        </label>
                        <IconButton danger
                          data-vim-cell="remove"
                          onClick={() => handleUninstallExtension(ext.id)}
                          label="Uninstall"
                        >
                          <Trash2 size={12} />
                        </IconButton>
                      </div>
                    </PanelRow>
                  ))
                )}
              </Panel>
            </div>
          )}

          {activeTab === 'vim' && (
            <div className="space-y-8">
              <div>
                <SectionTitle title="Vim Mode" description={<>
                  Vimperium runs on two modes, shown in the address bar. COMMAND: plain keys drive the
                  page and the browser, the way Vimium does — scrolling, history, tabs, app commands;
                  keys not bound reach the page. INSERT: keys go to the page or the field you're typing in.
                  i goes into INSERT, Esc or Ctrl+[ comes back; in a popup (Find, the address
                  editor, a dialog, Settings) Ctrl+C or Ctrl+[ leaves its field and Esc
                  closes it. Clicking a text field is INSERT,
                  anywhere else COMMAND. Ctrl+J/K move the tab or group you're on a row down or
                  up, a row's label shows it, Ctrl+H/L fold and unfold, Tab shows or hides the Sidebar.
                  ? lists every key. The system's own shortcuts — copy, paste, undo, quit — work as
                  everywhere else.
                </>} />
              </div>

              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-sm text-foreground">Hide the Sidebar in INSERT</div>
                  <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                    Going into INSERT in a page hides the Sidebar; COMMAND brings it back.
                  </p>
                </div>
                <Switch
                  size="md"
                  label="Hide the Sidebar in INSERT"
                  data-vim-item="vim:hide-sidebar-insert"
                  checked={hideSidebarInInsert}
                  onChange={setHideSidebarInInsert}
                  className="mt-1"
                />
              </div>

              <div>
                <SectionTitle title="A Page Focusing Its Own Field" />
                <Segmented
                  label="A Page Focusing Its Own Field"
                  data-vim-item="vim:page-focus"
                  value={pageFocus}
                  onChange={setPageFocus}
                  options={[
                    { value: 'ignore', label: 'Stay in COMMAND', title: "The page's field lets go: your keys stay Vim's until you click a field, pick one (gi) or press i." },
                    { value: 'take', label: 'Type there (INSERT)', title: 'The field takes the keyboard, as in other browsers: what you type goes to the site.' },
                  ]}
                />
                <p className="text-[11px] text-muted-foreground mt-1">
                  Some sites put the cursor in a field of theirs without being asked — a search box as the page loads. This is what happens then. A field you click, Tab to or pick yourself is always INSERT.
                </p>
              </div>

              {/* The address editor (e): the mode it opens in. The address
                  bar (E) is the address in place. */}
              <div>
                <SectionTitle title="Address Editor Opens In" />
                <div className="flex flex-col gap-2">
                  {([
                    ['The address editor (e)', 'vim:url-editor-edit', urlEditorEditMode, setUrlEditorEditMode],
                  ] as const).map(([label, item, value, onChange]) => (
                    <div key={item} className="flex items-center gap-3">
                      <span className="w-44 shrink-0 text-xs text-muted-foreground">{label}</span>
                      <Segmented
                        label={`Address editor: ${label}`}
                        data-vim-item={item}
                        value={value}
                        onChange={onChange}
                        options={[
                          { value: 'insert', label: 'INSERT', title: 'Typing in the box, the address selected (or the box empty, on a new tab).' },
                          { value: 'command', label: 'COMMAND', title: "The address's blocks and their keys: c, d, y, p and the rest; i types." },
                        ]}
                      />
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-muted-foreground mt-1">
                  Every edit of the address happens in the address editor. These pick the mode it starts in.
                </p>
              </div>

              <div>
                <SectionTitle title="Vim mode indicator" description="How the mode's label — COMMAND, INSERT — looks at the end of a field." />
                <ChoiceCards
                  label="Vim mode indicator"
                  data-vim-item="vim:indicator"
                  value={vimIndicator}
                  onChange={(id) => { setVimIndicator(id); previewAppearance({ vimIndicator: id }) }}
                  options={VIM_INDICATORS.map((v) => ({
                    value: v.id,
                    title: v.label,
                    hint: v.hint,
                    preview: (
                      <span className="flex gap-1.5">
                        <VimModeBadge mode="command" indicator={v.id} />
                        <VimModeBadge mode="insert" indicator={v.id} />
                      </span>
                    ),
                  }))}
                />
              </div>

              <div>
                <SectionTitle title="Vim mode edge" description={<>
                  A yellow ring round the address bar while it types (INSERT), fading as the mode
                  changes. In COMMAND the bar is a plain field.
                </>} />
                <ChoiceCards
                  label="Vim mode edge"
                  data-vim-item="vim:edge"
                  value={vimEdge}
                  onChange={(id) => { setVimEdge(id); previewAppearance({ vimEdge: id }) }}
                  options={VIM_EDGES.map((v) => ({
                    value: v.id,
                    title: v.label,
                    hint: v.hint,
                    preview: (
                      <span className="flex flex-col gap-3 pt-1">
                        {(['command', 'insert'] as const).map((mode) => (
                          <span key={mode} className="field relative flex items-center justify-end h-6 rounded-md pr-1">
                            <VimModeBadge mode={mode} />
                            <ModeEdge mode={mode} edge={v.id} />
                          </span>
                        ))}
                      </span>
                    ),
                  }))}
                />
                <label className="mt-3 flex items-center gap-2.5 text-xs text-foreground cursor-pointer">
                  <Switch
                    label="Vim mode edge on every field"
                    data-vim-item="vim:edge-everywhere"
                    checked={vimEdgeEverywhere}
                    disabled={vimEdge === 'off'}
                    onChange={(on) => { setVimEdgeEverywhere(on); previewAppearance({ vimEdgeEverywhere: on }) }}
                  />
                  On every field that shows the mode too — Search Everything, the Command Palette,
                  Find, the address editor
                </label>
                <label
                  className={`mt-3 flex items-center gap-3 ${vimEdge === 'off' ? 'opacity-50' : ''}`}
                  title="How often the glint passes: the smaller, the more often. Double-click to reset."
                >
                  <span className="shrink-0 w-28 text-xs text-muted-foreground">Pace</span>
                  <Slider
                    data-vim-item="vim:edge-speed"
                    label="Pace"
                    boxClassName="min-w-0 flex-1"
                    min={VIM_EDGE_SPEED.min}
                    max={VIM_EDGE_SPEED.max}
                    step={VIM_EDGE_SPEED.step}
                    value={vimEdgeSpeed}
                    mark={VIM_EDGE_SPEED.default}
                    disabled={vimEdge === 'off'}
                    onChange={(v) => { setVimEdgeSpeed(v); previewAppearance({ vimEdgeSpeed: v }) }}
                    onDoubleClick={() => { setVimEdgeSpeed(VIM_EDGE_SPEED.default); previewAppearance({ vimEdgeSpeed: VIM_EDGE_SPEED.default }) }}
                  />
                  <span className="shrink-0 w-10 text-right text-xs tabular-nums text-foreground">{vimEdgeSpeed} s</span>
                </label>
              </div>

              <div data-settings-anchor="vim-keymap" className="scroll-mt-2">
                <SectionTitle title="Keymap" />
                <div className="flex items-center justify-between gap-4 mb-2">
                  <p className="text-sm text-muted-foreground">
                    One <code className="font-mono text-xs">command keys…</code> per line;
                    the <code className="font-mono text-xs">search-</code>,{' '}
                    <code className="font-mono text-xs">find-</code> and <code className="font-mono text-xs">url-</code> prefixes say where a command works.
                  </p>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button variant="ghost"
                      data-vim-item="vim:keymap-external"
                      onClick={() => { void openKeymapExternally() }}
                      title="Opens the keymap in your editor; every save there comes back here"
                    >
                      <ExternalLink size={12} />
                      Open in Editor
                    </Button>
                    <Button variant="ghost"
                      data-vim-item="vim:keymap-reset"
                      onClick={() => setVimKeymapText(DEFAULT_VIM_KEYMAP)}
                      disabled={vimKeymapText === DEFAULT_VIM_KEYMAP}
                    >
                      <RotateCcw size={12} />
                      Reset to Defaults
                    </Button>
                  </div>
                </div>
                <ExternalEditorLine
                  editor={externalEditor}
                  choosing={choosingEditor}
                  watching={keymapExternal}
                  error={externalEditorError}
                  onChoose={(choice) => { void chooseExternalEditor(choice) }}
                  onChange={() => setChoosingEditor(true)}
                />
                <Textarea
                  mono
                  autoGrow={false}
                  data-vim-item="vim:keymap"
                  value={vimKeymapText}
                  onChange={(event) => setVimKeymapText(event.target.value)}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  wrap="off"
                  rows={24}
                  className="w-full"
                />
                {vimKeymapErrors.length > 0 && (
                  <div className="mt-2 px-3 py-2 rounded-md border border-destructive/40 bg-destructive/10 text-xs text-destructive space-y-0.5">
                    <div className="font-medium">These lines are ignored:</div>
                    {vimKeymapErrors.map((error) => (
                      <div key={error} className="font-mono">{error}</div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'shortcuts' && (
            <div>
              <p className="mb-4 text-sm text-muted-foreground">
                The keys come from Vim mode&apos;s keymap —{' '}
                <LinkButton onClick={() => setActiveTab('vim')}>Settings → Vim mode</LinkButton> changes them.
              </p>
              <ShortcutSearch
                keymapText={vimKeymapText}
                extensions={extensionShortcuts}
              />
            </div>
          )}

          {activeTab === 'permissions' && (
            <div className="space-y-8 max-w-2xl">
              {/* Default behavior per capability */}
              <div>
                <SectionTitle title="Default behavior" description={<>
                  What happens when a site asks to use a capability and you haven&apos;t
                  already chosen for that site. &ldquo;Ask first&rdquo; shows a prompt; your
                  per-site choices are remembered under Exceptions below.
                </>} />
                <Panel>
                  {PERMISSION_KINDS.map((kind) => (
                    <PanelRow key={kind} title={PERMISSION_LABEL[kind]}>
                      <VimSelect
                        label={PERMISSION_LABEL[kind]}
                        vimItem={`perm-default:${kind}`}
                        value={permissionDefaults[kind]}
                        onChange={(policy) => setPermissionDefaults((prev) => ({ ...prev, [kind]: policy }))}
                        options={(['ask', 'allow', 'block'] as PermissionPolicy[]).map((p) => ({ value: p, label: PERMISSION_POLICY_LABEL[p] }))}
                        className="w-32"
                      />
                    </PanelRow>
                  ))}
                </Panel>
                <p className="text-[11px] text-muted-foreground mt-2">
                  Changes to defaults take effect after you click Save.
                </p>
              </div>

              {/* Per-site exceptions */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <SectionTitle title="Exceptions" />
                  {permissionGrants.length > 0 && (
                    <Button variant="quiet-danger" size="sm"
                      data-vim-item="perm:clear-all"
                      data-vim-danger
                      onClick={clearAllPermissionGrants}
                    >
                      Clear all
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground mb-3 leading-relaxed">
                  Sites you&apos;ve allowed or blocked. Removing an entry makes the site
                  ask again next time. These apply immediately.
                </p>

                {/* Add a site manually */}
                <div className="rounded-lg border border-border p-3 mb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {profiles.length > 1 && (
                      <VimSelect
                        label="Profile"
                        title="Profile"
                        vimItem="perm:add-profile"
                        value={addSitePartition || profiles[0]?.partition || ''}
                        onChange={setAddSitePartition}
                        options={profiles.map((p) => ({ value: p.partition, label: p.name }))}
                      />
                    )}
                    <TextField
                      data-vim-item="perm:add-origin"
                      type="text"
                      value={addSiteOrigin}
                      onChange={(e) => { setAddSiteOrigin(e.target.value); setAddSiteError(null) }}
                      onKeyDown={(e) => { if (e.key === 'Enter') handleAddSite() }}
                      placeholder="https://meet.google.com"
                      boxClassName="flex-1 min-w-[180px]"
                    />
                    <VimSelect
                      label="Permission"
                      vimItem="perm:add-kind"
                      value={addSiteKind}
                      onChange={setAddSiteKind}
                      options={PERMISSION_KINDS.map((k) => ({ value: k, label: PERMISSION_LABEL[k] }))}
                    />
                    <VimSelect
                      label="Decision"
                      vimItem="perm:add-decision"
                      value={addSiteDecision}
                      onChange={setAddSiteDecision}
                      options={[
                        { value: 'allow', label: 'Allow' },
                        { value: 'block', label: 'Block' },
                      ]}
                    />
                    <Button variant="primary"
                      data-vim-item="perm:add"
                      onClick={handleAddSite}
                    >
                      <Plus size={14} /> Add
                    </Button>
                  </div>
                  {addSiteError && <p className="text-[11px] text-destructive mt-2">{addSiteError}</p>}
                </div>

                {permissionGrants.length === 0 ? (
                  <p className="text-xs text-muted-foreground rounded-lg border border-dashed border-border px-3 py-6 text-center">
                    No saved site permissions yet.
                  </p>
                ) : (
                  <Panel>
                    {permissionGrants.map((g) => (
                      <PanelRow
                        key={`${g.partition} ${g.origin} ${g.kind}`}
                        data-vim-item={`perm-grant:${g.partition} ${g.origin} ${g.kind}`}
                        data-vim-kind="row"
                      >
                        <Globe size={14} className="shrink-0 text-muted-foreground" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm text-foreground">{g.origin}</div>
                          <div className="truncate text-[11px] text-muted-foreground">
                            {PERMISSION_LABEL[g.kind]} · {profileNameForPartition(g.partition)}
                          </div>
                        </div>
                        <Badge tone={g.decision === 'allow' ? 'success' : 'error'} className="shrink-0">
                          {g.decision === 'allow' ? 'Allowed' : 'Blocked'}
                        </Badge>
                        <IconButton
                          label="Remove"
                          data-vim-cell="remove"
                          onClick={() => clearPermissionGrant(g)}
                          className="shrink-0"
                        >
                          <Trash2 size={14} />
                        </IconButton>
                      </PanelRow>
                    ))}
                  </Panel>
                )}
              </div>
            </div>
          )}

          {activeTab === 'about' && (
            <div className="flex flex-col gap-8 max-w-2xl">
              {/* App identity + version + storage paths in one divided card. */}
              <section>
                <div className="flex items-center gap-3 mb-3">
                  <BrandMark size={48} glitchOnHover />
                  <div>
                    <SectionTitle level={2} flush title={appPaths?.appName || 'Vimperium'} />
                    <p className="text-xs text-muted-foreground">
                      Workspace-based browser with profiles and tab groups.
                    </p>
                    {/* Who made it (lib/credits.ts): a name opens its page in a tab. */}
                    <p className="text-xs text-muted-foreground mt-1">
                      Made by{' '}
                      {AUTHORS.map((author, i) => (
                        <React.Fragment key={author.id}>
                          {i > 0 && ' & '}
                          <AboutLink item={`about:author:${author.id}`} url={author.url} onOpen={openLink}>
                            {author.name}
                          </AboutLink>
                        </React.Fragment>
                      ))}
                    </p>
                  </div>
                </div>
                <Panel>
                  <PanelRow title="Version">
                    <div className="text-sm text-muted-foreground tabular-nums">
                      {appVersion ? `v${appVersion}` : '…'}
                    </div>
                  </PanelRow>
                  <PanelRow title="bedware UI">
                    <div className="text-sm text-muted-foreground tabular-nums">
                      v{__BEDWARE_UI_VERSION__}
                    </div>
                  </PanelRow>
                  {appPaths &&
                    (
                      [
                        { label: 'User data', value: appPaths.userData },
                        { label: 'Cache', value: appPaths.cache },
                        { label: 'Logs', value: appPaths.logs },
                      ] as const
                    ).map((row) => (
                      <PanelRow key={row.label} title={row.label}>
                        <LinkButton
                          mono
                          data-vim-item={`about:path:${row.label}`}
                          onClick={() => {
                            navigator.clipboard.writeText(row.value).catch((err) => {
                              console.warn('SettingsDialog: clipboard write failed', { value: row.value, err: String(err) })
                            })
                          }}
                          title="Click to copy"
                        >
                          {row.value}
                        </LinkButton>
                      </PanelRow>
                    ))}
                </Panel>
              </section>
              {/* How much is open: here, in this profile, everywhere. */}
              <section>
                <SectionTitle title="What's Open" />
                <WorkspaceStatsCard />
              </section>

              {/* Updates — same card pattern as the identity block; the
                  status line on the left, action button on the right. */}
              <section>
                <SectionTitle title="Updates" description={<>
                  Vimperium checks GitHub for new releases on launch and every few hours.
                  The button below triggers a manual check.
                </>} />
                <Panel className="flex items-start gap-4 px-4 py-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-foreground flex items-center gap-1.5">
                      {updateStatus.phase === 'not-available' && (
                        <CheckCircle2 size={12} className="text-ink shrink-0" />
                      )}
                      {updateStatus.phase === 'error' && (
                        <AlertTriangle size={12} className="text-destructive shrink-0" />
                      )}
                      {(() => {
                        switch (updateStatus.phase) {
                          case 'idle':
                            return 'Vimperium is ready to check for updates'
                          case 'checking':
                            return 'Checking for updates…'
                          case 'not-available':
                            return `You're up to date — v${updateStatus.version}`
                          case 'available':
                            return `Update available — v${updateStatus.version}`
                          case 'downloading':
                            return `Downloading v${updateStatus.version}…`
                          case 'downloaded':
                            return `v${updateStatus.version} ready to install`
                          case 'error':
                            return 'Update check failed'
                          case 'unsupported':
                            return 'Auto-update disabled in dev builds'
                        }
                      })()}
                    </p>
                    {(() => {
                      switch (updateStatus.phase) {
                        case 'available':
                          return (
                            <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">
                              Downloading in the background.
                            </p>
                          )
                        case 'downloading':
                          return (
                            <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">
                              {updateStatus.percent}% complete.
                            </p>
                          )
                        case 'downloaded':
                          return (
                            <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">
                              Vimperium will close, swap in the new version, and relaunch.
                            </p>
                          )
                        case 'error':
                          return (
                            <p className="text-[11px] text-destructive mt-1 leading-relaxed">
                              {updateStatus.message}
                            </p>
                          )
                        case 'unsupported':
                          return (
                            <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">
                              Running from `npm run dev` — packaged releases get real auto-update.
                            </p>
                          )
                        default:
                          return null
                      }
                    })()}
                  </div>
                  {updateStatus.phase === 'downloaded' ? (
                    <Button variant="primary"
                      data-vim-item="about:update"
                      onClick={handleInstallUpdate}
                      className="shrink-0"
                    >
                      <Download size={12} />
                      Install now
                    </Button>
                  ) : (
                    <Button variant="secondary" className="shrink-0"
                      data-vim-item="about:update"
                      onClick={handleCheckForUpdates}
                      disabled={
                        updateStatus.phase === 'checking' ||
                        updateStatus.phase === 'downloading' ||
                        updateStatus.phase === 'available' ||
                        updateStatus.phase === 'unsupported'
                      }
                      title={updateStatus.phase === 'unsupported' ? 'Updates are only available in installed builds.' : undefined}
                    >
                      <RotateCcw
                        size={12}
                        className={
                          updateStatus.phase === 'checking' ||
                          updateStatus.phase === 'downloading' ||
                          updateStatus.phase === 'available'
                            ? 'animate-spin'
                            : ''
                        }
                      />
                      {updateStatus.phase === 'checking'
                        ? 'Checking…'
                        : updateStatus.phase === 'downloading' || updateStatus.phase === 'available'
                          ? 'Downloading…'
                          : updateStatus.phase === 'error'
                            ? 'Try again'
                            : updateStatus.phase === 'unsupported'
                              ? 'Unavailable'
                              : 'Check for updates'}
                    </Button>
                  )}
                </Panel>
              </section>

              {/* Open source — what Vimperium is built on (lib/credits.ts), a
                  row a project: a row opens its site in a tab. The cards pad
                  rather than clip, so the cursor's ring round a row shows. */}
              <section>
                <SectionTitle title="Open source" description={<>
                  Vimperium is built on these projects — thanks to everyone who makes them. Its keys
                  come from{' '}
                  {INSPIRATIONS.map((link, i) => (
                    <React.Fragment key={link.id}>
                      {i > 0 && (i === INSPIRATIONS.length - 1 ? ' and ' : ', ')}
                      <AboutLink item={`about:inspired:${link.id}`} url={link.url} onOpen={openLink}>
                        {link.name}
                      </AboutLink>
                    </React.Fragment>
                  ))}
                  .
                </>} />
                <div className="flex flex-col gap-4">
                  {CREDIT_GROUPS.map((group) => (
                    <div key={group.id}>
                      <SectionTitle level={2} title={group.label} />
                      <Panel className="flex flex-col p-1">
                        {group.credits.map((credit) => (
                          <button
                            key={credit.id}
                            type="button"
                            data-vim-item={`about:oss:${credit.id}`}
                            onClick={() => openLink(credit.url)}
                            title={credit.url}
                            className="flex items-center gap-3 rounded px-3 py-1.5 text-left transition-colors hover:bg-accent/50"
                          >
                            <span className="shrink-0 text-sm font-medium text-foreground">{credit.name}</span>
                            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{credit.role}</span>
                            <Badge plain className="shrink-0">{credit.license}</Badge>
                            <ExternalLink size={11} className="shrink-0 text-muted-foreground" />
                          </button>
                        ))}
                      </Panel>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}
          </div>
        </div>

        {vimNav && vim.mode && (
          <SettingsHintBar
            form={form}
            keymap={inNav ? navVimKeymap : settingsVimKeymap}
            inNav={inNav}
            mode={vim.mode}
            firstLabel={inNav ? vim.sectionLabels[0] : vim.labels[0]}
            closeWarning={closeWarning}
            filterShown={filterShown}
          />
        )}
        {vimNav && vim.helpOpen && (
          <KeysHelp
            fixed
            columns={2}
            rows={inNav
              ? [
                ...settingsNavCommandsInOrder().map((command) => ({ keys: vimKeyCapsAll(navVimKeymap, command).join('  '), what: settingsCommandLabel(command) })),
                ...(vim.sectionLabels[0] ? [{ keys: vim.sectionLabels.join(' '), what: 'Into a section by its letter' }] : []),
                { keys: 'Esc', what: 'Close' },
              ]
              : [
                ...settingsCommandsInOrder().map((command) => ({ keys: vimKeyCapsAll(settingsVimKeymap, command).join('  '), what: settingsCommandLabel(command) })),
                ...(vim.labels[0] ? [{ keys: `${vim.labels[0]}…`, what: 'Go to a setting by its label' }] : []),
                { keys: 'Esc', what: 'Back to the sections' },
              ]}
            onClose={() => vim.setHelpOpen(false)}
          />
        )}

        {/* Footer */}
        <div className="flex justify-end gap-2 px-6 py-4 border-t border-border">
          <Button variant="ghost"
            onClick={handleCancel}
          >
            Cancel
          </Button>
          <Button variant="primary"
            onClick={handleSave}
          >
            Save
          </Button>
        </div>
        {vimNav && <VimFormLabels form={form} labels={vim.labels} mode={vim.mode} pending={vim.pending} />}
      </div>
      </VimFormContext.Provider>

      <ConfirmDialog
        open={syncRestartConfirmOpen}
        title="Restart Cloud Sync setup?"
        message="This turns off Cloud Sync on this device and forgets the selected sync folder. Your local data and files already in the sync folder are left untouched."
        confirmLabel="Restart setup"
        onConfirm={restartSyncSetup}
        onCancel={() => setSyncRestartConfirmOpen(false)}
      />

      <ConfirmDialog
        open={edgeImportConfirmOpen}
        title="Import passwords from Microsoft Edge?"
        message={`Vimperium will use the operating system to unlock ${edgeDirectPasswordCount || 'the detected'} compatible Edge passwords and copy them into ${profileNameForPartition(passwordPartition)}. Microsoft Edge will not be changed.${edgeAppBoundPasswordCount ? ` The remaining ${edgeAppBoundPasswordCount} must be exported by Edge.` : ''}`}
        confirmLabel="Import passwords"
        tone="primary"
        onConfirm={handleImportEdgePasswords}
        onCancel={() => setEdgeImportConfirmOpen(false)}
      />

      <ConfirmDialog
        open={passwordClearConfirmOpen}
        title="Remove all saved passwords?"
        message={`This permanently removes every saved website password from ${profileNameForPartition(passwordPartition)}. Other browser profiles are not affected.`}
        confirmLabel="Remove all passwords"
        onConfirm={handleClearPasswords}
        onCancel={() => setPasswordClearConfirmOpen(false)}
      />

      <ConfirmDialog
        open={passkeyToRemove !== null}
        title="Remove this passkey?"
        message={passkeyToRemove
          ? `Vimperium will no longer sign in to ${passkeyToRemove.rpId} as ${passkeyToRemove.userName || passkeyToRemove.userDisplayName || 'this account'} with Touch ID. The site keeps it listed until you remove it in the site's security settings too.`
          : ''}
        confirmLabel="Remove passkey"
        onConfirm={handleRemovePasskey}
        onCancel={() => setPasskeyToRemove(null)}
      />

      <ConfirmDialog
        open={wipeConfirmOpen}
        title="Wipe all Vimperium data?"
        message="This will permanently delete every workspace, tab, bookmark, cookie, login session, cache, setting, and keybinding, then relaunch the app. This cannot be undone."
        confirmLabel="Wipe everything"
        onConfirm={handleWipeAllData}
        onCancel={() => setWipeConfirmOpen(false)}
      />
    </DetachedWindow>
  )
}

/** A name in About's text that opens its page: a button, so Vim's keys reach
 *  it as they do any control (its label presses it, as Enter does). */
function AboutLink({ item, url, onOpen, children }: {
  /** Its data-vim-item. */
  item: string
  url: string
  onOpen: (url: string) => void
  children: React.ReactNode
}) {
  return (
    <LinkButton data-vim-item={item} onClick={() => onOpen(url)} title={url}>
      {children}
    </LinkButton>
  )
}

/** Settings' hint bar in Vim mode, above the footer: the keys for where
 *  the cursor is, the filter's results, an open list, or what closing would
 *  throw away. All of Settings' keys are ?'s table (KeysHelp), not here. */
function SettingsHintBar({ form, keymap, inNav, mode, firstLabel, closeWarning, filterShown }: {
  form: VimFormController
  keymap: VimKeymap | null
  /** The section list has the keys, not a section. */
  inNav: boolean
  mode: VimMode
  /** The first control's label, as an example of them. */
  firstLabel?: string
  closeWarning: boolean
  filterShown: boolean
}) {
  const { overlayOpen } = useVimFormSnapshot(form)
  const caps = (...commands: string[]): string[] => vimKeyCaps(keymap, ...commands)
  const bar = (children: React.ReactNode) => <HintBar wrap className="min-h-10">{children}</HintBar>

  // INSERT: Ctrl+C leaves the field; Esc steps back out from it as from
  // COMMAND — the filter's results, else back to the section list, else
  // closing, which asks first with unsaved changes.
  if (mode === 'insert') {
    return bar(
      <>
        {filterShown && (
          <>
            <Hint label="Navigate" keys={['↓', '↑']} />
            <Hint label="Go" keys={['Enter']} />
          </>
        )}
        <Hint label="Command mode" keys={[LEAVE_INSERT_CAP]} />
        <Hint label={filterShown ? 'Clear' : inNav ? 'Close' : 'Sections'} keys={['Esc']} />
      </>,
    )
  }
  if (closeWarning) {
    return bar(
      <>
        <span className="text-foreground">There are unsaved changes.</span>
        <Hint label="Save" keys={caps('save')} />
        <Hint label="Close without saving" keys={['Esc', ...caps('discard')]} />
      </>,
    )
  }
  if (filterShown) {
    return bar(
      <>
        <Hint label="Navigate" keys={caps('cursor-down', 'cursor-up')} />
        <Hint label="Go" keys={caps('activate')} />
        <Hint label="Type" keys={caps('insert-mode')} />
        <Hint label="Clear" keys={['Esc']} />
      </>,
    )
  }
  if (overlayOpen) {
    return bar(
      <>
        <Hint label="Navigate" keys={caps('cursor-down', 'cursor-up')} />
        <Hint label="Pick" keys={caps('activate')} />
        <Hint label="Close" keys={['Esc']} />
      </>,
    )
  }
  if (inNav) {
    return bar(
      <>
        <Hint label="Section" keys={caps('section-next', 'section-prev')} />
        <Hint label="Into it" keys={caps('section-open')} />
        {firstLabel && <Hint label="Go to" keys={[firstLabel]} />}
        <Hint label="Find" keys={caps('filter')} />
        <Hint label="Save" keys={caps('save')} />
        <Hint label="Close" keys={['Esc']} />
        <Hint label="Keys" keys={caps('help')} />
      </>,
    )
  }
  return bar(
    <>
      <Hint label="Scroll" keys={caps('scroll-down', 'scroll-up')} />
      <Hint label="Navigate" keys={caps('cursor-down', 'cursor-up')} />
      <Hint label="Section" keys={caps('section-next', 'section-prev')} />
      <VimFormCursorHints form={form} keymap={keymap} rowHints={PASSWORD_ROW_HINTS} />
      {firstLabel && <Hint label="Go to" keys={[`${firstLabel}…`]} />}
      <Hint label="Find" keys={caps('filter')} />
      <Hint label="Save" keys={caps('save')} />
      <Hint label="Sections" keys={['Esc']} />
      <Hint label="Keys" keys={caps('help')} />
    </>,
  )
}
