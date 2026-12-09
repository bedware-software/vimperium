// What the pages that list rows in the page area share — a group's page,
// Search Everything — so they look and move alike: the page itself scrolls,
// its bar at the window's right edge and its room always kept (no row or
// header shifts as the bar comes and goes); the header stays put at the
// top, the rows passing under it — a title's row, a status line, then a row
// of the page's controls with the columns' switch at its end, all the list's width
// (ColumnsSwitch.tsx' pageWidthClass), so their edges are in one line. And
// the rows' icons: one colour each, the list's icons together running
// through the mode's colours from the first row to the last — the ones the
// light round the address bar's edge has.

import type { ComponentType, CSSProperties, ReactNode } from 'react'
import { pageWidthClass, type Columns } from './ColumnsSwitch'
import type { VimMode } from '../lib/vim-mode'
import { cn } from '../lib/utils'
import { Kbd, Segmented, Switch } from '@bedware/ui'
import { ArrowDownWideNarrow, ArrowUpNarrowWide } from 'lucide-react'

/** The page's root: the scroller. */
export const LIST_PAGE_ROOT = 'absolute inset-0 z-50 overflow-y-auto [scrollbar-gutter:stable] bg-background text-foreground select-none'

/** On a row: scrolled to by the keys, it stops clear of the header it would
 *  otherwise sit under (the header's height, and a little air). */
export const LIST_ROW_SCROLL = 'scroll-mb-4 scroll-mt-[9.375rem]'

/** The list's box under the header: the page's width, the same padding
 *  above and below; a grid in two columns, or in as many as fit. */
export function listBoxClass(columns: Columns, grid = true, many = false): string {
  return cn(
    'mx-auto w-full px-4 py-4',
    pageWidthClass(columns),
    grid && columns === 2 && 'grid content-start gap-x-2',
    // `many`: as many columns as fit, all one width — short rows fill the
    // page (ColumnsSwitch.tsx).
    grid && columns === 2 && (many ? 'grid-cols-[repeat(auto-fill,minmax(16rem,1fr))]' : 'grid-cols-2'),
  )
}

/** How many columns a list's box (listBoxClass) lays its rows in now. */
export function listColumnCount(box: Element | null): number {
  if (!box) return 1
  const style = getComputedStyle(box)
  if (style.display !== 'grid') return 1
  return Math.max(1, style.gridTemplateColumns.split(' ').filter(Boolean).length)
}

/** The header, one height on every page — Open Link, Search Everything,
 *  a group's — so moving between them nothing jumps: an icon and a heading,
 *  then the status line (always there, kept even while empty), then the
 *  page's controls. Above the rows' labels (z-10), which pass under it too. */
export function ListPageHeader({ columns, icon: Icon, heading, status, children }: {
  columns: Columns
  icon: ComponentType<{ size?: number; className?: string }>
  heading: string
  /** The status line: what's being opened, what's open, which group. */
  status?: ReactNode
  children: ReactNode
}) {
  const width = pageWidthClass(columns)
  return (
    <div className="sticky top-0 z-20 border-b border-border bg-background">
      <div className={cn('mx-auto mt-5 mb-0.5 flex h-8 w-full min-w-0 items-center gap-3 px-4', width)}>
        <Icon size={18} className="shrink-0 text-ink" />
        <h1 className="min-w-0 truncate text-lg font-semibold tracking-tight">{heading}</h1>
      </div>
      <div className={cn('mx-auto mb-3 flex h-6 w-full min-w-0 items-center gap-2 overflow-hidden whitespace-nowrap px-4 text-sm text-muted-foreground', width)}>{status}</div>
      <div className={cn('mx-auto mb-4 flex h-8 w-full items-center gap-1.5 whitespace-nowrap px-4', width)}>{children}</div>
    </div>
  )
}

/** The scope switch of a page's controls row: this workspace (or profile)
 *  or every one. Tab flips it — the page's key, typed in the filter or out
 *  of it; the cap here only says so. */
