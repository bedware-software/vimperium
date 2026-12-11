import type { VimMode } from '../lib/vim-mode'
import { useVimIndicator, type VimIndicator } from '../lib/vim-indicator'
import { Kbd } from '@bedware/ui'
import { VimModeLabel } from '@bedware/ui/vim-form'

interface Props {
  mode: VimMode
  /** Keys typed so far of an unfinished sequence (vim's showcmd). */
  pending?: string
  /** `field` ends a text field — the address bar, InputField — clear of
   *  its edge; `sm` sits in a text row. */
  size?: 'sm' | 'field'
  /** Its look, when not the one chosen in Settings (Settings' previews). */
  indicator?: VimIndicator
}

const MODE_STYLE: Record<VimMode, { title: string }> = {
  command: { title: 'Vim: COMMAND mode — the page and the browser, driven by Vim keys' },
  insert: { title: 'Vim: INSERT mode — keys go where you type; Esc or Ctrl+[ to leave, Ctrl+] sends the page Esc (in a popup Ctrl+C, where Esc closes it)' },
}

/** Vim's mode as a label, COMMAND or INSERT, looking the way Settings →
 *  Appearance says (@bedware/ui's VimModeLabel). The keys typed so far of an
 *  unfinished sequence show as a key cap to its left. */
export function VimModeBadge({ mode, pending, size = 'sm', indicator }: Props) {
  const chosen = useVimIndicator()
  const style = MODE_STYLE[mode]
  return (
    <span
      className={`relative shrink-0 flex items-center select-none ${size === 'field' ? 'mr-2' : ''}`}
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
    >
      <VimModeLabel mode={mode} indicator={indicator ?? chosen} title={style.title} />
      {pending && (
        <span className="absolute right-full mr-1.5 top-1/2 -translate-y-1/2 flex whitespace-nowrap text-[11px] font-medium">
          <Kbd>{pending}</Kbd>
        </span>
      )}
    </span>
  )
}
