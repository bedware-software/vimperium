// The same extension in two profiles: an event must reach its own profile's worker only
// (Bitwarden's login hung when the other profile's worker took it). Run with `npm test`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ANY_PARTITION, createWorkerQueue } from '../src/main/extensions/worker-queue.ts'

const BW = 'nngceckbapebfimnlniiiahkandclblb'
const A = 'persist:profile-a'
const B = 'persist:profile-b'

test('a push goes to the worker of the profile the event belongs to', () => {
  const ready = new Set([A, B])
  const got: Array<[string, string]> = []
  const q = createWorkerQueue<string>((partition, _extId, item) => {
    if (!ready.has(partition)) return false
    got.push([partition, item])
    return true
  })
  q.enqueue(B, BW, 'login')
  assert.deepEqual(got, [[B, 'login']])
})

test('a queued event waits for its own profile, not the other one', async () => {
  const q = createWorkerQueue<string>(() => false)
  q.enqueue(B, BW, 'login')
  assert.equal(await q.waitFor(A, BW, 20), undefined)
  assert.equal(await q.waitFor(B, BW, 20), 'login')
})

test('a poll already waiting gets events in order; another extension gets nothing', async () => {
  const q = createWorkerQueue<string>(() => false)
  const first = q.waitFor(A, BW, 1000)
  q.enqueue(A, BW, 'one')
  q.enqueue(A, BW, 'two')
  assert.equal(await first, 'one')
  assert.equal(await q.waitFor(A, BW, 20), 'two')
  assert.equal(await q.waitFor(A, 'other-extension', 20), undefined)
})

test('a worker that wakes up gets what was queued while it was stopped', () => {
  let up = false
  const got: string[] = []
  const q = createWorkerQueue<string>((partition, _extId, item) => {
    if (!up || partition !== A) return false
    got.push(item)
    return true
  })
  q.enqueue(A, BW, 'one')
  q.enqueue(B, BW, 'other profile')
  q.enqueue(A, BW, 'two')
  up = true
  assert.equal(q.flush(A, BW), 2)
  assert.deepEqual(got, ['one', 'two'])
  assert.equal(q.flush(A, BW), 0)
})

test('a caller that cannot name its profile polls any profile', async () => {
  const q = createWorkerQueue<string>(() => false)
  q.enqueue(B, BW, 'login')
  assert.equal(await q.waitFor(ANY_PARTITION, BW, 20), 'login')
  const waiting = q.waitFor(ANY_PARTITION, BW, 1000)
  q.enqueue(A, BW, 'later')
  assert.equal(await waiting, 'later')
})

test('stale events are dropped, not delivered minutes later', async () => {
  let clock = 0
  const q = createWorkerQueue<string>(() => false, { maxAgeMs: 1000, now: () => clock })
  q.enqueue(A, BW, 'old')
  clock = 5000
  q.enqueue(A, BW, 'fresh')
  assert.equal(await q.waitFor(A, BW, 20), 'fresh')
  assert.equal(await q.waitFor(A, BW, 20), undefined)
})