export function PageScopeSwitch({ on, label, onToggle, title, className }: {
  /** On while the list is narrowed to where you are. */
  on: boolean
  label: string
  onToggle: () => void
  title?: string
  className?: string
}) {
  return (
    <label
      title={title}
      className={cn('flex h-7 shrink-0 items-center gap-1.5 px-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground', className)}
    >
      {label}
      <Switch size="xs" tabIndex={-1} checked={on} onChange={onToggle} label={label} />
      <span className="opacity-50">Tab</span>
    </label>
  )
}

/** Where `at` (0 at the list's first row, 1 at its last) falls in the
 *  mode's three colours. */
function gradientColour(mode: VimMode, at: number): string {
  const t = Math.min(1, Math.max(0, at))
  const [from, to, share] = t < 0.5 ? [1, 2, t * 2] : [2, 3, (t - 0.5) * 2]
  return `color-mix(in oklch, var(--vim-edge-${mode}-${to}) ${Math.round(share * 100)}%, var(--vim-edge-${mode}-${from}))`
}

/** A row's icon (a lucide one), in its place's colour of the mode's
 *  gradient: the icons down the list run from the first colour to the
 *  last. Its plain colour while Vim mode is off. `style` wins: an icon
 *  with a colour of its own (a group's) passes it. */
export function EntityIcon({ icon: Icon, mode, index, count, size = 16, className, style }: {
  icon: ComponentType<{ size?: number; className?: string; style?: CSSProperties }>
  mode: VimMode | null
  /** The row's place in its list, from 0, and how many rows there are. */
  index: number
  count: number
  size?: number
  className?: string
  style?: CSSProperties
}) {
  return (
    <Icon
      size={size}
      className={cn(!mode && 'text-muted-foreground/60', className)}
      style={{ ...(mode ? { color: gradientColour(mode, count > 1 ? index / (count - 1) : 0) } : null), ...style }}
    />
  )
}

/** A row's icon on a tile of its colour — a profile's (lib/profile-colour.ts)
 *  or a group's own; none, a plain muted one. The mode's gradient was a
 *  thin yellow line in light COMMAND, lost on white and on the yellow
 *  selected row. */
export function ColourTile({ icon: Icon, colour }: {
  icon: ComponentType<{ size?: number; strokeWidth?: number }>
  colour?: string
}) {
  return (
    <span
      data-group-container={colour ? '' : undefined}
      className={cn('flex size-6 items-center justify-center rounded-md', !colour && 'bg-muted text-muted-foreground')}
      style={colour ? { ['--gc' as string]: colour, backgroundColor: 'var(--gc-resolved)', color: 'var(--gc-text)' } : undefined}
    >
      <Icon size={14} strokeWidth={2.25} />
    </span>
  )
}

/** A page's sort — Downloads', the workspaces' order (lib/workspace-order.ts):
 *  every one reads alike. "Sort by" and its key, then the sorts; the one
 *  in use wears an arrow for its way. Clicking it turns it the other way,
 *  another switches to that one. `nextKey` / `reverseKey`: COMMAND's keys
 *  (s, S), shown only while they work. */
export function SortSwitch<K extends string>({ keys, labels, titles, sort, onPick, nextKey, reverseKey, label = 'Sort by', className }: {
  keys: readonly K[]
  labels: Record<K, string>
  titles?: Partial<Record<K, string>>
  sort: { key: K; dir: 'asc' | 'desc' }
  onPick: (key: K) => void
  nextKey?: string
  reverseKey?: string
  label?: string
  className?: string
}) {
  return (
    <span className={cn('flex shrink-0 items-center gap-2', className)}>
      <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        {label} {nextKey && <Kbd>{nextKey}</Kbd>}
      </span>
      <Segmented size="sm" tabbable={false}
        label={label}
        value={sort.key}
        onChange={onPick}
        options={keys.map((key) => {
          const active = sort.key === key
          const what = titles?.[key] ?? `Sort by ${labels[key].toLowerCase()}`
          return {
            value: key,
            label: (
              <>
                {labels[key]}
                {active && (sort.dir === 'desc' ? <ArrowDownWideNarrow size={13} /> : <ArrowUpNarrowWide size={13} />)}
              </>
            ),
            title: active
              ? `The other way${reverseKey ? ` (${reverseKey})` : ''}`
              : `${what}${nextKey ? ` (${nextKey} for the next)` : ''}`,
          }
        })}
      />
    </span>
  )
}
