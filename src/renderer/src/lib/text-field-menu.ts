// The right-click menu of a text field of the window's own (the address bar):
// Electron shows none by itself. The menu is the dropdown popup, a window of
// its own, so the field loses the focus while it's up: the caller keeps its
// edit through the blur (`holding`), and the field gets focus and selection
// back before the action runs.

import { openDropdownAsync, type DropdownAction } from '../components/dropdown-protocol'
import { log } from './log'

let holding = false
/** A field's menu is up: its blur isn't the user leaving it. */
export function textFieldMenuHolding(): boolean {
  return holding
}

function themeAttrs(): { theme?: string; themeVariant?: string } {
  const root = document.documentElement
  return {
    theme: root.getAttribute('data-theme') ?? undefined,
    themeVariant: root.getAttribute('data-theme-variant') ?? undefined,
  }
}

/** The OS may hand the keyboard to the page's view when the popup closes. */
function reclaimFocus(): void {
  window.electronAPI?.reclaimWindowRendererFocus?.()
  for (const delay of [60, 180]) {
    setTimeout(() => {
      if (!document.hasFocus()) window.electronAPI?.reclaimWindowRendererFocus?.()
    }, delay)
  }
}

const mod = navigator.platform.toLowerCase().includes('mac') ? '⌘' : 'Ctrl'

/** Opens the menu for `input` at the pointer. `pasteAndGo` adds Paste and Go:
 *  it gets the clipboard's text. */
export async function openTextFieldMenu(
  input: HTMLInputElement,
  at: { x: number; y: number },
  opts: { pasteAndGo?: (text: string) => void } = {},
): Promise<void> {
  const start = input.selectionStart ?? 0
  const end = input.selectionEnd ?? 0
  const picked = input.value.slice(start, end)
  const clip = (await window.electronAPI.clipboardReadText?.().catch(() => '')) ?? ''
  const actions: DropdownAction[] = [
    { id: 'undo', label: 'Undo', iconName: 'Undo2', shortcut: [mod, 'Z'] },
    { id: 'redo', label: 'Redo', iconName: 'Redo2', shortcut: [mod, 'Shift', 'Z'] },
    { id: 'cut', label: 'Cut', iconName: 'Scissors', shortcut: [mod, 'X'], divider: 'before', disabled: !picked },
    { id: 'copy', label: 'Copy', iconName: 'Copy', shortcut: [mod, 'C'], disabled: !picked },
    { id: 'paste', label: 'Paste', iconName: 'ClipboardPaste', shortcut: [mod, 'V'], disabled: !clip },
  ]
  if (opts.pasteAndGo) actions.push({ id: 'paste-go', label: 'Paste and Go', iconName: 'CornerDownLeft', disabled: !clip.trim() })
  actions.push({ id: 'select-all', label: 'Select All', iconName: 'TextSelect', shortcut: [mod, 'A'], divider: 'before', disabled: !input.value })

  holding = true
  let result: Awaited<ReturnType<typeof openDropdownAsync>>
  try {
    result = await openDropdownAsync({ kind: 'menu', position: at, ...themeAttrs(), actions })
  } finally {
    holding = false
  }
  if (!result || result.type !== 'action') {
    // Esc keeps the field; a click elsewhere (the page) leaves it, so its blur
    // runs now. A beat first: the OS gives the window back after the popup goes.
    await new Promise((resolve) => setTimeout(resolve, 120))
    if (document.hasFocus()) {
      input.focus()
      input.setSelectionRange(start, end)
    } else {
      input.blur()
    }
    return
  }
  reclaimFocus()
  input.focus()
  input.setSelectionRange(start, end)
  const id = result.actionId
  log.action('text-field-menu', { id })
  // execCommand: the edit goes on the field's own undo stack and fires its input event.
  switch (id) {
    case 'undo': document.execCommand('undo'); break
    case 'redo': document.execCommand('redo'); break
    case 'cut':
      window.electronAPI.clipboardWriteText(picked)
      document.execCommand('delete')
      break
    case 'copy': window.electronAPI.clipboardWriteText(picked); break
    case 'paste': document.execCommand('insertText', false, clip.replace(/\r?\n/g, ' ')); break
    case 'paste-go': opts.pasteAndGo?.(clip); break
    case 'select-all': input.select(); break
  }
}
