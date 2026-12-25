// The page side of Dark pages' ink (rules in src/shared/dark-pages-ink.ts):
// marks the text, icons and logos Chromium leaves dark or dulls. Called for
// each element by dark-pages-fixes.ts, which watches the page.

import {
  DARK_FILL_ATTR,
  DARK_KEEP_ATTR,
  DARK_LINE_ATTR,
  DARK_LOGO_ATTR,
  DARK_MASK_ATTR,
  DARK_MASK_COLOR_ATTR,
  DARK_TEXT_ATTR,
  INK_MAX_HEIGHT,
  INK_MAX_WIDTH,
  brightness,
  cssColor,
  isDarkGround,
  isDarkInk,
  isDarkLogo,
  isDulled,
  isFlipped,
  lightInk,
  vividInk,
  type InkColor,
} from '../shared/dark-pages-ink'
import type { DarkPagesGround } from './dark-pages-ground'
import { BACKDROP_MIN_HEIGHT, BACKDROP_MIN_WIDTH, ICON_MAX } from '../shared/dark-pages-fixes'

/** An svg with more shapes is an illustration or a chart. */
const MAX_SHAPES = 60
const INK_ATTRS = [DARK_TEXT_ATTR, DARK_FILL_ATTR, DARK_LINE_ATTR, DARK_MASK_ATTR, DARK_MASK_COLOR_ATTR, DARK_LOGO_ATTR]

interface Tools {
  parseColor(value: string): InkColor | null
  /** The colour an element is drawn on, by its ancestors; null unknown. */
  groundOf(el: Element | null): InkColor | null
  imageUrl(background: string): string | null
  pixelsOf(url: string): Promise<Uint8ClampedArray | null>
  ground: DarkPagesGround
}

export interface DarkPagesInk {
  check(el: Element): void
  clear(): void
}

