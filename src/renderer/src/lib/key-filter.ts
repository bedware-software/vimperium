// How a list of commands is searched by what it does or by a key: Settings →
// Keyboard Shortcuts (ShortcutSearch.tsx) and the keys page (KeysPage.tsx)
// find the same way. A key typed as written in the keymap (<C-d>) or as shown
// on its cap (Ctrl+D), any case, finds what's on it first; the rest is fuzzy
// over the names.

import { fuzzyFilter, type FuzzyField } from './fuzzy'
import { displayKeySequence } from './vim-keymap'

/** 2: the very key; 1.5: the key, case aside; 1: a key starting with it; 0: none. */
export function keyMatch(query: string, keys: readonly string[]): number {
  const q = query.trim()
  if (!q) return 0
  const lower = q.toLowerCase()
  let best = 0
  for (const key of keys) {
    const shown = displayKeySequence(key)
    if (key === q || shown === q) return 2
    if (key.toLowerCase() === lower || shown.toLowerCase() === lower) best = Math.max(best, 1.5)
    else if (shown.toLowerCase().startsWith(lower) || key.toLowerCase().startsWith(lower)) best = Math.max(best, 1)
  }
  return best
}

/** The rows matching `query`: those on the key first, best first, then the
 *  names' fuzzy matches. An empty query keeps them all, in order. */
export function filterByKeyOrName<T>(
  query: string,
  rows: readonly T[],
  keysOf: (row: T) => readonly string[],
  fieldsOf: (row: T) => FuzzyField[],
): T[] {
  const q = query.trim()
  if (!q) return rows.slice()
  const scored = rows.map((row) => ({ row, score: keyMatch(q, keysOf(row)) })).filter((r) => r.score > 0)
  scored.sort((a, b) => b.score - a.score)
  const byKey = new Set(scored.map((r) => r.row))
  return [...scored.map((r) => r.row), ...fuzzyFilter(q, rows.filter((row) => !byKey.has(row)), fieldsOf)]
}
