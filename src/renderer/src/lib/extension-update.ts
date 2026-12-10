// Updating an installed extension, as Chrome does it: quietly when the new
// version asks for nothing more, through the install prompt when it does.

import { describeExtensionPermissions, type ExtensionPermissionSet } from './extension-permissions'
import { requestExtensionInstall, type InstallOutcome } from './extension-install'

export async function updateExtension(
  installed: ExtensionPermissionSet & { id: string; permissionsFromOriginal?: boolean },
): Promise<InstallOutcome> {
  const api = window.electronAPI
  const preview = (await api.inspectExtension?.(installed.id)) as ExtensionPermissionSet | undefined
  if (!preview) throw new Error('Could not read the extension.')
  // Without the original manifest the installed set is the patched one
  // (all sites), which would hide a real increase: ask.
  const had = new Set(installed.permissionsFromOriginal ? describeExtensionPermissions(installed) : [])
  const asksMore = describeExtensionPermissions(preview).some((w) => !had.has(w))
  if (asksMore) return requestExtensionInstall(installed.id)
  // Installs the download inspect just staged.
  await api.installExtension?.(installed.id)
  return 'installed'
}
