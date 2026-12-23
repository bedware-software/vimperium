// Dark pages' controls, shared by the address bar's popover
// (DarkPagesButton) and Settings → Dark pages (DarkPagesSettings): the
// Off / On / With-theme switch and the comfort sliders (every page's, or a
// site's own).
// The hex colours in DarkPagePreview are the sample page's own, as a site
// would have them — not the app's, so not tokens.

import type { ReactNode } from 'react'
import { RotateCcw } from 'lucide-react'
import { cn } from '../lib/utils'
import { darkPagesActions, useDarkPages } from '../lib/dark-pages'
import { COMFORT_KEYS, DARK_PAGES_LIMITS, comfortAt, comfortFilter, siteLabel, type ComfortKey, type DarkPagesMode } from '../../../shared/dark-pages'
import { Button, Kbd, Segmented, Slider } from '@bedware/ui'

const isMac = typeof navigator !== 'undefined' && navigator.platform.includes('Mac')

/** An accelerator as key caps: `Alt+Shift+D` → ⌥ ⇧ D on a Mac. */
export function acceleratorCaps(accelerator: string): string[] {
  return accelerator
    .split('+')
    .filter(Boolean)
    .map((part) =>
      part === 'CmdOrCtrl' ? (isMac ? '⌘' : 'Ctrl')
        : part === 'Shift' ? (isMac ? '⇧' : 'Shift')
          : part === 'Alt' ? (isMac ? '⌥' : 'Alt')
            : part)
}

export const MODES: { id: DarkPagesMode; label: string; short: string; hint: string }[] = [
  { id: 'off', label: 'Off', short: 'Off', hint: 'Pages look as their sites made them (sites you made always dark aside).' },
  { id: 'on', label: 'On', short: 'On', hint: 'Every page is dark (sites you made never dark aside).' },
  { id: 'theme', label: "With Vimperium's theme", short: 'Auto', hint: "Pages are dark while Vimperium's own theme is — Settings → Appearance; under System, as the OS switches." },
]

/** Off / On / With Vimperium's theme. `compact`: the short names on the
 *  small track, for the popover. `vimItem`: its id for Vim's form keys (Settings). */
export function DarkPagesModeSwitch({ compact = false, className, vimItem }: { compact?: boolean; className?: string; vimItem?: string }) {
  const { config } = useDarkPages()
  return (
    <Segmented
      label="Dark pages"
      size={compact ? 'sm' : 'md'}
      data-vim-item={vimItem}
      className={className}
      value={config.mode}
      options={MODES.map((m) => ({ value: m.id, label: compact ? m.short : m.label, title: m.hint }))}
      onChange={(mode) => darkPagesActions.set({ mode })}
    />
  )
}

const SLIDERS: { key: ComfortKey; label: string; letter: string; hint: string }[] = [
  { key: 'brightness', label: 'Brightness', letter: 'b', hint: 'How bright dark pages are, text and pictures alike' },
  { key: 'contrast', label: 'Contrast', letter: 'c', hint: 'Lower softens white text on black' },
  { key: 'warmth', label: 'Warmth', letter: 'w', hint: 'A warm, sepia tint — easier on the eyes at night' },
  { key: 'mono', label: 'Mono', letter: 'm', hint: 'Takes the colour out, up to shades of grey' },
]

/** The letter that picks each comfort slider in the popover. */
export const COMFORT_LETTERS: Record<string, ComfortKey> = Object.fromEntries(SLIDERS.map((s) => [s.letter, s.key]))

/** Brightness, contrast, warmth and mono of dark pages: live as they move.
 *  With `site`, they're that site's own — a slider it hasn't set shows the
 *  one for every page, and its tick marks where that is; without, they're
 *  the ones for every page. Double-click a slider to put it back. `letters`:
 *  each wears the key that picks it (the popover). `vimItems`: each control
 *  has its id for Vim's form keys (Settings), dark:brightness and so on. */
