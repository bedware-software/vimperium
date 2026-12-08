// Asks for a name (a new group, a rename) or a line of text (a tab's
// comment) in a popup of its own. Enter takes it from anywhere in it but a
// focused button, which Enter presses (Cancel cancels). In Vim
// mode the box has the two modes the other popups' boxes have: it opens
// typing (INSERT); Ctrl+C goes to COMMAND, where i types again; Esc cancels
// from either. With `colors` (a profile's) a swatch strip sits under the
// box: a click picks, and in COMMAND h/l step through it.

import { useState, useEffect, useMemo, useRef } from 'react'
import { DetachedWindow } from './DetachedWindow'
import { InputField } from './InputField'
import { LEAVE_INSERT_CAP, vimKeyCaps } from './KeyHints'
import { usePopupVimMode } from '../lib/vim-mode'
import { paletteKeymap } from '../lib/vim-keymap'
import { keymapOnly, useWindowVimKeymap } from '../lib/window-vim-keymap'
import { Button, ColorSwatch, Hint, HintBar } from '@bedware/ui'

interface Props {
  open: boolean
  title: string
  placeholder?: string
  defaultValue?: string
  confirmLabel?: string
  /** An empty answer is one too: a tab's comment, cleared, goes. */
  allowEmpty?: boolean
  onConfirm: (value: string, color?: string) => void
  onCancel: () => void
  /** Swatches to pick a colour from, and the one picked at first. */
  colors?: ReadonlyArray<{ value: string; label: string }>
  defaultColor?: string
}

export function InputDialog({ open, title, placeholder, defaultValue = '', confirmLabel = 'Create', allowEmpty = false, onConfirm, onCancel, colors, defaultColor }: Props) {
  const [value, setValue] = useState(defaultValue)
  const [color, setColor] = useState(defaultColor)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setValue(defaultValue)
      setColor(defaultColor)
      setTimeout(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      }, 50)
    }
  }, [open, defaultValue, defaultColor])

  const handleSubmit = () => {
    const v = value.trim()
    if (v || allowEmpty) onConfirm(v, color)
  }

  // ── Vim mode ──
  // COMMAND's one key of its own is the one that types again (i); Enter
  // and Esc are the dialog's. Null while Vim mode is off.
  const [popup, setPopup] = useState<Window | null>(null)
  const parsedKeymap = useWindowVimKeymap()
  const vimKeymap = useMemo(
    () => (parsedKeymap ? keymapOnly(paletteKeymap(parsedKeymap.search), ['insert-mode']) : null),
    [parsedKeymap],
  )
  const vim = usePopupVimMode({
    keymap: vimKeymap,
    popup,
    box: inputRef,
    initial: 'insert',
    open,
    onCommand: (command) => { if (command === 'insert-mode') inputRef.current?.focus() },
    onEscape: onCancel,
    intercept: (e) => {
      if (e.ctrlKey || e.shiftKey) return false
      if (colors && colors.length > 0 && (e.key === 'h' || e.key === 'l')) {
        const at = colors.findIndex((c) => c.value.toLowerCase() === color?.toLowerCase())
        const next = (Math.max(at, 0) + (e.key === 'l' ? 1 : colors.length - 1)) % colors.length
        setColor(colors[at === -1 ? 0 : next].value)
        return true
      }
      // Tab put the focus on a button (Cancel): Enter and Space press it.
      // COMMAND would eat the key before the button saw it, so it's pressed
      // here, once a press.
      const target = e.target as HTMLElement | null
      if ((e.key === 'Enter' || e.key === ' ') && target?.tagName === 'BUTTON') {
        if (!e.repeat) (target as HTMLButtonElement).click()
        return true
      }
      if (e.key !== 'Enter') return false
      handleSubmit()
      return true
    },
  })

  if (!open) return null

  return (
    <DetachedWindow
      open={open}
      title={title}
      width={440}
      height={colors ? 280 : 250}
      resizable={false}
      // Click-away dismiss so the dialog behaves like a real modal —
      // without this it can hide behind the main window and the user
      // has to alt-tab to find it. Esc + Cancel still work as the
      // explicit dismiss paths; closeOnBlur is the "I clicked
      // somewhere else" path.
      closeOnBlur
      // In Vim mode Esc is the dialog's Vim keys' (usePopupVimMode).
      closeOnEscape={!vimKeymap}
      onClose={onCancel}
      onWindowChange={setPopup}
    >
      <div className="h-full bg-popover text-popover-foreground flex flex-col">
        <div className="flex-1 min-h-0 p-4 flex flex-col">
          <h3 className="text-sm font-semibold text-foreground mb-3">{title}</h3>
          <InputField
            mode={vim.mode} pending={vim.pending}
            ref={inputRef}
            type="text"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                handleSubmit()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                // Kept from the popup's own Esc (closing): one cancel a
                // press. In Vim mode Esc never gets here — the dialog's
                // Vim keys cancel it.
                e.stopPropagation()
                onCancel()
              }
            }}
            onFocus={vim.onBoxFocus}
            onBlur={vim.onBoxBlur}
            placeholder={placeholder}
          />
          {colors && (
            <div className="flex flex-wrap items-center gap-1 mt-3" role="radiogroup" aria-label="Colour">
              {colors.map((c) => (
                <ColorSwatch
                  key={c.value}
                  data-group-container=""
                  color="var(--gc-resolved)"
                  ink="var(--gc-text)"
                  label={c.label}
                  selected={c.value.toLowerCase() === color?.toLowerCase()}
                  // The box keeps the keys: typing goes on after a pick.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setColor(c.value)}
                  className="shrink-0"
                  style={{ ['--gc' as string]: c.value }}
                />
              ))}
            </div>
          )}
          <div className="flex justify-end gap-2 mt-auto pt-3">
            <Button variant="ghost"
              onClick={onCancel}
            >
              Cancel
            </Button>
            <Button variant="primary"
              onClick={handleSubmit}
            >
              {confirmLabel}
            </Button>
          </div>
        </div>
        <HintBar>
          <Hint label={confirmLabel} keys={['Enter']} />
          {vim.mode === 'command' && <Hint label="Type" keys={vimKeyCaps(vimKeymap, 'insert-mode')} />}
          {vim.mode === 'command' && colors && <Hint label="Colour" keys={['h', 'l']} />}
          {vim.mode === 'insert' && <Hint label="Command mode" keys={[LEAVE_INSERT_CAP]} />}
          <Hint label="Cancel" keys={['Esc']} />
        </HintBar>
      </div>
    </DetachedWindow>
  )
}
