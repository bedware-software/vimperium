// Settings → Dark pages: when pages are dark, how they're darkened, the
// comfort sliders, and the sites with rules of their own. Live — it changes
// the pages behind the window as you go, with no Save (src/main/dark-pages.ts
// keeps it, and Cloud Sync carries it).

import { useMemo, useState } from 'react'
import { Moon, Plus, Sparkles, Palette, Trash2, X } from 'lucide-react'
import { cn } from '../lib/utils'
import { darkPagesActions, useDarkPages } from '../lib/dark-pages'
import { actionHint, type HintSettings } from '../lib/shortcut-hints'
import { ComfortSliders, DarkPagePreview, DarkPagesModeSwitch, acceleratorCaps } from './DarkPagesControls'
import { COMFORT_KEYS, darkPagesGloballyOn, normalizeSiteKey, siteLabel, type ComfortKey, type DarkPagesRule, type DarkPagesStyle } from '../../../shared/dark-pages'

const COMFORT_LABELS: Record<ComfortKey, string> = { brightness: 'Brightness', contrast: 'Contrast', warmth: 'Warmth', mono: 'Mono' }
import { Button, ChoiceCards, Kbd, Panel, PanelRow, InputField as TextField, IconButton, Segmented, SectionTitle, Tag } from '@bedware/ui'

const STYLES: { id: DarkPagesStyle; title: string; icon: typeof Sparkles; body: string }[] = [
  {
    id: 'smart',
    title: 'Smart',
    icon: Sparkles,
    body: "A site's own dark theme where it has one; Chromium darkens everything else as it paints — photos kept, no white flash, frames included.",
  },
  {
    id: 'native',
    title: "Sites' own themes only",
    icon: Palette,
    body: 'Only sites with a dark theme of their own turn dark; nothing is repainted. Sites you make always dark are still darkened.',
  },
]

/** A site's rule. Its choices are its row's first buttons for Vim's form
 *  keys (h / l between them, Enter picks): each wears data-vim-cell. */
function RulePicker({ rule, onPick, site }: { rule: DarkPagesRule | null; onPick: (rule: DarkPagesRule | null) => void; site: string }) {
  return (
    <Segmented
      size="sm"
      label={`Rule for ${site}`}
      value={rule ?? 'follow'}
      onChange={(v) => onPick(v === 'follow' ? null : v)}
      options={[
        { value: 'follow', label: 'Inherit', title: `${site} follows All pages`, attrs: { 'data-vim-cell': 'follow' } },
        {
          value: 'dark',
          label: 'Always dark',
          icon: <Moon size={11} fill={rule === 'dark' ? 'currentColor' : 'none'} />,
          title: `${site} is always dark`,
          attrs: { 'data-vim-cell': 'dark' },
        },
        { value: 'light', label: 'Never dark', title: `${site} is never darkened`, attrs: { 'data-vim-cell': 'light' } },
      ]}
    />
  )
}

function Caps({ keys }: { keys: string[] }) {
  if (keys.length === 0) return <span className="text-muted-foreground/70">unbound</span>
  return (
    <span className="inline-flex items-center gap-0.5 text-[11px] font-medium">
      {keys.map((k, i) => <Kbd key={i}>{k}</Kbd>)}
    </span>
  )
}

