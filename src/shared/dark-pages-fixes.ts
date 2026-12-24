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

/** A picture Chromium would take for an icon and invert (see isPhoto): the
 *  element itself ('self'), or its ::before / ::after. */
export const DARK_PHOTO_ATTR = 'data-vimperium-dark-photo'

/** Chromium leaves a page light when its root declares a dark color-scheme
 *  ("it has a dark theme of its own") or 'only light', whatever it paints: this
 *  takes the declaration back (src/preload/dark-pages-tone.ts). A plain 'light'
 *  is darkened; 'only light' is what opts out. */
export const LIGHT_SCHEME_CSS = 'html, body { color-scheme: light !important; }'

/** The page's bare canvas drawn by its root: the comfort filter is the root's
 *  and doesn't reach the colour Chromium puts under a page, which would show as
 *  black strips by the page's grey. `Canvas` goes by the root's color-scheme. */
export const BARE_CANVAS_CSS = 'html { background-color: Canvas; }'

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
    // Opts the element out of darkening; what's inside it stays in.
    `[${DARK_PHOTO_ATTR}="self"], [${DARK_PHOTO_ATTR}="before"]::before, [${DARK_PHOTO_ATTR}="after"]::after { color-scheme: only light !important; }`,
    `[${DARK_PHOTO_ATTR}="self"] > * { color-scheme: light; }`,
  ].join('\n')
}

/** Largest side, in CSS px, of an image Chromium may take for an icon
 *  (paint_auto_dark_mode.cc, kMaxImageLength). */
export const ICON_MAX = 64

/** Whether a small image's RGBA pixels are a photo's. Chromium goes by how many
 *  colours there are, so a dark photo is an icon to it and gets inverted. A
 *  photo is mostly opaque and its neighbouring pixels differ a little nearly
 *  everywhere; an icon is flat but for its edges. */
export function isPhoto(rgba: Uint8ClampedArray | Uint8Array, width: number): boolean {
  const height = Math.floor(rgba.length / 4 / width)
  let opaque = 0
  let pairs = 0
  let shaded = 0
  const at = (x: number, y: number): number => (y * width + x) * 4
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = at(x, y)
      if (rgba[o + 3] < 250) continue
      opaque++
      for (const p of [x + 1 < width ? at(x + 1, y) : -1, y + 1 < height ? at(x, y + 1) : -1]) {
        if (p < 0 || rgba[p + 3] < 250) continue
        pairs++
        const diff = Math.abs(rgba[o] - rgba[p]) + Math.abs(rgba[o + 1] - rgba[p + 1]) + Math.abs(rgba[o + 2] - rgba[p + 2])
        if (diff > 0 && diff <= 48) shaded++
      }
    }
  }
  return opaque >= width * height * 0.6 && pairs > 0 && shaded / pairs > 0.3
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
