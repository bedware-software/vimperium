// Browser state extensions change through Chrome APIs the library only stubs:
// chrome.privacy values and optional permissions granted at runtime. Both
// persist here, per profile (partition) as in Chrome: profiles exist to keep
// these apart. chrome-extensions-bridge.ts serves the API calls, index.ts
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

type PrivacyByExtension = Record<string, Record<string, { value: SettingValue; setAt: number }>>
type GrantsByExtension = Record<string, OptionalGrant>

interface Persisted {
  /** Before profiles were kept apart: one set for all. A profile without its own entry starts from it. */
  privacy: PrivacyByExtension
  grants: GrantsByExtension
  privacyByPartition: Record<string, PrivacyByExtension>
  grantsByPartition: Record<string, GrantsByExtension>
}

const store = new Store<Persisted>({
  name: 'vimperium-extension-settings',
  defaults: { privacy: {}, grants: {}, privacyByPartition: {}, grantsByPartition: {} },
})

function privacyOf(partition: string): PrivacyByExtension {
  return store.get('privacyByPartition')[partition] ?? store.get('privacy')
}

function setPrivacyOf(partition: string, privacy: PrivacyByExtension): void {
  store.set('privacyByPartition', { ...store.get('privacyByPartition'), [partition]: privacy })
}

function grantsOf(partition: string): GrantsByExtension {
  return store.get('grantsByPartition')[partition] ?? store.get('grants')
}

function setGrantsOf(partition: string, grants: GrantsByExtension): void {
  store.set('grantsByPartition', { ...store.get('grantsByPartition'), [partition]: grants })
}

type PrivacyListener = (setting: string, partition: string | null) => void
const privacyListeners: PrivacyListener[] = []

/** Called with the setting's name whenever its effective value or controller
 *  may have changed in `partition` (null: in every profile). */
export function onPrivacySettingChanged(listener: PrivacyListener): void {
  privacyListeners.push(listener)
}

function firePrivacyChanged(setting: string, partition: string | null): void {
  for (const listener of privacyListeners) {
    try {
      listener(setting, partition)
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
export function privacyController(
  partition: string,
  setting: string,
): { extensionId: string; name: string; value: SettingValue } | null {
  const privacy = privacyOf(partition)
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
  partition: string,
  extensionId: string,
  setting: string,
  browserValue?: SettingValue,
): { value: SettingValue; levelOfControl: LevelOfControl } {
  const controller = privacyController(partition, setting)
  if (controller) {
    return {
      value: controller.value,
      levelOfControl: controller.extensionId === extensionId ? 'controlled_by_this_extension' : 'controlled_by_other_extensions',
    }
  }
  return { value: browserValue ?? PRIVACY_DEFAULTS[setting], levelOfControl: 'controllable_by_this_extension' }
}

/** Throws Chrome's errors for a value of the wrong type. */
export function setPrivacySetting(partition: string, extensionId: string, setting: string, value: unknown): void {
  if (typeof value !== typeof PRIVACY_DEFAULTS[setting]) {
    throw new Error(`Invalid value for privacy.${setting}: expected ${typeof PRIVACY_DEFAULTS[setting]}`)
  }
  const privacy = { ...privacyOf(partition) }
  privacy[extensionId] = { ...privacy[extensionId], [setting]: { value: value as SettingValue, setAt: Date.now() } }
  setPrivacyOf(partition, privacy)
  firePrivacyChanged(setting, partition)
}

export function clearPrivacySetting(partition: string, extensionId: string, setting: string): void {
  const privacy = { ...privacyOf(partition) }
  if (!privacy[extensionId]?.[setting]) return
  const own = { ...privacy[extensionId] }
  delete own[setting]
  if (Object.keys(own).length > 0) privacy[extensionId] = own
  else delete privacy[extensionId]
  setPrivacyOf(partition, privacy)
  firePrivacyChanged(setting, partition)
}

/** An extension was disabled or uninstalled: its settings stop counting
 *  (listExtensions no longer has it enabled); an uninstall also forgets them
 *  and its grants. */
export function extensionSettingsDeactivated(extensionId: string, uninstalled: boolean): void {
  const byPartition = store.get('privacyByPartition')
  const touched = new Set<string>()
  for (const privacy of [store.get('privacy'), ...Object.values(byPartition)]) {
    for (const setting of Object.keys(privacy[extensionId] ?? {})) touched.add(setting)
  }
  if (uninstalled) {
    const drop = <T>(m: Record<string, T>): Record<string, T> => {
      const next = { ...m }
      delete next[extensionId]
      return next
    }
    store.set('privacy', drop(store.get('privacy')))
    store.set('grants', drop(store.get('grants')))
    const privacyByPartition: Record<string, PrivacyByExtension> = {}
    for (const [p, v] of Object.entries(byPartition)) privacyByPartition[p] = drop(v)
    store.set('privacyByPartition', privacyByPartition)
    const grantsByPartition: Record<string, GrantsByExtension> = {}
    for (const [p, v] of Object.entries(store.get('grantsByPartition'))) grantsByPartition[p] = drop(v)
    store.set('grantsByPartition', grantsByPartition)
  }
  for (const setting of touched) firePrivacyChanged(setting, null)
}

export function optionalGrant(partition: string, extensionId: string): OptionalGrant {
  return grantsOf(partition)[extensionId] ?? { permissions: [], origins: [] }
}

export function recordOptionalGrant(partition: string, extensionId: string, request: Partial<OptionalGrant>): void {
  const current = optionalGrant(partition, extensionId)
  const next: OptionalGrant = {
    permissions: [...new Set([...current.permissions, ...(request.permissions ?? [])])],
    origins: [...new Set([...current.origins, ...(request.origins ?? [])])],
  }
  setGrantsOf(partition, { ...grantsOf(partition), [extensionId]: next })
}

export function revokeOptionalGrant(partition: string, extensionId: string, request: Partial<OptionalGrant>): void {
  const current = optionalGrant(partition, extensionId)
  const next: OptionalGrant = {
    permissions: current.permissions.filter((p) => !request.permissions?.includes(p)),
    origins: current.origins.filter((o) => !request.origins?.includes(o)),
  }
  setGrantsOf(partition, { ...grantsOf(partition), [extensionId]: next })
}
