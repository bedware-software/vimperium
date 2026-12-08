// A web page's right-click menu (main's tab-views.ts builds its rows and
// runs the one picked): the dropdown popup, as the address bar's menu
// (text-field-menu.ts), not the OS's own.

import { openDropdownAsync, type DropdownAction } from '../components/dropdown-protocol'
import { log } from './log'

interface PageMenu {
  token: string
  rows: DropdownAction[]
  x: number
  y: number
}

function isPageMenu(raw: unknown): raw is PageMenu {
  const m = raw as PageMenu | null
  return !!m && typeof m.token === 'string' && Array.isArray(m.rows) && typeof m.x === 'number' && typeof m.y === 'number'
}

export async function openPageMenu(raw: unknown): Promise<void> {
  if (!isPageMenu(raw)) return
  const root = document.documentElement
  let id: string | null = null
  try {
    const result = await openDropdownAsync({
      kind: 'menu',
      position: { x: Math.round(raw.x), y: Math.round(raw.y) },
      theme: root.getAttribute('data-theme') ?? undefined,
      themeVariant: root.getAttribute('data-theme-variant') ?? undefined,
      actions: raw.rows,
    })
    id = result?.type === 'action' ? result.actionId : null
  } catch (err) {
    log.warn('page menu failed', { err: String(err) })
  }
  log.action('page-menu', { id })
  window.electronAPI.tabContextMenuPick?.(raw.token, id)
}
