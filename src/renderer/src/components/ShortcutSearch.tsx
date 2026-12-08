// Settings → Keyboard Shortcuts: every command there is — the Vim keymap's
// (as the text in Settings → Vim mode has it, unsaved edits included), the
// keys fixed in main, Settings' own and extensions' — with the keys it's on,
// found by what it does or by a key. The keys page (KeysPage.tsx) is the
// same list for reading; this one also shows commands with no key.

import { useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import { InputField as TextField, Kbd } from '@bedware/ui'
import { fuzzyFilter } from '../lib/fuzzy'
import { helpSections, type HelpContext } from '../lib/help-sections'
import {
  displayKeySequence, keysFor, parseVimKeymap, settingsCommandLabel, settingsCommandsInOrder, settingsKeymap, vimCommandLabel,
  type VimKeymap,
} from '../lib/vim-keymap'

export interface ExtensionShortcut {
  extension: string
  description: string
  /** Electron accelerator; '' when unbound. */
  shortcut: string
}

interface Row {
  id: string
  section: string
  label: string
  command: string
  keys: string[]
}

/** Main catches these itself (main/index.ts installShortcutInterceptor); no
 *  line of the keymap moves them. */
const FIXED_ROWS: Row[] = [
  { id: 'fixed:next-tab', section: 'Fixed', label: 'Next tab', command: '', keys: ['Ctrl+Tab'] },
  { id: 'fixed:prev-tab', section: 'Fixed', label: 'Previous tab', command: '', keys: ['Ctrl+Shift+Tab'] },
]

function acceleratorCaps(accel: string): string {
  const mac = navigator.platform.includes('Mac')
  return accel.replace(/CmdOrCtrl|CommandOrControl/g, mac ? '⌘' : 'Ctrl')
}

/** How much a row's keys are `query` itself: typing a key finds what's on
 *  it before what merely spells like it. */
function keyMatch(query: string, row: Row): number {
  const q = query.trim()
  if (!q) return 0
  const lower = q.toLowerCase()
  let best = 0
  for (const key of row.keys) {
    const shown = displayKeySequence(key)
    if (key === q || shown === q) return 2
    if (key.toLowerCase() === lower || shown.toLowerCase() === lower) best = Math.max(best, 1.5)
    else if (shown.toLowerCase().startsWith(lower) || key.toLowerCase().startsWith(lower)) best = Math.max(best, 1)
  }
  return best
}

export function ShortcutSearch({ keymapText, extensions }: {
  keymapText: string
  extensions: ExtensionShortcut[]
}) {
  const [query, setQuery] = useState('')

  const rows = useMemo((): Row[] => {
    const parsed = parseVimKeymap(keymapText)
    const maps: Record<HelpContext, VimKeymap> = {
      command: parsed.main, search: parsed.search, find: parsed.find, url: parsed.url, settings: settingsKeymap(parsed),
    }
    const out: Row[] = []
    for (const section of helpSections()) {
      for (const command of section.commands) {
        out.push({
          id: `${section.id}:${command}`,
          section: section.title,
          label: vimCommandLabel(command),
          command,
          keys: keysFor(maps[section.context], command),
        })
      }
    }
    out.push(...FIXED_ROWS)
    for (const command of settingsCommandsInOrder()) {
      out.push({ id: `settings:${command}`, section: 'Settings', label: settingsCommandLabel(command), command, keys: keysFor(maps.settings, command) })
    }
    extensions.forEach((ext, i) => {
      out.push({
        id: `ext:${i}`,
        section: `Extension: ${ext.extension}`,
        label: ext.description,
        command: '',
        keys: ext.shortcut ? [acceleratorCaps(ext.shortcut)] : [],
      })
    })
    return out
  }, [keymapText, extensions])

  const shown = useMemo((): Row[] => {
    const q = query.trim()
    if (!q) return rows
    const byKey = rows.filter((row) => keyMatch(q, row) > 0).sort((a, b) => keyMatch(q, b) - keyMatch(q, a))
    const seen = new Set(byKey.map((row) => row.id))
    const byName = fuzzyFilter(q, rows.filter((row) => !seen.has(row.id)), (row) => [
      { value: row.label, weight: 1 },
      { value: row.command, weight: 0.7 },
      { value: row.section, weight: 0.5 },
    ])
    return [...byKey, ...byName]
  }, [rows, query])

  const unbound = rows.filter((row) => row.keys.length === 0).length

  return (
    <div>
      <TextField
        leading={<Search size={13} />}
        data-vim-item="shortcuts:search"
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Find a command by what it does, or by its key (gg, <C-d>, Ctrl+Tab)"
      />
      <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
        {query.trim() ? `${shown.length} of ${rows.length}` : `${rows.length} commands, ${unbound} with no key`}
      </p>
      <div className="mt-3 border-y border-border">
        {shown.length === 0 ? (
          <div className="py-10 text-center text-sm text-muted-foreground">Nothing matches “{query.trim()}”</div>
        ) : shown.map((row) => (
          <div key={row.id} title={row.command || undefined} className="flex items-center justify-between gap-3 border-b border-border/50 px-1.5 py-1.5 text-[13px] last:border-b-0">
            <span className="min-w-0">
              <span className="block truncate text-foreground">{row.label}</span>
              <span className="block truncate text-[11px] text-muted-foreground">
                {row.section}{row.command && <> · <span className="font-mono">{row.command}</span></>}
              </span>
            </span>
            <span className="flex shrink-0 flex-wrap items-center justify-end gap-1">
              {row.keys.length === 0
                ? <span className="text-xs text-muted-foreground">no key</span>
                : row.keys.map((k) => <Kbd key={k} className="font-mono">{row.command ? displayKeySequence(k) : k}</Kbd>)}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