export function ComfortSliders({ compact = false, disabled = false, vimItems = false, letters = false, site = null }: {
  compact?: boolean
  disabled?: boolean
  vimItems?: boolean
  letters?: boolean
  site?: { key: string; url: string } | null
}) {
  const { config } = useDarkPages()
  const values = site ? comfortAt(config, site.url) : config
  const own = site ? config.siteComfort[site.key] ?? {} : null
  const atRest = SLIDERS.every(({ key }) => config[key] === DARK_PAGES_LIMITS[key].default)
  return (
    <div className={cn('flex flex-col', compact ? 'gap-1.5' : 'gap-3')}>
      {SLIDERS.map(({ key, label, letter, hint }) => {
        const { min, max, default: rest } = DARK_PAGES_LIMITS[key]
        const value = values[key]
        const isOwn = own ? own[key] !== undefined : false
        const back = site ? config[key] : rest
        return (
          <label
            key={key}
            className="flex items-center gap-3"
            title={site
              ? `${hint}. ${isOwn ? `${siteLabel(site.key)}: its own — double-click to use the one for every page (${back}%)` : 'As on every page — move it to give this site its own'}.`
              : `${hint}. Double-click to reset.`}
          >
            <span className={cn('flex shrink-0 items-center gap-1.5 text-muted-foreground', compact ? 'w-[84px] text-[11px]' : 'w-24 text-xs')}>
              {letters && <Kbd>{letter}</Kbd>}
              {label}
            </span>
            <Slider
              data-vim-item={vimItems ? `dark:${key}` : undefined}
              data-comfort={key}
              label={label}
              boxClassName="min-w-0 flex-1"
              min={min}
              max={max}
              value={value}
              mark={back}
              disabled={disabled}
              onChange={(v) => (site ? darkPagesActions.setSiteComfort(site.key, { [key]: v }) : darkPagesActions.set({ [key]: v }))}
              onDoubleClick={() => (site ? darkPagesActions.setSiteComfort(site.key, { [key]: null }) : darkPagesActions.set({ [key]: rest }))}
            />
            <span
              className={cn(
                'shrink-0 text-right tabular-nums',
                compact ? 'w-9 text-[11px]' : 'w-10 text-xs',
                site && !isOwn ? 'text-muted-foreground' : 'text-foreground',
                isOwn && 'font-semibold text-ink',
              )}
            >
              {value}%
            </span>
          </label>
        )
      })}
      {!compact && (
        <div className="flex justify-end">
          <Button
            variant="ghost"
            icon={<RotateCcw size={12} />}
            data-vim-item={vimItems ? 'dark:reset' : undefined}
            disabled={atRest || disabled}
            onClick={() => darkPagesActions.set(Object.fromEntries(COMFORT_KEYS.map((k) => [k, DARK_PAGES_LIMITS[k].default])))}
          >
            Reset
          </Button>
        </div>
      )}
    </div>
  )
}

/** A miniature web page as Dark pages draws one — its look darkened the
 *  Chromium way, then the comfort filter over it, live — to judge the
 *  sliders by when no page is in sight. */
export function DarkPagePreview({ className, children }: { className?: string; children?: ReactNode }) {
  const { config } = useDarkPages()
  const filter = comfortFilter(config) || 'none'
  return (
    <div
      aria-hidden="true"
      className={cn('overflow-hidden rounded-lg border border-border shadow-sm select-none', className)}
      style={{ filter, background: '#121212', transition: 'filter 120ms linear' }}
    >
      {/* The site's header, kept as the site coloured it. */}
      <div className="flex h-7 items-center gap-2 px-3" style={{ background: '#1a4f9c' }}>
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: '#ffffff' }} />
        <span className="h-1.5 w-16 rounded-full" style={{ background: '#e8eefb' }} />
        <span className="ml-auto h-4 w-12 rounded" style={{ background: '#2f6bd1' }} />
      </div>
      <div className="flex gap-3 p-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="h-2.5 w-3/4 rounded-full" style={{ background: '#f2f2f2' }} />
          <span className="h-1.5 w-full rounded-full" style={{ background: '#c9c9c9' }} />
          <span className="h-1.5 w-11/12 rounded-full" style={{ background: '#c9c9c9' }} />
          <span className="h-1.5 w-4/5 rounded-full" style={{ background: '#c9c9c9' }} />
          <span className="h-1.5 w-1/2 rounded-full" style={{ background: '#8ab4f8' }} />
          <div className="mt-1 rounded-md p-2" style={{ background: '#1f2021', border: '1px solid #333536' }}>
            <span className="block h-1.5 w-2/3 rounded-full" style={{ background: '#b9b9b9' }} />
            <span className="mt-1.5 block h-1.5 w-1/2 rounded-full" style={{ background: '#9a9a9a' }} />
          </div>
        </div>
        {/* A photo: pictures keep their colours. */}
        <div
          className="h-[74px] w-[92px] shrink-0 rounded-md"
          style={{ background: 'linear-gradient(160deg, #6fb6ff 0%, #9fd0ff 45%, #f4c06a 46%, #e59a3c 60%, #3f7d3a 61%, #2c5e2a 100%)' }}
        />
      </div>
      {children}
    </div>
  )
}