export function createDarkPagesInk({ parseColor, groundOf, imageUrl, pixelsOf, ground: grounds }: Tools): DarkPagesInk {
  const logos = new Map<string, Promise<boolean>>()
  const logoSeen = new WeakMap<Element, string>()

  function mark(el: Element, attr: string, color: InkColor | null): void {
    if (color) el.setAttribute(attr, cssColor(color))
    else if (el.hasAttribute(attr)) el.removeAttribute(attr)
  }

  /** Something other than its ancestors is under it: a photo it lies over. */
  function overPicture(el: Element): boolean {
    const r = el.getBoundingClientRect()
    const stack = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    for (const under of stack.slice(stack.indexOf(el) + 1)) {
      if (under.contains(el) || el.contains(under) || under instanceof SVGElement) continue
      if (/^(IMG|CANVAS|VIDEO|IFRAME)$/.test(under.tagName)) return true
      const cs = getComputedStyle(under)
      if (cs.backgroundImage !== 'none') return true
      if ((parseColor(cs.backgroundColor)?.[3] ?? 0) > 0.95) return false
    }
    return false
  }

  function hasText(el: Element): boolean {
    for (const n of el.childNodes) if (n.nodeType === Node.TEXT_NODE && n.nodeValue?.trim()) return true
    return false
  }

  /** An icon Chromium lightens any part of. */
  function isDarkIcon(svg: SVGSVGElement): boolean {
    const box = svg.getBoundingClientRect()
    if (!box.width || box.width > ICON_MAX || box.height > ICON_MAX) return false
    const shapes = [...svg.querySelectorAll('path, rect, circle, ellipse, polygon, polyline, line, use')]
    return shapes.length <= MAX_SHAPES && shapes.some((shape) => {
      const { fill, line } = paintsOf(shape)
      return (fill && isFlipped(fill)) || (line && isFlipped(line))
    })
  }

  function checkText(el: Element): void {
    const had = el.getAttribute(DARK_TEXT_ATTR)
    const read = (): InkColor | null => parseColor(getComputedStyle(el).color)
    const ours = had === null ? null : read()
    if (had !== null) el.removeAttribute(DARK_TEXT_ATTR)
    const c = read()
    // Unchanged with the mark gone: a colour transition starting from ours.
    if (had !== null && ours && c && ours.every((v, i) => v === c[i]) && parseFloat(getComputedStyle(el).transitionDuration) > 0) {
      el.setAttribute(DARK_TEXT_ATTR, had)
      return
    }
    const ink = !!c && c[3] >= 0.05 && isFlipped(c) && hasText(el)
    const ground = ink || (c && isDulled(c)) ? groundOf(el) : null
    grounds.setInk(el, ink, ground)
    if (!c || c[3] < 0.05 || !isDulled(c) || el.hasAttribute(DARK_KEEP_ATTR)) return
    if (ground && isDarkGround(ground)) mark(el, DARK_TEXT_ATTR, vividInk(c))
  }

  function paintsOf(shape: Element): { fill: InkColor | null; line: InkColor | null } {
    const cs = getComputedStyle(shape)
    const seen = (value: string): InkColor | null => {
      const c = value === 'none' ? null : parseColor(value)
      return c && c[3] > 0.05 ? c : null
    }
    return { fill: seen(cs.fill), line: parseFloat(cs.strokeWidth) > 0 ? seen(cs.stroke) : null }
  }

  /** A shape on another of its svg is read against that one, not the page. */
  function onShape(shape: Element, others: Element[]): boolean {
    const r = shape.getBoundingClientRect()
    const x = r.left + r.width / 2
    const y = r.top + r.height / 2
    for (const other of others) {
      if (other === shape) return false
      const o = other.getBoundingClientRect()
      if (o.width >= r.width && o.height >= r.height && o.left <= x && o.right >= x && o.top <= y && o.bottom >= y && paintsOf(other).fill) return true
    }
    return false
  }

  function checkShape(shape: SVGGeometryElement): void {
    mark(shape, DARK_FILL_ATTR, null)
    mark(shape, DARK_LINE_ATTR, null)
    let svg = shape.ownerSVGElement
    while (svg?.ownerSVGElement) svg = svg.ownerSVGElement
    // What a clipPath, mask or symbol holds isn't painted itself.
    if (!svg || shape.closest('defs, clipPath, mask, symbol, pattern, marker')) return
    const { fill, line } = paintsOf(shape)
    if (!fill && !line) return
    const box = shape.getBoundingClientRect()
    const big = box.width > ICON_MAX || box.height > ICON_MAX
    const of = (c: InkColor | null): InkColor | null =>
      !c ? null : big ? (isDarkInk(c) ? lightInk(c) : null) : isDulled(c) ? vividInk(c) : null
    const next = { fill: of(fill), line: of(line) }
    if (!next.fill && !next.line) return
    const frame = svg.getBoundingClientRect()
    if (frame.width > INK_MAX_WIDTH || frame.height > INK_MAX_HEIGHT) return
    const ground = groundOf(svg)
    if (!ground || !isDarkGround(ground)) return
    const shapes = [...svg.querySelectorAll('path, rect, circle, ellipse, polygon, polyline, line')]
    if (shapes.length > MAX_SHAPES || onShape(shape, shapes)) return
    // A small one others lie on keeps its colour: they were drawn to show on it.
    if (!big && shapes.length > 1) return
    if (big && overPicture(svg)) return
    mark(shape, DARK_FILL_ATTR, next.fill)
    mark(shape, DARK_LINE_ATTR, next.line)
  }

  function checkMask(el: HTMLElement): void {
    if (el.hasAttribute(DARK_MASK_ATTR)) {
      el.removeAttribute(DARK_MASK_ATTR)
      el.removeAttribute(DARK_MASK_COLOR_ATTR)
    }
    if (el.offsetWidth === 0 || el.offsetWidth > INK_MAX_WIDTH || el.offsetHeight > INK_MAX_HEIGHT) return
    for (const [kind, pseudo] of [['self', null], ['before', '::before'], ['after', '::after']] as const) {
      if (kind === 'self' && el.childElementCount > 0) continue
      const cs = getComputedStyle(el, pseudo)
      if (!cs.maskImage.includes('url(') || cs.backgroundImage !== 'none' || (pseudo && cs.content === 'none')) continue
      const c = parseColor(cs.backgroundColor)
      if (!c || c[3] < 0.05) continue
      const ground = groundOf(pseudo ? el : el.parentElement)
      const color = brightness(c) > 205 ? c
        : ground && isDarkGround(ground) && isDarkInk(c) && !overPicture(el) ? lightInk(c)
        : null
      if (!color) continue
      el.setAttribute(DARK_MASK_ATTR, kind)
      el.setAttribute(DARK_MASK_COLOR_ATTR, cssColor(color))
      return
    }
  }

  function checkLogo(el: HTMLElement): void {
    const w = el.offsetWidth
    const h = el.offsetHeight
    // Up to ICON_MAX Chromium inverts it itself; from BACKDROP_MIN_* on it's a backdrop.
    const fits = (w > ICON_MAX || h > ICON_MAX) && w > 0 && h > 0 && w <= INK_MAX_WIDTH && h <= INK_MAX_HEIGHT
      && !(w >= BACKDROP_MIN_WIDTH && h >= BACKDROP_MIN_HEIGHT)
    let url: string | null = null
    if (fits && el instanceof HTMLImageElement) url = el.complete && el.naturalWidth ? el.currentSrc : null
    else if (fits && el.childElementCount === 0 && !el.textContent?.trim()) {
      const bg = getComputedStyle(el).backgroundImage
      url = bg.includes('url(') ? imageUrl(bg) : null
    }
    if (!url) {
      logoSeen.delete(el)
      el.removeAttribute(DARK_LOGO_ATTR)
      return
    }
    if (logoSeen.get(el) === url) return
    logoSeen.set(el, url)
    el.removeAttribute(DARK_LOGO_ATTR)
    let verdict = logos.get(url)
    if (!verdict) {
      verdict = pixelsOf(url).then((p) => !!p && isDarkLogo(p), () => false)
      logos.set(url, verdict)
    }
    void verdict.then((dark) => {
      if (!dark || logoSeen.get(el) !== url || !el.isConnected) return
      const own = parseColor(getComputedStyle(el).backgroundColor)
      const ground = own && own[3] > 0.05 ? null : groundOf(el.parentElement)
      if (ground && isDarkGround(ground) && !overPicture(el)) el.setAttribute(DARK_LOGO_ATTR, '')
    })
  }

  return {
    check(el): void {
      const kept = el.hasAttribute(DARK_KEEP_ATTR)
      // Our own opting out isn't the page's.
      if (kept) el.removeAttribute(DARK_KEEP_ATTR)
      const scheme = getComputedStyle(el).colorScheme
      if (kept) el.setAttribute(DARK_KEEP_ATTR, '')
      // Chromium leaves these to the page: its own dark theme, or opted out.
      // A <meta> is the root's scheme without showing in its style.
      const declared = scheme === 'normal'
        ? document.querySelector<HTMLMetaElement>('meta[name="color-scheme" i]')?.content ?? '' : scheme
      if (/\b(dark|only)\b/i.test(declared) && !el.hasAttribute(DARK_MASK_ATTR)) {
        for (const attr of INK_ATTRS) el.removeAttribute(attr)
        logoSeen.delete(el)
        grounds.setInk(el, false, null)
        return
      }
      if (el instanceof SVGGeometryElement) checkShape(el)
      else if (el instanceof SVGSVGElement && !el.ownerSVGElement) grounds.setInk(el, isDarkIcon(el), groundOf(el))
      else if (el instanceof HTMLElement) {
        grounds.note(el)
        checkText(el)
        checkMask(el)
        checkLogo(el)
      }
    },
    clear(): void {
      for (const attr of INK_ATTRS) for (const el of document.querySelectorAll(`[${attr}]`)) el.removeAttribute(attr)
    },
  }
}
