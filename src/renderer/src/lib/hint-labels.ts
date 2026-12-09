// Vimium-style hints for Vim mode's lists: in COMMAND each row wears a
// label of one, two or three letters, as few as the rows allow — home-row
// letters first, and only letters the list's
// keymap leaves free, so a label never shadows a command — and typing it
// picks the row. The labels go into the keymap as `hint-<n>` commands, so
// the usual sequencer runs them (the first letter shows as pending until the
// second comes, however long after; Esc drops it) — in a popup, in the
// window, and in a tab's page, which runs the window's COMMAND keys itself.
//
// In the main window the Sidebar and the page in the page area (group page,
// Search Everything…) register their rows here with useHintTargets; App
// labels them (useHintKeymap) and runs the picked one. Each gets labels of
// its own: the Sidebar's as short as its rows allow, a page's behind its
// letter (a group's tabs gf, Open link's rows of, Search Everything's af),
// so a tab in both wears one label in each.
//
// A label says what it names where it can: drawn from the row's name —
// "work" w, "fun" f, "Ubuntu" ub, "Тестовое собеседование" ts — from the
// letters the keymap leaves free, else the next free label in reach order.
// A row keeps the label it had while its name still gives it.

import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { hintAlphabet, hintLabels, withHints } from '@bedware/ui/vim-form'
import { SEQUENCE_JOIN, type VimKeymap } from '../../../shared/vim-keys'

// The labels themselves — the letters, a row's label from its name, a popup's
// rows — are @bedware/ui's; the main window's registry below is the app's.
export { hintAlphabet, hintLabels, withHints, hintIndex, usePopupHints, type HintName } from '@bedware/ui/vim-form'

// Keys a page drawn in the page area keeps for itself ahead of the keymap
// (lib/vim-mode.ts usePageKeys' intercept — c on a group's page, w g t p on
// Search Everything): no label starts with one while the page is up, or
// typing the label would run the page's key instead.
const reservedKeys = new Map<object, readonly string[]>()
const reservedListeners = new Set<() => void>()
let reservedSnapshot = ''

function rebuildReserved(): void {
  const next = [...new Set([...reservedKeys.values()].flat())].sort().join('')
  if (next === reservedSnapshot) return
  reservedSnapshot = next
  reservedListeners.forEach((l) => l())
}

/** Keeps `keys` (single letters) out of the labels while the caller is
 *  mounted. */
export function useReservedHintKeys(keys: readonly string[]): void {
  const joined = keys.join('')
  useEffect(() => {
    if (!joined) return
    const token = {}
    reservedKeys.set(token, [...joined])
    rebuildReserved()
    return () => {
      reservedKeys.delete(token)
      rebuildReserved()
    }
  }, [joined])
}

// ── The main window's hint targets ──

/** Whose rows: the Sidebar's, or a page's — named by the letter its labels
 *  start with. */
export type HintSpace = 'sidebar' | `page:${string}`

/** A group's tabs (and the Bookshelf's rows). */
export const GROUP_PAGE_HINTS: HintSpace = 'page:g'
/** Open link's places. */
export const OPEN_LINK_HINTS: HintSpace = 'page:o'
/** Search Everything's results: a for all, as s sorts there and its kinds
 *  take w g t p. */
export const SEARCH_HINTS: HintSpace = 'page:a'

export interface HintTarget {
  /** One per thing in its space: the same thing listed twice there wears one label. */
  id: string
  activate: () => void
  /** What its row reads, for a label that says it. */
  name?: string
}

interface Provider {
  order: number
  space: HintSpace
  targets: HintTarget[]
}

type TargetSnapshot = ReadonlyMap<HintSpace, HintTarget[]>

const providers = new Map<string, Provider>()
let snapshot: TargetSnapshot = new Map()
const targetListeners = new Set<() => void>()
const NO_LABELS: ReadonlyMap<string, string> = new Map()
let labelsBySpace: ReadonlyMap<HintSpace, ReadonlyMap<string, string>> = new Map()
const labelListeners = new Set<() => void>()

