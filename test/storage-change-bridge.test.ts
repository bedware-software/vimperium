// The same extension in two profiles: a page's storage change must reach its own profile's worker
// only (Bitwarden's login hung when the other profile's worker took them). Run with `npm test`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createStorageChangeBridge, type StorageChange } from '../src/main/extensions/storage-change-bridge.ts'

const BW = 'nngceckbapebfimnlniiiahkandclblb'
const change = (key: string): StorageChange => ({ areaName: 'local', changes: { [key]: { newValue: 1 } } })

test('a push goes to the worker of the profile the page belongs to', () => {
  const ready = new Set(['persist:profile-a', 'persist:profile-b'])
  const got: Array<[string, string]> = []
  const bridge = createStorageChangeBridge((partition, extId, c) => {
    if (!ready.has(partition)) return false
    got.push([partition, Object.keys(c.changes)[0]])
    return true
  })
  bridge.enqueue('persist:profile-b', BW, change('account'))
  assert.deepEqual(got, [['persist:profile-b', 'account']])
})

test('a queued change waits for its own profile, not the other one', async () => {
  const bridge = createStorageChangeBridge(() => false)
  bridge.enqueue('persist:profile-b', BW, change('account'))
  assert.deepEqual(await bridge.waitFor('persist:profile-a', BW, 20), {})
  assert.deepEqual(await bridge.waitFor('persist:profile-b', BW, 20), { change: change('account') })
})

test('a poll already waiting gets the change when it arrives, in order', async () => {
  const bridge = createStorageChangeBridge(() => false)
  const first = bridge.waitFor('persist:profile-a', BW, 1000)
  bridge.enqueue('persist:profile-a', BW, change('one'))
  bridge.enqueue('persist:profile-a', BW, change('two'))
  assert.deepEqual(await first, { change: change('one') })
  assert.deepEqual(await bridge.waitFor('persist:profile-a', BW, 20), { change: change('two') })
  assert.deepEqual(await bridge.waitFor('persist:profile-a', 'other-extension', 20), {})
})
