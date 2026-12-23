// What counts as a light backdrop left by Auto Dark Mode (src/shared/dark-pages-fixes.ts);
// the page side is checked headless by scripts/check-dark-pages.mjs and
// check-dark-pages-seafile.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isLightBackdrop, isPhoto, sampleLightness } from '../src/shared/dark-pages-fixes.ts'

test('a light wallpaper is a backdrop, a photo with a light sky is not', () => {
  assert.equal(isLightBackdrop([0.98, 0.97, 0.9, 0.98, 0.98, 0.2], true), true)
  assert.equal(isLightBackdrop([0.95, 0.9, 0.85, 0.4, 0.3, 0.5], true), false)
  // Light but far from uniform: a picture when it's a background image, fine for a canvas.
  assert.equal(isLightBackdrop([1, 0.72, 1, 0.72, 1, 0.72], true), false)
  assert.equal(isLightBackdrop([1, 0.72, 1, 0.72, 1, 0.72], false), true)
})

test('too few samples decide nothing', () => {
  assert.equal(isLightBackdrop([1, 1, 1], false), false)
})

test('samples scale CSS px to the captured image', () => {
  // 4x2 image at 2x of a 2 CSS px wide page: left half black, right half white.
  const px = (v: number): number[] => [v, v, v, 255]
  const row = [...px(0), ...px(0), ...px(255), ...px(255)]
  const bitmap = Uint8Array.from([...row, ...row])
  const [left, right] = sampleLightness(bitmap, 4, 2, { width: 2, points: [0, 0, 1.2, 0] })
  assert.equal(left, 0)
  assert.equal(right, 1)
})

/** 48 px square of RGBA pixels. */
const image = (at: (x: number, y: number) => [number, number, number, number]): Uint8Array =>
  Uint8Array.from(Array.from({ length: 48 * 48 }, (_, i) => at(i % 48, Math.floor(i / 48))).flat())
const disc = (x: number, y: number): number => Math.max(0, Math.min(1, 20 - Math.hypot(x - 24, y - 24)))

test('a nearly black photo is a photo, an avatar cut round too', () => {
  const dark = (x: number, y: number): [number, number, number] => [2 + (x >> 2), 3 + (y >> 2), 4 + ((x + y) >> 3)]
  assert.equal(isPhoto(image((x, y) => [...dark(x, y), 255]), 48), true)
  assert.equal(isPhoto(image((x, y) => [...dark(x, y), Math.hypot(x - 24, y - 24) < 23.5 ? 255 : 0]), 48), true)
})

test('a one-colour icon is not a photo, on an opaque box or without', () => {
  assert.equal(isPhoto(image((x, y) => [34, 34, 34, Math.round(255 * disc(x, y))]), 48), false)
  assert.equal(isPhoto(image((x, y) => { const v = Math.round(255 * (1 - disc(x, y))); return [v, v, v, 255] }), 48), false)
  assert.equal(isPhoto(image(() => [0, 0, 0, 255]), 48), false)
})