function dedupe(targets: HintTarget[]): HintTarget[] {
  const seen = new Set<string>()
  return targets.filter((t) => {
    if (seen.has(t.id)) return false
    seen.add(t.id)
    return true
  })
}

function rebuildTargets(): void {
  const shown = [...providers.values()].sort((a, b) => a.order - b.order)
  const next = new Map<HintSpace, HintTarget[]>()
  for (const p of shown) next.set(p.space, [...(next.get(p.space) ?? []), ...p.targets])
  for (const [space, targets] of next) next.set(space, dedupe(targets))
  snapshot = next
  targetListeners.forEach((l) => l())
}

/**
 * Registers `targets` (null: none) as `name`'s rows wanting labels, in
 * `space`, ahead of providers with a higher `order`. Only a change of which
 * rows (their ids) renumbers; the rows' actions are kept current without one.
 */
export function useHintTargets(name: string, order: number, targets: HintTarget[] | null, space: HintSpace = GROUP_PAGE_HINTS): void {
  const ids = targets ? targets.map((t) => `${t.id}\t${t.name ?? ''}`).join('\n') : null
  const targetsRef = useRef(targets)
  targetsRef.current = targets
  useEffect(() => {
    const current = targetsRef.current
    if (!current || current.length === 0) return
    // Each one runs whatever its row does at the time it's picked.
    providers.set(name, {
      order,
      space,
      targets: current.map((t) => ({ id: t.id, name: t.name, activate: () => targetsRef.current?.find((x) => x.id === t.id)?.activate() })),
    })
    rebuildTargets()
    return () => {
      providers.delete(name)
      rebuildTargets()
    }
  }, [name, order, space, ids])
}

function useTargetSnapshot(): TargetSnapshot {
  return useSyncExternalStore(
    (l) => {
      targetListeners.add(l)
      return () => { targetListeners.delete(l) }
    },
    () => snapshot,
  )
}

/** The letters that may follow `prefix` in a page's label: those no binding
 *  continues it with (gg, gi). Null when it can't lead one: bound alone, or
 *  a key a page keeps (on Open link g picks groups). */
function pageAlphabet(keymap: VimKeymap, reserved: string, prefix: string): string[] | null {
  if (reserved.includes(prefix)) return null
  const taken = new Set<string>()
  for (const seq of keymap.keys()) {
    const tokens = seq.split(SEQUENCE_JOIN)
    if (tokens[0] !== prefix) continue
    if (tokens.length === 1) return null
    taken.add(tokens[1])
  }
  const letters = hintAlphabet(new Map()).filter((k) => !taken.has(k))
  return letters.length > 0 ? letters : null
}

/**
 * The shortest labels for `names`: a letter each while the alphabet has
 * enough; past that the top rows keep a letter and the bottom ones take two,
 * led by the letters the top ones leave (the last in reach order), so no
 * label starts another. Three each past two letters' reach.
 */
function shortestLabels(names: (string | undefined)[], alphabet: string[], previous: (string | undefined)[]): string[] {
  const n = alphabet.length
  const m = names.length
  if (m <= n || n < 2 || m > n * n) return hintLabels(names, alphabet, previous)
  const singles = Math.floor((n * n - m) / (n - 1))
  if (singles === 0) return hintLabels(names, alphabet, previous)
  const prefixes = alphabet.slice(singles)
  const out = hintLabels(names.slice(0, singles), alphabet.slice(0, singles), previous.slice(0, singles))
  for (let at = singles, j = 0; at < m; at += n, j++) {
    const prefix = prefixes[j]
    const chunk = names.slice(at, at + n)
    const before = previous.slice(at, at + n).map((p) => (p?.length === 2 && p[0] === prefix ? p[1] : undefined))
    out.push(...hintLabels(chunk, alphabet, before).map((l) => prefix + l))
  }
  return out
}