export function DarkPagesSettings({ hintSettings }: { hintSettings: HintSettings }) {
  const dp = useDarkPages()
  const { config } = dp
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const on = darkPagesGloballyOn(config, dp.appDark)
  const sites = useMemo(
    () => [...new Set([...Object.keys(config.sites), ...Object.keys(config.siteComfort)])].sort((a, b) => a.localeCompare(b)),
    [config.sites, config.siteComfort],
  )

  const status =
    config.mode === 'off' ? 'Off — pages look as their sites made them, but for the sites below that are always dark.'
      : config.mode === 'on' ? 'On — every page is dark, but for the sites below that are never dark.'
        : on ? "On now: Vimperium's theme is dark."
          : "Off now: Vimperium's theme is light. Pages turn dark with it."

  const add = (rule: DarkPagesRule): void => {
    const site = normalizeSiteKey(draft)
    if (!site) {
      setError('Type a site like github.com, or paste its address.')
      return
    }
    darkPagesActions.setSite(site, rule)
    setDraft('')
    setError(null)
  }

  const keysFor = (action: string, fallback: string): string[] => {
    const hint = actionHint(hintSettings, action, fallback)
    if (!hint) return []
    return hint.kind === 'vim' ? [hint.keys] : acceleratorCaps(hint.accelerator)
  }

  return (
    <div className="space-y-8">
      <div>
        <DarkPagesModeSwitch vimItem="dark:mode" />
        <p className="mt-2 text-[11px] text-muted-foreground">{status}</p>
      </div>

      <div>
        <SectionTitle title="Style" description="How a page turns dark." />
        <ChoiceCards
          label="Style"
          data-vim-item="dark:style"
          value={config.style}
          onChange={(style) => darkPagesActions.set({ style })}
          options={STYLES.map(({ id, title, icon: Icon, body }) => ({
            value: id,
            icon: <Icon size={13} />,
            title: id === 'smart' ? <span className="flex items-center gap-2">{title}<Tag>Recommended</Tag></span> : title,
            description: body,
          }))}
        />
      </div>

      <div>
        <SectionTitle title="Comfort" description="Tone dark pages down — brightness, contrast, a warm tint for the night, colour taken out. For every page; a site can keep its own, from the moon in the address bar. Double-click a slider to put it back." />
        <div className="flex items-start gap-5">
          <DarkPagePreview className="w-[248px] shrink-0" />
          <div className="min-w-0 flex-1 pt-1">
            <ComfortSliders vimItems />
          </div>
        </div>
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between">
          <SectionTitle flush title="Sites" />
          {sites.length > 0 && (
            <Button
              variant="quiet-danger"
              icon={<Trash2 size={12} />}
              data-vim-item="dark:clear-sites"
              data-vim-danger
              onClick={() => darkPagesActions.resetSites()}
            >
              Clear all
            </Button>
          )}
        </div>
        <p className="mb-3 text-[11px] text-muted-foreground">
          A site's rule beats the switch above, its own sliders the ones for every page; both cover its subdomains
          too. Set them for the site you're on with the moon in the address bar (This site), or toggle the rule
          with <Caps keys={keysFor('dark-pages-site', 'Alt+Shift+A')} />.
        </p>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <TextField
            data-vim-item="dark:site-input"
            type="text"
            value={draft}
            onChange={(e) => { setDraft(e.target.value); setError(null) }}
            onKeyDown={(e) => { if (e.key === 'Enter') add('dark') }}
            placeholder="github.com"
            spellCheck={false}
            boxClassName="min-w-[180px] flex-1"
          />
          <Button variant="primary" icon={<Plus size={14} />} data-vim-item="dark:add-dark" onClick={() => add('dark')}>
            Always dark
          </Button>
          <Button variant="secondary" icon={<Plus size={14} />} data-vim-item="dark:add-light" onClick={() => add('light')}>
            Never dark
          </Button>
        </div>
        {error && <p className="-mt-1 mb-3 text-[11px] text-destructive">{error}</p>}
        {sites.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
            No sites of their own yet — every page follows the switch and the sliders.
          </p>
        ) : (
          <Panel>
            {sites.map((site) => {
              const own = config.siteComfort[site]
              const ownText = own ? COMFORT_KEYS.filter((k) => own[k] !== undefined).map((k) => `${COMFORT_LABELS[k]} ${own[k]}%`).join(' · ') : ''
              return (
              <PanelRow key={site} data-vim-item={`dark-site:${site}`} data-vim-kind="row">
                {/* Not PanelRow's title: that one doesn't truncate, and a long address would push the buttons out. */}
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm text-foreground">{siteLabel(site)}</span>
                  {own && <span className="truncate text-[11px] text-muted-foreground" title={ownText}>Own sliders: {ownText}</span>}
                </span>
                {own && (
                  <Button
                    variant="ghost"
                    size="sm"
                    data-vim-cell="comfort"
                    onClick={() => darkPagesActions.setSiteComfort(site, null)}
                    title={`${siteLabel(site)} takes the sliders for every page again`}
                  >
                    Inherit sliders
                  </Button>
                )}
                <RulePicker site={siteLabel(site)} rule={config.sites[site] ?? null} onPick={(r) => darkPagesActions.setSite(site, r)} />
                <IconButton
                  danger
                  data-vim-cell="remove"
                  onClick={() => {
                    darkPagesActions.setSite(site, null)
                    if (own) darkPagesActions.setSiteComfort(site, null)
                  }}
                  title={`Forget ${siteLabel(site)}: it follows the switch and the sliders for every page`}
                  label={`Remove ${siteLabel(site)}`}
                >
                  <X size={14} />
                </IconButton>
              </PanelRow>
              )
            })}
          </Panel>
        )}
      </div>

      <div>
        <SectionTitle title="Keys" />
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-muted-foreground">
          <span className="flex items-center gap-2">On / off everywhere <Caps keys={keysFor('dark-pages', 'Alt+Shift+D')} /></span>
          <span className="flex items-center gap-2">This site <Caps keys={keysFor('dark-pages-site', 'Alt+Shift+A')} /></span>
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          Rebind them in the keymap, under Vim mode.
        </p>
      </div>
    </div>
  )
}
