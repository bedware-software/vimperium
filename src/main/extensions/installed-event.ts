// chrome.runtime.onInstalled for extension workers: Electron never fires it. Main decides the
// reason and hands it over in the worker's hello reply; sw-shim.ts (onInstalledEvent) delivers it.
// Bitwarden turns its in-field autofill menu on only from onInstalled({ reason: 'install' }).
import Store from 'electron-store'
import { log } from '../log'
import { getExtensionInstallInfo } from './manager'
import { addHelloExtras } from './sw-bridge'

interface Told {
  version: string
  installedAt: number
}

/** Per `${partition}\n${extId}`: the install the profile's worker was last told about. */
const store = new Store<{ since: number; told: Record<string, Told> }>({
  name: 'vimperium-extension-installed',
  defaults: { since: 0, told: {} },
})

// Extensions installed before this existed get no 'install': Bitwarden's opens its welcome
// tab, and their state already holds whatever the first run would have set.
if (!store.get('since')) store.set('since', Date.now())

type InstalledDetails = { reason: 'install' } | { reason: 'update'; previousVersion: string }

/** Records the current install as told, so each install or update is delivered once per profile.
 *  A profile created later gets no 'install' for extensions older than `since`: known gap. */
export function takeInstalledDetails(partition: string, extId: string): InstalledDetails | null {
  const info = getExtensionInstallInfo(extId)
  if (!info) return null
  const key = `${partition}\n${extId}`
  const told = store.get('told')
  const prev = told[key]
  if (prev && prev.version === info.version && prev.installedAt === info.installedAt) return null
  store.set('told', { ...told, [key]: info })
  let details: InstalledDetails | null
  if (!prev) details = info.installedAt >= store.get('since') ? { reason: 'install' } : null
  else if (prev.version !== info.version) details = { reason: 'update', previousVersion: prev.version }
  else details = { reason: 'install' }
  if (details) log.info('extensions: onInstalled', { partition, extId, ...details, version: info.version })
  return details
}

export function initInstalledEvent(): void {
  addHelloExtras((ctx) => ({ installed: takeInstalledDetails(ctx.partition, ctx.extensionId) }))
}
