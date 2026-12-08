// How the pages that list workspaces order them — Search Everything, and
// the page that asks where a tab or a link goes (PlacePage): by use (main's
// frecency, every profile together), as the profiles store them, or by
// name; each either way. One choice for both, remembered. As every sort:
// s (COMMAND) the next, S the other way (ListPage's SortSwitch).

import { useEffect, useState } from 'react'
import { log } from './log'

export type WorkspaceOrder = 'recent' | 'stored' | 'name'
export type SortDir = 'asc' | 'desc'
export interface WorkspaceSort { key: WorkspaceOrder; dir: SortDir }

export const WORKSPACE_ORDERS: readonly WorkspaceOrder[] = ['recent', 'stored', 'name']
export const WORKSPACE_ORDER_LABELS: Record<WorkspaceOrder, string> = { recent: 'Recent', stored: 'As is', name: 'Name' }
export const WORKSPACE_ORDER_TITLES: Record<WorkspaceOrder, string> = {
  recent: 'By use: most and lately used first, every profile together',
  stored: 'As the profiles list them',
  name: 'By name',
}
/** Each order's way at first: most used first, the rest top down. */
const DEFAULT_DIR: Record<WorkspaceOrder, SortDir> = { recent: 'desc', stored: 'asc', name: 'asc' }

/** COMMAND's keys of every sort: the next one, and the other way. */
export const SORT_NEXT_KEY = 's'
export const SORT_REVERSE_KEY = 'S'

const SORT_STORAGE_KEY = 'vimperium-workspace-sort'
/** The order alone, before it had a way. */
const OLD_ORDER_STORAGE_KEY = 'vimperium-search-workspace-order'

function isOrder(v: unknown): v is WorkspaceOrder {
  return (WORKSPACE_ORDERS as readonly unknown[]).includes(v)
}

export function loadWorkspaceSort(): WorkspaceSort {
  try {
    const saved = JSON.parse(localStorage.getItem(SORT_STORAGE_KEY) || 'null') as Partial<WorkspaceSort> | null
    if (saved && isOrder(saved.key) && (saved.dir === 'asc' || saved.dir === 'desc')) return { key: saved.key, dir: saved.dir }
    const old = localStorage.getItem(OLD_ORDER_STORAGE_KEY)
    if (isOrder(old)) return { key: old, dir: DEFAULT_DIR[old] }
  } catch { /* no storage: the default */ }
  return { key: 'recent', dir: 'desc' }
}

function saveWorkspaceSort(sort: WorkspaceSort): void {
  try { localStorage.setItem(SORT_STORAGE_KEY, JSON.stringify(sort)) } catch { /* not remembered */ }
}

/** The sort, remembered: pick one (the one shown again: the other way),
 *  the next (s), the other way (S). */
export function useWorkspaceSort(): {
  sort: WorkspaceSort
  pick: (key: WorkspaceOrder) => void
  next: () => void
  reverse: () => void
} {
  const [sort, setSort] = useState<WorkspaceSort>(loadWorkspaceSort)
  const update = (make: (prev: WorkspaceSort) => WorkspaceSort): void => {
    setSort((prev) => {
      const next = make(prev)
      saveWorkspaceSort(next)
      return next
    })
  }
  const flip = (dir: SortDir): SortDir => (dir === 'asc' ? 'desc' : 'asc')
  return {
    sort,
    pick: (key) => update((prev) => (prev.key === key ? { key, dir: flip(prev.dir) } : { key, dir: DEFAULT_DIR[key] })),
    next: () => update((prev) => {
      const key = WORKSPACE_ORDERS[(WORKSPACE_ORDERS.indexOf(prev.key) + 1) % WORKSPACE_ORDERS.length]
      return { key, dir: DEFAULT_DIR[key] }
    }),
    reverse: () => update((prev) => ({ ...prev, dir: flip(prev.dir) })),
  }
}

/** Each workspace's use (main's frecency), read again each time `active`
 *  turns on: other windows' focus counts too. */
export function useWorkspaceUsage(active: boolean, again?: unknown): Record<string, number> {
  const [usage, setUsage] = useState<Record<string, number>>({})
  useEffect(() => {
    if (!active) return
    let live = true
    void (window.electronAPI.getWorkspaceUsage?.() ?? Promise.resolve({}))
      .then((next) => { if (live) setUsage(next) })
      .catch((err) => log.warn('workspace usage unavailable', { err: String(err) }))
    return () => { live = false }
  }, [active, again])
  return usage
}

/** Workspaces in `sort`; a stable sort, so ties (never used) keep the
 *  stored order, which the fuzzy filter then breaks ties by too. */
export function orderWorkspaces<T>(
  items: T[],
  sort: WorkspaceSort,
  usage: Record<string, number>,
  idOf: (item: T) => string,
  nameOf: (item: T) => string,
): T[] {
  const sign = sort.dir === 'asc' ? 1 : -1
  if (sort.key === 'stored') return sign === 1 ? items : [...items].reverse()
  const sorted = [...items]
  if (sort.key === 'name') sorted.sort((a, b) => sign * nameOf(a).localeCompare(nameOf(b), undefined, { sensitivity: 'base', numeric: true }))
  else sorted.sort((a, b) => sign * ((usage[idOf(a)] ?? 0) - (usage[idOf(b)] ?? 0)))
  return sorted
}
