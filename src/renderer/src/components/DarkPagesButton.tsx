// The address bar's moon: whether the page is dark (filled, pressed) or not
// (outlined), and a square in the corner saying the same in colour — green
// dark, red not; a page that's to be dark and stayed light is not, one dark by
// its own colours is. A click opens the Dark pages popover over the page: All
// pages (the switch and the sliders for every page) or This site (its rule
// and its own sliders, over the ones for every page). The shortcuts toggle
// without it. Vim's oD opens it from the keys; in it each thing has its key,
// on it: Tab — all pages / this site, d / D — the rule's next / previous
// choice, b c w m — a slider, h / l (or ←/→) move it (H / L by one),
// j / k (or ↓/↑) go from control to control, r — reset (forget the site),
// s — Settings, Enter or Space presses, Esc closes.

import { useEffect, useRef, useState } from 'react'
import { log } from '../lib/log'
import { Moon, RotateCcw, Settings2 } from 'lucide-react'
import { DetachedWindow, type PopupPlacement } from './DetachedWindow'
import { HEADER_HINT_LEFT, useHeaderHint } from './HeaderHint'
import { COMFORT_LETTERS, ComfortSliders, DarkPagesModeSwitch, MODES } from './DarkPagesControls'
import { darkPagesActions, pageLook, useDarkPages } from '../lib/dark-pages'
import { isInternalUrl } from '../lib/internal-pages'
import { COMFORT_KEYS, DARK_PAGES_LIMITS, darkPagesApplies, darkPagesGloballyOn, siteLabel, LOCAL_FILES_SITE } from '../../../shared/dark-pages'
import { Button, Dot, GroupTitle, Hint, HintBar, IconButton, Kbd, Segmented } from '@bedware/ui'

const WIDTH = 460
const HEIGHT = 326
// A click on the moon right after the popover lost the focus to it is the
// click that closed it, not one to open it again.
const REOPEN_GUARD_MS = 250
// How far h/l move a comfort slider, in its percent.
const SLIDER_STEP = 5

export function DarkPagesButton({ tabId, url, onOpenSettings }: { tabId: string | null; url: string; onOpenSettings: () => void }) {
  const dp = useDarkPages()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const [placement, setPlacement] = useState<PopupPlacement | null>(null)
  // Opened from the keys: its first control takes the focus.
  const [byKeys, setByKeys] = useState(false)
  const closedAt = useRef(0)

  const shown = !!url && !isInternalUrl(url) && darkPagesApplies(url)
  // The page went somewhere the moon isn't for: the popover goes too.
  useEffect(() => { if (!shown) setPlacement(null) }, [shown])

  const placementBelow = (): PopupPlacement | null => {
    const r = buttonRef.current?.getBoundingClientRect()
    if (!r) return null
    return {
      left: Math.max(8, Math.round(Math.min(r.right + 8, window.innerWidth - 8) - WIDTH)),
      top: Math.round(r.bottom + 10),
    }
  }

  // Vim's oD (App.tsx sends the event): opened, or left open, from the keys.
  const openByKeysRef = useRef<() => void>(() => {})
  openByKeysRef.current = () => {
    if (!shown) {
      log.info('dark-pages-menu: no Dark pages for this page')
      return
    }
    const spot = placement ?? placementBelow()
    if (!spot) return
    setByKeys(true)
    setPlacement(spot)
  }
  useEffect(() => {
    const onOpen = (): void => openByKeysRef.current()
    window.addEventListener('vimperium-open-dark-pages-menu', onOpen)
    return () => window.removeEventListener('vimperium-open-dark-pages-menu', onOpen)
  }, [])
  // Its key (oD), while the keys' help is open.
  const hint = useHeaderHint('dark-pages-menu', shown, HEADER_HINT_LEFT)

  if (!shown) return null

  const look = pageLook(dp, url)
  const globallyOn = darkPagesGloballyOn(dp.config, dp.appDark)
  const where = look.site && look.site !== LOCAL_FILES_SITE ? look.site : 'this page'
  const stillLight = look.dark && !!tabId && dp.stillLight.includes(tabId)
  const ownDark = !!tabId && dp.ownDark.includes(tabId)
  const isDark = ownDark || (look.dark && !stillLight)
  const title = stillLight
    ? `Dark pages: ${where} is to be dark, but stays light. Click for options`
    : ownDark
    ? `Dark pages: ${where} is dark by itself. Click for options`
    : look.dark
    ? `Dark pages: ${where} is dark${look.rule ? ' (your rule)' : ''}. Click for options`
    : `Dark pages: ${where} isn't darkened${look.rule ? ' (your rule)' : globallyOn ? '' : ' — Dark pages are off'}. Click for options`

  // A click with no press behind it (detail 0) came from the keys — a ;
  // label — and opens it as oD does.
  const toggleOpen = (byKeyboard: boolean): void => {
    if (placement) {
      setPlacement(null)
      return
    }
    if (Date.now() - closedAt.current < REOPEN_GUARD_MS) return
    const spot = placementBelow()
    if (!spot) return
    setByKeys(byKeyboard)
    setPlacement(spot)
  }

  return (
    <>
      <IconButton
        bare
        ref={buttonRef}
        size={24}
        onClick={(e) => toggleOpen(e.detail === 0)}
        title={title}
        label="Dark pages"
        // Only while its popover is open: the bare button's pressed underline
        // read as a stray strip, and the corner dot already says dark or not.
        pressed={placement !== null}
        className="mr-1"
      >
        {hint}
        <Moon
          size={13}
          strokeWidth={isDark ? 2.2 : 2}
          fill={isDark ? 'currentColor' : 'none'}
          className="transition-all duration-200"
        />
        <Dot size="md" tone={isDark ? 'success' : 'error'} className="absolute right-[3px] bottom-[3px]" />
      </IconButton>
      {placement && (
        <DarkPagesPopover
          url={url}
          stillLight={stillLight}
          ownDark={ownDark}
          placement={placement}
          byKeys={byKeys}
          onClose={() => {
            closedAt.current = Date.now()
            setPlacement(null)
          }}
          onOpenSettings={() => {
            setPlacement(null)
            onOpenSettings()
          }}
        />
      )}
    </>
  )
}