/** App: the window's COMMAND keymap with a label on every registered row,
 *  and those labels published for the rows to wear. */
export function useHintKeymap(keymap: VimKeymap | null): { keymap: VimKeymap | null; targets: HintTarget[] } {
  const spaces = useTargetSnapshot()
  const reserved = useSyncExternalStore(
    (l) => {
      reservedListeners.add(l)
      return () => { reservedListeners.delete(l) }
    },
    () => reservedSnapshot,
  )
  // Each row keeps the label it wore while its name still gives it.
  const previousRef = useRef(new Map<string, string>())
  const { targets, labels, owners } = useMemo(() => {
    const none = { targets: [] as HintTarget[], labels: [] as string[], owners: [] as HintSpace[][] }
    if (!keymap) return none
    const before = (space: HintSpace, list: HintTarget[]): (string | undefined)[] =>
      list.map((t) => previousRef.current.get(`${space}\t${t.id}`))
    const out = { targets: [] as HintTarget[], labels: [] as string[], owners: [] as HintSpace[][] }
    // A page whose letter can't lead labels shares the Sidebar's set, as
    // before the split; a free letter that does lead them leaves it.
    const shared: { target: HintTarget; spaces: HintSpace[] }[] = []
    const leaders = new Set<string>()
    for (const [space, list] of spaces) {
      if (space === 'sidebar') continue
      const prefix = space.slice('page:'.length)
      const after = pageAlphabet(keymap, reserved, prefix)
      if (!after) {
        for (const target of list) shared.push({ target, spaces: [space] })
        continue
      }
      leaders.add(prefix)
      const was = before(space, list).map((p) => (p?.startsWith(prefix) ? p.slice(prefix.length) : undefined))
      const mine = hintLabels(list.map((t) => t.name), after, was).map((l) => prefix + l)
      mine.forEach((label, i) => { out.targets.push(list[i]); out.labels.push(label); out.owners.push([space]) })
    }
    for (const target of spaces.get('sidebar') ?? []) {
      const page = shared.find((s) => s.target.id === target.id)
      if (page) page.spaces.push('sidebar')
      else shared.push({ target, spaces: ['sidebar'] })
    }
    const alphabet = hintAlphabet(keymap).filter((k) => !reserved.includes(k) && !leaders.has(k))
    const names = shared.map((s) => s.target.name)
    const sharedLabels = shortestLabels(names, alphabet, shared.map((s) => previousRef.current.get(`${s.spaces[0]}\t${s.target.id}`)))
    sharedLabels.forEach((label, i) => { out.targets.push(shared[i].target); out.labels.push(label); out.owners.push(shared[i].spaces) })
    return out
  }, [keymap, spaces, reserved])
  const merged = useMemo(() => {
    if (!keymap) return null
    return withHints(keymap, labels)
  }, [keymap, labels])
  useEffect(() => {
    const next = new Map<HintSpace, Map<string, string>>()
    labels.forEach((label, i) => {
      const t = targets[i]
      if (!t) return
      for (const space of owners[i]) {
        if (!next.has(space)) next.set(space, new Map())
        next.get(space)!.set(t.id, label)
      }
    })
    labelsBySpace = next
    // Merged, not replaced: a row out of sight a while (COMMAND left, a
    // popup up) finds its label again.
    const seen = new Map(previousRef.current)
    for (const [space, byId] of next) byId.forEach((label, id) => seen.set(`${space}\t${id}`, label))
    previousRef.current = seen
    labelListeners.forEach((l) => l())
  }, [labels, targets, owners])
  return { keymap: merged, targets }
}

/** The labels `space`'s rows wear now, by their ids. */
export function useHintLabels(space: HintSpace = GROUP_PAGE_HINTS): ReadonlyMap<string, string> {
  return useSyncExternalStore(
    (l) => {
      labelListeners.add(l)
      return () => { labelListeners.delete(l) }
    },
    () => labelsBySpace.get(space) ?? NO_LABELS,
  )
}
