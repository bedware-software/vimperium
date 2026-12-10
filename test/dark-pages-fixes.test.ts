// What counts as a light backdrop left by Auto Dark Mode (src/shared/dark-pages-fixes.ts);
// the page side is checked headless by scripts/check-dark-pages.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isLightBackdrop, sampleLightness } from '../src/shared/dark-pages-fixes.ts'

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
