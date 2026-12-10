// What Chromium's Auto Dark Mode leaves light, and how Dark pages darkens it
// after all: the page side is src/preload/dark-pages-fixes.ts, the pixel
// sampling it asks for is in main/dark-pages.ts. No per-site rules: only
// heuristics on computed styles and on what the page actually painted.

/** A large light area Chromium doesn't darken: a background image ('dim':
 *  a dark inset shadow over it, under the content), a canvas / svg ('invert':
 *  a filter on the leaf itself), or a background image on the element's
 *  ::before / ::after ('before' / 'after': the filter on the pseudo, which
 *  holds nothing else). An image backdrop is 'hold' / 'hold-before' /
 *  'hold-after' from before its first paint until its file is classified. */
export const DARK_BACKDROP_ATTR = 'data-vimperium-dark-backdrop'
/** A border drawn in the colour of what's behind the element (the ring that
 *  cuts a badge out of an avatar): Chromium keeps a light border light, as if
 *  it were text. The value is the border's width; an outline of the same
 *  colour over it is darkened like a background. */
export const DARK_CUTOUT_ATTR = 'data-vimperium-dark-cutout'
export const DARK_CUTOUT_COLOR_ATTR = 'data-vimperium-dark-cutout-color'
/** The same ring drawn by an svg shape's stroke: Chromium keeps a light
 *  stroke light and lightens a dark one, so the shape is inverted after it. */
export const DARK_STROKE_ATTR = 'data-vimperium-dark-stroke'

export function darkFixesCss(): string {
  // #121212 is what Chromium darkens white to; invert(.93) takes white there.
  return [
    // Held until its image is classified: the background under it shows, which
    // Chromium has darkened — neither a white flash nor a photo dimmed.
    `[${DARK_BACKDROP_ATTR}="hold"], [${DARK_BACKDROP_ATTR}="hold-before"]::before, [${DARK_BACKDROP_ATTR}="hold-after"]::after { background-image: none !important; }`,
    `[${DARK_BACKDROP_ATTR}="dim"] { box-shadow: inset 0 0 0 100vmax rgb(18 18 18 / 0.9) !important; }`,
    `[${DARK_BACKDROP_ATTR}="invert"], [${DARK_STROKE_ATTR}], [${DARK_BACKDROP_ATTR}="before"]::before, [${DARK_BACKDROP_ATTR}="after"]::after { filter: invert(0.93) hue-rotate(180deg) !important; }`,
    `[${DARK_CUTOUT_ATTR}] { outline: attr(${DARK_CUTOUT_ATTR} type(<length>)) solid attr(${DARK_CUTOUT_COLOR_ATTR} type(<color>)) !important;`
      + ` outline-offset: calc(-1 * attr(${DARK_CUTOUT_ATTR} type(<length>))) !important; }`,
  ].join('\n')
}

/** Lightness 0..1 of each pixel of a decoded RGBA image laid over an opaque
 *  `under` colour and seen at `opacity`, for isLightBackdrop. */
export function imageLightness(rgba: Uint8ClampedArray | Uint8Array, under: [number, number, number], opacity = 1): number[] {
  const out: number[] = []
  for (let o = 0; o + 3 < rgba.length; o += 4) {
    const a = rgba[o + 3] / 255
    let l = 0
    for (const [i, w] of [[0, 0.3], [1, 0.4], [2, 0.3]] as const) l += w * (a * rgba[o + i] + (1 - a) * under[i])
    out.push((opacity * l) / 255)
  }
  return out
}

/** Smallest backdrop worth a look, in CSS px. */
export const BACKDROP_MIN_WIDTH = 240
export const BACKDROP_MIN_HEIGHT = 160

export interface SampleRequest {
  /** The page's innerWidth: the scale between CSS px and the captured image. */
  width: number
  /** x, y pairs in CSS px of the viewport. */
  points: number[]
}

/** Lightness 0..1 of each point in a captured BGRA (or RGBA) bitmap; red and
 *  blue weigh the same, so the channel order doesn't matter. */
export function sampleLightness(bitmap: Uint8Array, imgWidth: number, imgHeight: number, req: SampleRequest): number[] {
  const scale = imgWidth / Math.max(1, req.width)
  const out: number[] = []
  for (let i = 0; i + 1 < req.points.length; i += 2) {
    const x = Math.min(imgWidth - 2, Math.max(0, Math.round(req.points[i] * scale)))
    const y = Math.min(imgHeight - 2, Math.max(0, Math.round(req.points[i + 1] * scale)))
    let sum = 0
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const o = ((y + dy) * imgWidth + x + dx) * 4
      sum += 0.3 * bitmap[o] + 0.4 * bitmap[o + 1] + 0.3 * bitmap[o + 2]
    }
    out.push(sum / 4 / 255)
  }
  return out
}

/** A backdrop still light after Chromium painted it: most samples light and,
 *  for a background image (often a photo), nearly uniform — a wallpaper, not
 *  a picture. */
export function isLightBackdrop(samples: number[], uniform: boolean): boolean {
  if (samples.length < 4) return false
  const light = samples.filter((l) => l > 0.7)
  if (light.length < samples.length * 0.75) return false
  if (!uniform) return true
  const mean = light.reduce((a, b) => a + b, 0) / light.length
  const sd = Math.sqrt(light.reduce((a, b) => a + (b - mean) ** 2, 0) / light.length)
  return sd < 0.08
}