/** The controls the keys go between, in the order they're laid out. */
function popoverControls(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('button, input')].filter((el) => !el.matches(':disabled'))
}

type Scope = 'everywhere' | 'site'
const SCOPE_KEY = 'vimperium-dark-pages-scope'
type SiteChoice = 'follow' | 'dark' | 'light'
const SITE_CHOICES: { value: SiteChoice; label: string }[] = [
  { value: 'follow', label: 'Inherit' },
  { value: 'dark', label: 'Always dark' },
  { value: 'light', label: 'Never dark' },
]

function storedScope(): Scope {
  try { return localStorage.getItem(SCOPE_KEY) === 'everywhere' ? 'everywhere' : 'site' } catch { return 'site' }
}

/** What the popover's own keys do — see the top of the file. */
interface PopoverKeys {
  scope: () => void
  rule: (dir: 1 | -1) => void
  reset: () => void
  settings: () => void
}

/** j/k, h/l and the letters in the popover (see the top of the file).
 *  Elements are of the popup's own window, so they go by tag and role, not
 *  instanceof. */
function onPopoverKey(e: KeyboardEvent, doc: Document, keys: PopoverKeys): void {
  if (e.metaKey || e.ctrlKey || e.altKey) return
  if (e.key === 'Tab') {
    e.preventDefault()
    keys.scope()
    return
  }
  const letter = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : null
  const focused = doc.activeElement as HTMLElement | null
  if (letter === 'd') {
    e.preventDefault()
    keys.rule(e.shiftKey ? -1 : 1)
    return
  }
  if (letter && !e.shiftKey && COMFORT_LETTERS[letter]) {
    e.preventDefault()
    doc.querySelector<HTMLElement>(`[data-comfort="${COMFORT_LETTERS[letter]}"]`)?.focus()
    return
  }
  if (letter === 'r' && !e.shiftKey) {
    e.preventDefault()
    keys.reset()
    return
  }
  if (letter === 's' && !e.shiftKey) {
    e.preventDefault()
    keys.settings()
    return
  }
  const move = letter && 'jkhl'.includes(letter) ? letter : e.key
  const controls = popoverControls(doc)
  if (move === 'j' || move === 'k' || move === 'ArrowDown' || move === 'ArrowUp') {
    if (controls.length === 0) return
    e.preventDefault()
    const at = focused ? controls.indexOf(focused) : -1
    const step = move === 'j' || move === 'ArrowDown' ? 1 : -1
    const next = at === -1 ? (step === 1 ? 0 : controls.length - 1) : Math.max(0, Math.min(controls.length - 1, at + step))
    controls[next].focus()
    return
  }
  if (move !== 'h' && move !== 'l' && move !== 'ArrowLeft' && move !== 'ArrowRight') return
  if (!focused) return
  const dir = move === 'l' || move === 'ArrowRight' ? 1 : -1
  if (focused.tagName === 'INPUT' && (focused as HTMLInputElement).type === 'range') {
    e.preventDefault()
    const input = focused as HTMLInputElement
    // H / L: a step of one, for the last touch.
    const steps = e.shiftKey ? 1 : SLIDER_STEP
    for (let i = 0; i < steps; i++) {
      if (dir === 1) input.stepUp()
      else input.stepDown()
    }
    // React hears a slider move as its input event.
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return
  }
  if (focused.getAttribute('role') === 'radio') {
    const group = focused.closest('[role="radiogroup"]')
    const radios = group ? [...group.querySelectorAll<HTMLElement>('[role="radio"]')] : []
    const next = radios[radios.indexOf(focused) + dir]
    if (!next) return
    e.preventDefault()
    next.focus()
    next.click()
  }
}

