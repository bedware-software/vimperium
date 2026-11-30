// Browser state extensions change through Chrome APIs the library only stubs:
// chrome.privacy values and optional permissions granted at runtime. Both
// persist here; chrome-extensions-bridge.ts serves the API calls, index.ts
// reverts an extension's settings when it goes away.

import Store from 'electron-store'
import { listExtensions } from './manager'
import { log } from '../log'

type SettingValue = boolean | string

/** chrome.privacy settings the library preload exposes, with Chrome's defaults. */
const PRIVACY_DEFAULTS: Record<string, SettingValue> = {
  networkPredictionEnabled: true,
  webRTCIPHandlingPolicy: 'default',
  autofillAddressEnabled: true,
  autofillCreditCardEnabled: true,
  passwordSavingEnabled: true,
  hyperlinkAuditingEnabled: true,
}

export type LevelOfControl =
  | 'not_controllable'
  | 'controlled_by_other_extensions'
  | 'controllable_by_this_extension'
  | 'controlled_by_this_extension'

export interface OptionalGrant {
  permissions: string[]
  origins: string[]
}

interface Persisted {
  privacy: Record<string, Record<string, { value: SettingValue; setAt: number }>>
  grants: Record<string, OptionalGrant>
}

const store = new Store<Persisted>({
  name: 'vimperium-extension-settings',
  defaults: { privacy: {}, grants: {} },
})

type PrivacyListener = (setting: string) => void
const privacyListeners: PrivacyListener[] = []

/** Called with the setting's name whenever its effective value or controller
 *  may have changed. */
export function onPrivacySettingChanged(listener: PrivacyListener): void {
  privacyListeners.push(listener)
}

function firePrivacyChanged(setting: string): void {
  for (const listener of privacyListeners) {
    try {
      listener(setting)
    } catch (err) {
      log.warn('extensions: privacy listener threw', { setting, err: String(err) })
    }
  }
}

export function isPrivacySetting(name: unknown): name is string {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(PRIVACY_DEFAULTS, name)
}

/** The extension whose value is in force: as in Chrome, among enabled
 *  extensions that set it, the one installed last. */
export function privacyController(setting: string): { extensionId: string; name: string; value: SettingValue } | null {
  const privacy = store.get('privacy')
  const enabled = listExtensions().filter((e) => e.enabled)
  for (let i = enabled.length - 1; i >= 0; i--) {
    const entry = privacy[enabled[i].id]?.[setting]
    if (entry) return { extensionId: enabled[i].id, name: enabled[i].name, value: entry.value }
  }
  return null
}

/** chrome.privacy.<group>.<setting>.get for one extension. `browserValue` is
 *  Vimperium's own value when no extension controls it. */
export function getPrivacySetting(
  extensionId: string,
  setting: string,
  browserValue?: SettingValue,
): { value: SettingValue; levelOfControl: LevelOfControl } {
  const controller = privacyController(setting)
  if (controller) {
    return {
      value: controller.value,
      levelOfControl: controller.extensionId === extensionId ? 'controlled_by_this_extension' : 'controlled_by_other_extensions',
    }
  }
  return { value: browserValue ?? PRIVACY_DEFAULTS[setting], levelOfControl: 'controllable_by_this_extension' }
}

/** Throws Chrome's errors for a value of the wrong type. */
export function setPrivacySetting(extensionId: string, setting: string, value: unknown): void {
  if (typeof value !== typeof PRIVACY_DEFAULTS[setting]) {
    throw new Error(`Invalid value for privacy.${setting}: expected ${typeof PRIVACY_DEFAULTS[setting]}`)
  }
  const privacy = { ...store.get('privacy') }
  privacy[extensionId] = { ...privacy[extensionId], [setting]: { value: value as SettingValue, setAt: Date.now() } }
  store.set('privacy', privacy)
  firePrivacyChanged(setting)
}

export function clearPrivacySetting(extensionId: string, setting: string): void {
  const privacy = { ...store.get('privacy') }
  if (!privacy[extensionId]?.[setting]) return
  const own = { ...privacy[extensionId] }
  delete own[setting]
  if (Object.keys(own).length > 0) privacy[extensionId] = own
  else delete privacy[extensionId]
  store.set('privacy', privacy)
  firePrivacyChanged(setting)
}

/** An extension was disabled or uninstalled: its settings stop counting
 *  (listExtensions no longer has it enabled); an uninstall also forgets them
 *  and its grants. */
export function extensionSettingsDeactivated(extensionId: string, uninstalled: boolean): void {
  const own = store.get('privacy')[extensionId]
  if (uninstalled) {
    const privacy = { ...store.get('privacy') }
    delete privacy[extensionId]
    store.set('privacy', privacy)
    const grants = { ...store.get('grants') }
    delete grants[extensionId]
    store.set('grants', grants)
  }
  for (const setting of Object.keys(own ?? {})) firePrivacyChanged(setting)
}

export function optionalGrant(extensionId: string): OptionalGrant {
  return store.get('grants')[extensionId] ?? { permissions: [], origins: [] }
}

export function recordOptionalGrant(extensionId: string, request: Partial<OptionalGrant>): void {
  const current = optionalGrant(extensionId)
  const next: OptionalGrant = {
    permissions: [...new Set([...current.permissions, ...(request.permissions ?? [])])],
    origins: [...new Set([...current.origins, ...(request.origins ?? [])])],
  }
  store.set('grants', { ...store.get('grants'), [extensionId]: next })
}

export function revokeOptionalGrant(extensionId: string, request: Partial<OptionalGrant>): void {
  const current = optionalGrant(extensionId)
  const next: OptionalGrant = {
    permissions: current.permissions.filter((p) => !request.permissions?.includes(p)),
    origins: current.origins.filter((o) => !request.origins?.includes(o)),
  }
  store.set('grants', { ...store.get('grants'), [extensionId]: next })
}
