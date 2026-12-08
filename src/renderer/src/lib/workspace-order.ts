// How the pages that list workspaces order them — Search Everything, and
// the page that asks where a tab or a link goes (PlacePage): by use (main's
// frecency, every profile together), as the profiles store them, or by
// name. One choice for both, remembered; Tab cycles it where the page has
// no scope of its own for Tab.

import { useEffect, useState } from 'react'
import { log } from './log'

export type WorkspaceOrder = 'recent' | 'stored' | 'name'
export const WORKSPACE_ORDERS: readonly WorkspaceOrder[] = ['recent', 'stored', 'name']
export const WORKSPACE_ORDER_LABELS: Record<WorkspaceOrder, string> = { recent: 'Recent', stored: 'As is', name: 'A–Z' }
export const WORKSPACE_ORDER_TITLES: Record<WorkspaceOrder, string> = {
  recent: 'Used most and lately first, every profile together',
  stored: 'As the profiles list them',
  name: 'By name',
}
/** COMMAND's key that cycles the order on a page that shows it, as
 *  Downloads' s cycles its sort. */
export const ORDER_KEY = 's'
const ORDER_STORAGE_KEY = 'vimperium-search-workspace-order'

export function loadWorkspaceOrder(): WorkspaceOrder {
  try {
    const raw = localStorage.getItem(ORDER_STORAGE_KEY)
    if ((WORKSPACE_ORDERS as readonly string[]).includes(raw ?? '')) return raw as WorkspaceOrder
  } catch { /* no storage: the default */ }
  return 'recent'
}

export function saveWorkspaceOrder(order: WorkspaceOrder): void {
  try { localStorage.setItem(ORDER_STORAGE_KEY, order) } catch { /* not remembered */ }
}

export function nextWorkspaceOrder(order: WorkspaceOrder): WorkspaceOrder {
  return WORKSPACE_ORDERS[(WORKSPACE_ORDERS.indexOf(order) + 1) % WORKSPACE_ORDERS.length]
}

/** The order, remembered, and a setter that remembers it. */
export function useWorkspaceOrder(): [WorkspaceOrder, (next: WorkspaceOrder) => void, () => void] {
  const [order, setOrder] = useState<WorkspaceOrder>(loadWorkspaceOrder)
  const set = (next: WorkspaceOrder): void => {
    setOrder(next)
    saveWorkspaceOrder(next)
  }
  const cycle = (): void => {
    setOrder((prev) => {
      const next = nextWorkspaceOrder(prev)
      saveWorkspaceOrder(next)
      return next
    })
  }
  return [order, set, cycle]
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

/** Workspaces in `order`; a stable sort, so ties (never used) keep the
 *  stored order, which the fuzzy filter then breaks ties by too. */
export function orderWorkspaces<T>(
  items: T[],
  order: WorkspaceOrder,
  usage: Record<string, number>,
  idOf: (item: T) => string,
  nameOf: (item: T) => string,
): T[] {
  if (order === 'stored') return items
  const sorted = [...items]
  if (order === 'name') sorted.sort((a, b) => nameOf(a).localeCompare(nameOf(b), undefined, { sensitivity: 'base', numeric: true }))
  else sorted.sort((a, b) => (usage[idOf(b)] ?? 0) - (usage[idOf(a)] ?? 0))
  return sorted
}