/** A step along a list of choices, round. */
function stepAround<T>(list: readonly T[], at: T, dir: 1 | -1): T {
  const i = list.indexOf(at)
  return list[(i + dir + list.length) % list.length]
}

function DarkPagesPopover({ url, stillLight, ownDark, placement, byKeys, onClose, onOpenSettings }: {
  url: string
  /** To be dark, but on screen light. */
  stillLight: boolean
  /** Dark by its own colours: a rule can't make it light. */
  ownDark: boolean
  placement: PopupPlacement
  /** Opened from the keys: the first control takes the focus. */
  byKeys: boolean
  onClose: () => void
  onOpenSettings: () => void
}) {
  const dp = useDarkPages()
  const [popup, setPopup] = useState<Window | null>(null)
  const look = pageLook(dp, url)
  const [scopeWanted, setScopeWanted] = useState<Scope>(storedScope)
  const scope: Scope = look.site ? scopeWanted : 'everywhere'
  const globallyOn = darkPagesGloballyOn(dp.config, dp.appDark)
  const own = look.comfortSite ? dp.config.siteComfort[look.comfortSite] : undefined
  const siteChoice: SiteChoice = look.rule ?? 'follow'
  // A rule set on a parent domain (github.com for gist.github.com) is the
  // one the switch changes.
  const ruleSite = look.ruleSite ?? look.site

  const pickScope = (next: Scope): void => {
    setScopeWanted(next)
    try { localStorage.setItem(SCOPE_KEY, next) } catch { /* not kept */ }
  }
  const pickSiteChoice = (choice: SiteChoice): void => {
    if (ruleSite) darkPagesActions.setSite(ruleSite, choice === 'follow' ? null : choice)
  }
  const reset = (): void => {
    if (scope === 'site') {
      if (look.ruleSite) darkPagesActions.setSite(look.ruleSite, null)
      if (look.comfortSite && own) darkPagesActions.setSiteComfort(look.comfortSite, null)
    } else {
      darkPagesActions.set(Object.fromEntries(COMFORT_KEYS.map((k) => [k, DARK_PAGES_LIMITS[k].default])))
    }
  }
  const siteHasOwn = !!look.ruleSite || !!own
  const everywhereAtRest = COMFORT_KEYS.every((k) => dp.config[k] === DARK_PAGES_LIMITS[k].default)
  const canReset = scope === 'site' ? siteHasOwn : !everywhereAtRest

  const keysRef = useRef<PopoverKeys>({ scope: () => {}, rule: () => {}, reset: () => {}, settings: () => {} })
  keysRef.current = {
    scope: () => { if (look.site) pickScope(scope === 'site' ? 'everywhere' : 'site') },
    rule: (dir) => {
      if (scope === 'site') pickSiteChoice(stepAround(SITE_CHOICES.map((c) => c.value), siteChoice, dir))
      else darkPagesActions.set({ mode: stepAround(MODES.map((m) => m.id), dp.config.mode, dir) })
    },
    reset,
    settings: onOpenSettings,
  }

  useEffect(() => {
    if (!popup) return
    const doc = popup.document
    const onKey = (e: KeyboardEvent): void => onPopoverKey(e, doc, keysRef.current)
    doc.addEventListener('keydown', onKey)
    return () => doc.removeEventListener('keydown', onKey)
  }, [popup])
  // From the keys, the rule's current choice takes the focus once the popup
  // has painted.
  useEffect(() => {
    if (!popup || !byKeys) return
    const id = popup.requestAnimationFrame(() => {
      const doc = popup.document
      const current = doc.querySelector<HTMLElement>('[data-rule] [role="radio"][aria-checked="true"]')
      ;(current ?? popoverControls(doc)[0])?.focus()
    })
    return () => popup.cancelAnimationFrame(id)
  }, [popup, byKeys])

  const siteName = look.site ? siteLabel(look.site) : ''
  // Asked for a dark theme, the page shows its own; not asked, it's dark all the same.
  const ownNote = look.dark ? 'this page has its own dark theme' : 'this page is dark by its own design'
  const pageState = ownDark ? ownNote : stillLight ? 'to be dark, but it stays light' : look.dark ? (look.repaint ? 'dark' : 'in its own dark theme, if it has one') : 'not dark'
  const status = scope === 'site'
    ? look.rule
      ? `${look.rule === 'dark' ? 'Always dark' : 'Never dark'}${look.ruleSite !== look.site ? ` — the rule of ${look.ruleSite}` : ''}${ownDark ? ` — ${ownNote}` : stillLight ? ', but it stays light' : ''}`
      : `Inherits All pages: ${pageState}`
    : dp.config.mode === 'theme'
      ? `With Vimperium's theme — ${globallyOn ? 'dark now' : 'light now'}`
      : globallyOn ? 'Every page is dark, but for its own rules' : 'Pages as their sites made them'
  const everywhereStatus = ownDark && scope === 'everywhere' ? `${status}. ${ownNote[0].toUpperCase()}${ownNote.slice(1)}` : status
  const comfortNote = scope === 'site'
    ? own
      ? `${siteLabel(look.comfortSite ?? '')}: its own, the rest as on all pages`
      : `Inherited from All pages — move one to keep it for ${look.site === LOCAL_FILES_SITE ? 'local files' : 'this site'}`
    : 'For every page, but where a site has its own'

  return (
    <DetachedWindow
      open
      title="Dark pages"
      width={WIDTH}
      height={HEIGHT}
      resizable={false}
      closeOnBlur
      placement={placement}
      onClose={onClose}
      onWindowChange={setPopup}
    >
      <div data-key-ring className="flex h-full flex-col overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground">
        <div className="flex items-center gap-2 px-3.5 pt-3 pb-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/15 text-ink">
            <Moon size={14} fill="currentColor" />
          </span>
          <span className="text-sm font-semibold text-foreground">Dark pages</span>
          {look.site && (
            <span className="ml-auto flex items-center gap-1.5">
              <Kbd>Tab</Kbd>
              <Segmented
                size="sm"
                label="Settings for"
                value={scope}
                onChange={pickScope}
                options={[
                  { value: 'everywhere', label: 'All pages', title: 'The rule and sliders for every page' },
                  { value: 'site', label: look.site === LOCAL_FILES_SITE ? siteName : 'This site', title: `What ${siteName} does its own way` },
                ]}
              />
            </span>
          )}
        </div>

        <div data-rule className="bg-secondary/60 px-3.5 py-2">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">{scope === 'site' ? siteName : 'All pages'}</div>
            <Kbd>d</Kbd>
            {scope === 'site' ? (
              <Segmented
                size="sm"
                label={`Dark on ${siteName}`}
                value={siteChoice}
                onChange={pickSiteChoice}
                options={SITE_CHOICES.map((c) => ({
                  value: c.value,
                  label: c.label,
                  title: c.value === 'follow' ? 'Whatever All pages say' : c.value === 'dark' ? `${siteName}: always dark` : `${siteName}: never darkened`,
                }))}
              />
            ) : (
              <DarkPagesModeSwitch compact />
            )}
          </div>
          <div className="mt-1 text-[11px] leading-snug text-muted-foreground">{everywhereStatus}</div>
        </div>

        <div className="flex-1 px-3.5 pt-2 pb-2">
          <div className="mb-1 flex items-baseline gap-2">
            <GroupTitle className="mb-0">Comfort</GroupTitle>
            <span className="min-w-0 truncate text-[11px] text-muted-foreground" title={comfortNote}>{comfortNote}</span>
          </div>
          <ComfortSliders
            compact
            letters
            site={scope === 'site' && look.comfortSite ? { key: look.comfortSite, url } : null}
          />
        </div>

        <HintBar className="justify-between gap-x-3 px-3.5">
          <span className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              icon={<RotateCcw size={12} />}
              keys={['r']}
              disabled={!canReset}
              onClick={reset}
              title={scope === 'site' ? `Forget what ${siteName} does its own way` : 'Sliders back to where they start'}
            >
              {scope === 'site' ? 'Forget site' : 'Reset'}
            </Button>
            <Button variant="ghost" size="sm" icon={<Settings2 size={12} />} keys={['s']} onClick={onOpenSettings}>
              Settings
            </Button>
          </span>
          <Hint label="Close" keys={['Esc']} />
        </HintBar>
      </div>
    </DetachedWindow>
  )
}
