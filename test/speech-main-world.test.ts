// The page's SpeechRecognition (src/preload/speech-main-world.ts) against a fake bridge: what reaches main and the
// page's events when stop or abort come before Starshoy has answered start.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mainWorldSpeech } from '../src/preload/speech-main-world.ts'

/* eslint-disable @typescript-eslint/no-explicit-any */
const g = globalThis as any
g.window = g
g.document = { documentElement: { lang: 'ru' }, title: 'test' }

const sent: string[] = []
let answer: (r: unknown) => void = () => {}
let emit: (evt: unknown) => void = () => {}
mainWorldSpeech(
  () => new Promise((r) => (answer = r)),
  (id) => sent.push('stop ' + id),
  (id) => sent.push('abort ' + id),
  async () => 'available',
  (fn) => (emit = fn),
)

function recognition() {
  sent.length = 0
  const rec = new g.SpeechRecognition()
  const events: string[] = []
  for (const t of ['start', 'end', 'error', 'result']) {
    rec.addEventListener(t, (e: any) => events.push(t === 'error' ? 'error:' + e.error : t))
  }
  rec.start()
  return { rec, events }
}
const tick = () => new Promise((r) => setTimeout(r, 0))

test('stop before Starshoy answers start cancels it and ends the recognition', async () => {
  const { rec, events } = recognition()
  rec.stop()
  assert.equal(sent.length, 1)
  assert.match(sent[0], /^abort s-/)
  assert.deepEqual(events, ['end'])
  rec.stop()
  assert.equal(sent.length, 1)
  answer({ ok: true })
  await tick()
  assert.deepEqual(events, ['end'])
  rec.start()
  assert.equal(sent.length, 1)
})

test('abort before Starshoy answers start cancels it with the aborted error', async () => {
  const { rec, events } = recognition()
  rec.abort()
  assert.match(sent[0], /^abort s-/)
  assert.deepEqual(events, ['error:aborted', 'end'])
  answer({ ok: true })
  await tick()
  assert.deepEqual(events, ['error:aborted', 'end'])
})

test('stop after start reaches Starshoy once, and its final ends the recognition', async () => {
  const { rec, events } = recognition()
  answer({ ok: true })
  await tick()
  rec.stop()
  rec.stop()
  assert.equal(sent.length, 1)
  assert.match(sent[0], /^stop s-/)
  const session = sent[0].slice('stop '.length)
  emit({ event: 'final', session, text: 'привет' })
  emit({ event: 'end', session })
  assert.deepEqual(events, ['start', 'result', 'end'])
})
