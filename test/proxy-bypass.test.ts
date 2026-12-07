// `<-loopback>` must never reach Chromium: it sends localhost through the proxy (src/shared/proxy-bypass.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withoutLoopbackOverride } from '../src/shared/proxy-bypass.ts'

test('drops <-loopback> and keeps the rest in order', () => {
  assert.equal(withoutLoopbackOverride('<-loopback>'), '')
  assert.equal(withoutLoopbackOverride(' <-LOOPBACK> ; *.internal, 10.0.0.0/8 ;'), '*.internal;10.0.0.0/8')
  assert.equal(withoutLoopbackOverride('127.0.0.1;<-loopback>;localhost'), '127.0.0.1;localhost')
})

test('empty and missing lists stay empty', () => {
  assert.equal(withoutLoopbackOverride(''), '')
  assert.equal(withoutLoopbackOverride(undefined), '')
  assert.equal(withoutLoopbackOverride(null), '')
})
