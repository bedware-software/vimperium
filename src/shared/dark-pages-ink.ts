// Ink — text, icons, logos — that Chromium's Auto Dark Mode leaves dark on the
// ground it has darkened, or dulls: the rules and colours. The page side is
// src/preload/dark-pages-ink.ts. No per-site rules.
//
// Chromium (measured, Electron 45): ink darker than brightness 150 gets its LAB
// lightness flipped to 110 - L, so a green already lighter than that comes out
// darker. Shapes and pictures over ICON_MAX on either side and gradient fills
// are left as they are. A mask icon is a background to it: black stays black.

/** The text colour, fill and stroke set in place of the page's: the value is it. */
export const DARK_TEXT_ATTR = 'data-vimperium-dark-text'
export const DARK_FILL_ATTR = 'data-vimperium-dark-fill'
export const DARK_LINE_ATTR = 'data-vimperium-dark-line'
/** An icon cut out of its background by a mask: 'self', 'before' or 'after',
 *  and the background's colour. */
export const DARK_MASK_ATTR = 'data-vimperium-dark-mask'
export const DARK_MASK_COLOR_ATTR = 'data-vimperium-dark-mask-color'
/** A dark logo in a picture, see-through around. */
export const DARK_LOGO_ATTR = 'data-vimperium-dark-logo'
/** Text or a small icon over something Chromium leaves light: opted out of
 *  darkening, so it keeps the page's own colour. */
export const DARK_KEEP_ATTR = 'data-vimperium-dark-keep'

/** Past this, a shape or a picture is an illustration, not ink. */
export const INK_MAX_WIDTH = 400
export const INK_MAX_HEIGHT = 160

export function darkInkCss(): string {
  const color = `attr(${DARK_MASK_COLOR_ATTR} type(<color>))`
  return [
    `[${DARK_TEXT_ATTR}] { color: attr(${DARK_TEXT_ATTR} type(<color>)) !important; }`,
    `[${DARK_FILL_ATTR}] { fill: attr(${DARK_FILL_ATTR} type(<color>)) !important; }`,
    `[${DARK_LINE_ATTR}] { stroke: attr(${DARK_LINE_ATTR} type(<color>)) !important; }`,
    // Out of darkening: a light background would be darkened.
    `[${DARK_MASK_ATTR}="self"], [${DARK_MASK_ATTR}="before"]::before, [${DARK_MASK_ATTR}="after"]::after { color-scheme: only light !important; background-color: ${color} !important; }`,
    `[${DARK_KEEP_ATTR}] { color-scheme: only light !important; }`,
    // What's inside is judged by itself. An svg's shapes go with it.
    `:where([${DARK_KEEP_ATTR}]:not(svg) > *) { color-scheme: light; }`,
    `[${DARK_LOGO_ATTR}] { filter: invert(0.93) hue-rotate(180deg) !important; }`,
  ].join('\n')
}

export type InkColor = readonly [number, number, number, number]

/** Chromium's own measure, 0..255. */
export function brightness(c: InkColor): number {
  return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]
}

/** CIE L*, 0..100. */
export function lightness(c: InkColor): number {
  const lin = (v: number): number => (v <= 10.31 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)
  const y = 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
  return y <= 0.008856 ? 903.3 * y : 116 * Math.cbrt(y) - 16
}

/** Ink Chromium would make darker than the page has it. */
export function isDulled(c: InkColor): boolean {
  return brightness(c) < 150 && lightness(c) > 57
}

/** Ink that can't be read on a dark ground. */
export function isDarkInk(c: InkColor): boolean {
  return lightness(c) < 45
}

/** Whether a ground is dark once Chromium is done with it: it darkens
 *  backgrounds brighter than 205 and leaves the rest. */
export function isDarkGround(c: InkColor): boolean {
  return brightness(c) > 205 || lightness(c) < 30
}

/** Ink Chromium makes lighter than the page has it; it darkens one past L* 55,
 *  which only helps on a light ground. */
export function isFlipped(c: InkColor): boolean {
  return brightness(c) < 150 && lightness(c) < 55
}

/** A background's colour as Chromium draws it; how dark exactly doesn't matter here. */
export function drawnGround(c: InkColor): InkColor {
  return brightness(c) > 205 ? [18, 18, 18, c[3]] : c
}

/** Whether the page's own dark ink is read better on a ground, as drawn, than
 *  the lightened one: L* and 110 - L* are equally far from 55. */
export function isLightGround(colors: InkColor[]): boolean {
  return colors.filter((c) => lightness(c) > 55).length > colors.length / 2
}

/** The colour, its hue kept, made light enough to have this brightness. */
export function brightened(c: InkColor, target: number): InkColor {
  const [r, g, b] = [c[0] / 255, c[1] / 255, c[2] / 255]
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  let l = (max + min) / 2
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1))
  const h = d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  let out = c
  while (brightness(out) < target && l < 1) {
    l = Math.min(1, l + 0.01)
    const a = s * Math.min(l, 1 - l)
    const at = (n: number): number => {
      const k = (n + h * 2) % 12
      return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
    }
    out = [at(0), at(8), at(4), c[3]]
  }
  return out
}

/** Dark ink as light as Chromium makes the ink it does flip. */
export function lightInk(c: InkColor): InkColor {
  return brightened(c, 255 * Math.min(1, (110 - lightness(c)) / 100))
}

/** A dulled colour, just past where Chromium leaves ink alone. */
export function vividInk(c: InkColor): InkColor {
  return brightened(c, 152)
}

export function cssColor(c: InkColor): string {
  return `rgb(${c[0]} ${c[1]} ${c[2]} / ${c[3]})`
}

/** Whether a picture's RGBA pixels are a dark logo's: see-through around, and
 *  what's drawn mostly dark, with no light part that would turn dark. */
export function isDarkLogo(rgba: Uint8ClampedArray | Uint8Array): boolean {
  let drawn = 0
  let dark = 0
  let light = 0
  for (let o = 0; o + 3 < rgba.length; o += 4) {
    if (rgba[o + 3] < 128) continue
    drawn++
    const l = lightness([rgba[o], rgba[o + 1], rgba[o + 2], 1])
    if (l < 35) dark++
    else if (l > 85) light++
  }
  const total = rgba.length / 4
  return drawn > total * 0.02 && drawn < total * 0.75 && dark > drawn * 0.5 && light < drawn * 0.1
}
