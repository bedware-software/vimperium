import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, ChevronDown, ChevronRight, Loader2, Puzzle } from 'lucide-react'
import { DetachedWindow } from './DetachedWindow'
import { ExtensionPermissionList } from './ExtensionPermissionList'
import { describeExtensionPermissions } from '../lib/extension-permissions'
import { useYesNoKeys } from '../lib/dialog-keys'
import { Button, Hint, LinkButton, Dot } from '@bedware/ui'
import { isNewerVersion } from '../lib/extension-version'

export interface ExtensionInstallPreview {
  id: string
  name: string
  version: string
  description?: string
  iconUrl: string | null
  permissions: string[]
  hostPermissions: string[]
  optionalPermissions: string[]
  contentScriptMatches: string[]
  installedVersion: string | null
}

interface Props {
  preview: ExtensionInstallPreview | null
  installing: boolean
  error: string | null
  onConfirm: () => void
  onCancel: () => void
}

/** "Add <name>?" — Chrome's install prompt: what the extension can do,
 *  every permission it declares on demand, and nothing installed until the
 *  user agrees. */
export function ExtensionInstallDialog({ preview, installing, error, onConfirm, onCancel }: Props) {
  const [showAll, setShowAll] = useState(false)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const [popup, setPopup] = useState<Window | null>(null)

  useEffect(() => {
    setShowAll(false)
    if (preview) setTimeout(() => confirmRef.current?.focus(), 50)
  }, [preview])

  // A yes-or-no question like a confirmation's: y adds it, n (or Esc)
  // doesn't; Enter is the focused button's. Not while it's installing.
  useYesNoKeys(popup, { yes: onConfirm, no: onCancel, enabled: !!preview && !installing })

  if (!preview) return null

  const warnings = describeExtensionPermissions(preview)
  const update = preview.installedVersion !== null
  // The same install either way; a newer download is an update.
  const newer = update && isNewerVersion(preview.version, preview.installedVersion!)
  const verb = newer ? 'Update' : update ? 'Reinstall' : null
  const title = verb ? `${verb} “${preview.name}”?` : `Add “${preview.name}”?`

  return (
    <DetachedWindow
      open
      title={title}
      width={460}
      height={480}
      closeOnEscape={!installing}
      onClose={() => {
        if (!installing) onCancel()
      }}
      onWindowChange={setPopup}
    >
      <div className="flex h-full flex-col bg-popover text-popover-foreground">
        <div className="flex items-start gap-3 px-5 pt-5 pb-3" data-detached-drag-handle>
          <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
            {preview.iconUrl ? (
              <img src={preview.iconUrl} className="h-10 w-10" alt="" />
            ) : (
              <Puzzle size={18} className="text-muted-foreground" />
            )}
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-foreground">{title}</h3>
            <p className="text-[11px] text-muted-foreground">
              v{preview.version}
              {update ? ` · installed v${preview.installedVersion}` : ''}
            </p>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-3" data-detached-no-drag>
          {preview.description && <p className="mb-3 text-xs text-muted-foreground">{preview.description}</p>}
          <div className="mb-2 text-xs font-medium text-foreground">It can:</div>
          {showAll ? (
            <ExtensionPermissionList
              permissions={preview.permissions}
              hostPermissions={preview.hostPermissions}
              optionalPermissions={preview.optionalPermissions}
              contentScriptMatches={preview.contentScriptMatches}
            />
          ) : warnings.length > 0 ? (
            <ul className="flex flex-col gap-1">
              {warnings.map((w) => (
                <li key={w} className="flex items-start gap-2 text-xs text-foreground leading-relaxed">
                  <Dot className="mt-[7px] shrink-0" />
                  {w}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">Needs no special permissions.</p>
          )}
          <LinkButton
            className="mt-3"
            icon={showAll ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            onClick={() => setShowAll((v) => !v)}
          >
            {showAll ? 'Hide permission list' : 'Show all permissions'}
          </LinkButton>
          {error && (
            <div className="mt-3 flex items-start gap-1.5 text-xs text-destructive">
              <AlertTriangle size={12} className="mt-0.5 shrink-0" />
              <span className="leading-relaxed">{error}</span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3">
          {/* The keys, at the bar's start — the hint bars' look. */}
          {!installing && (
            <div className="mr-auto flex items-center gap-x-3 text-[11px] font-medium text-muted-foreground whitespace-nowrap">
              <Hint label="Yes" keys={['y']} />
              <Hint label="No" keys={['n', 'Esc']} />
            </div>
          )}
          <Button variant="ghost"
            onClick={onCancel}
            disabled={installing}
          >
            Cancel
          </Button>
          <Button variant="primary"
            ref={confirmRef}
            onClick={onConfirm}
            disabled={installing}
          >
            {installing && <Loader2 size={12} className="animate-spin" />}
            {installing ? 'Installing…' : verb ?? 'Add extension'}
          </Button>
        </div>
      </div>
    </DetachedWindow>
  )
}
