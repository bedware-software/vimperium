// What dark text and small icons lie on once Chromium has darkened the page:
// it lightens them everywhere, also over a picture, a video or a mid-tone card
// it leaves light. There they keep the page's own colour (DARK_KEEP_ATTR). The
// rules are in src/shared/dark-pages-ink.ts; dark-pages-ink.ts hands the
// elements over, dark-pages-fixes.ts says when the page changed.

import { DARK_KEEP_ATTR, DARK_LOGO_ATTR, drawnGround, isLightGround, type InkColor } from '../shared/dark-pages-ink'
import { DARK_BACKDROP_ATTR, ICON_MAX } from '../shared/dark-pages-fixes'

export interface Picture { pixels: Uint8ClampedArray; side: number; width: number; height: number }

interface Tools {
  parseColor(value: string): InkColor | null
  imageUrl(background: string): string | null
  /** The file's pixels; null when it can't be had. */
  pictureOf(url: string): Promise<Picture | null>
  /** Throws for one from another origin. */
  drawnPicture(source: HTMLImageElement | HTMLVideoElement): Picture | null
  /** An element's verdict changed. */
  onChange(el: Element): void
}

export interface DarkPagesGround {
  /** An element with dark ink of its own (`ink`), on this flat colour if known. */
  setInk(el: Element, ink: boolean, flat: InkColor | null): void
  /** Look whether an element paints something others may lie on. */
  note(el: HTMLElement): void
  schedule(): void
  clear(): void
}

const PASS_DELAY_MS = 60
const PASS_GAP_MS = 400
/** Screens above and below the viewport that are judged ahead. */
const AHEAD = 3
const COLUMNS = 8
const ROWS = 4
const MAX_PICTURES = 300
const COLOR = /\b(?:rgba?|color|lab|lch|oklab|oklch)\([^()]*\)/g

type Box = { left: number; top: number; width: number; height: number }
type Point = { x: number; y: number }
/** The colours of a layer at each point; 'wait' its file is on the way,
 *  null it can't be told. */
type Layer = InkColor[] | 'wait' | null

function covers(r: Box, x: number, y: number): boolean {
  return r.left <= x && r.left + r.width >= x && r.top <= y && r.top + r.height >= y
}

/** A CSS list split at its own commas, not those inside a function. */
function listOf(value: string): string[] {
  const out: string[] = []
  let depth = 0
  let from = 0
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '(') depth++
    else if (value[i] === ')') depth--
    else if (value[i] === ',' && depth === 0) {
      out.push(value.slice(from, i).trim())
      from = i + 1
    }
  }
  out.push(value.slice(from).trim())
  return out
}

/** Where a position puts a picture that has `room` left over. */
function offset(value: string | undefined, room: number): number {
  const n = parseFloat(value ?? '')
  if (Number.isNaN(n)) return room / 2
  return value?.endsWith('%') ? (room * n) / 100 : n
}

export function createDarkPagesGround({ parseColor, imageUrl, pictureOf, drawnPicture, onChange }: Tools): DarkPagesGround {
  const inks = new Set<Element>()
  const flats = new WeakMap<Element, boolean>()
  /** By a picture under it: goes before the flat colour's verdict. */
  const verdicts = new WeakMap<Element, boolean>()
  /** Everything with a background of its own; the value: with an image in it. */
  const paints = new Map<Element, boolean>()
  const pictures = new Map<string, Picture | 'wait' | null>()
  let timer: ReturnType<typeof setTimeout> | null = null
  let lastPass = 0

  function settle(el: Element): void {
    const keep = inks.has(el) && (verdicts.get(el) ?? flats.get(el) ?? false)
    if (keep === el.hasAttribute(DARK_KEEP_ATTR)) return
    el.toggleAttribute(DARK_KEEP_ATTR, keep)
    onChange(el)
  }

  function schedule(): void {
    if (timer) return
    timer = setTimeout(() => {
      timer = null
      lastPass = Date.now()
      if (!document.hidden) pass()
    }, Math.max(PASS_DELAY_MS, lastPass + PASS_GAP_MS - Date.now()))
  }

  function fileOf(url: string): Picture | 'wait' | null {
    const known = pictures.get(url)
    if (known !== undefined) return known
    if (pictures.size >= MAX_PICTURES) pictures.delete(pictures.keys().next().value as string)
    pictures.set(url, 'wait')
    void pictureOf(url).catch(() => null).then((p) => {
      pictures.set(url, p)
      schedule()
    })
    return 'wait'
  }

  function pixelsAt(p: Picture, drawn: Box, points: Point[], repeatX: boolean, repeatY: boolean): InkColor[] {
    return points.map(({ x, y }) => {
      let u = (x - drawn.left) / drawn.width
      let v = (y - drawn.top) / drawn.height
      if (repeatX) u -= Math.floor(u)
      if (repeatY) v -= Math.floor(v)
      if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return [0, 0, 0, 0]
      const o = (Math.min(p.side - 1, Math.floor(v * p.side)) * p.side + Math.min(p.side - 1, Math.floor(u * p.side))) * 4
      return [p.pixels[o], p.pixels[o + 1], p.pixels[o + 2], p.pixels[o + 3] / 255]
    })
  }

  /** An <img>'s or a video's frame, as object-fit lays it. */
  function replacedLayer(el: HTMLImageElement | HTMLVideoElement, box: Box, points: Point[]): Layer {
    let p: Picture | 'wait' | null
    if (el instanceof HTMLImageElement) {
      if (!el.complete || !el.naturalWidth) return points.map(() => [0, 0, 0, 0])
      p = pictures.get(el.currentSrc) ?? null
      if (!p) {
        try { p = drawnPicture(el) } catch { p = fileOf(el.currentSrc) }
        if (p && p !== 'wait') pictures.set(el.currentSrc, p)
      }
    } else if (el.poster && (el.readyState < 2 || (el.paused && el.currentTime === 0))) p = fileOf(el.poster)
    else if (el.readyState < 2) return points.map(() => [0, 0, 0, 0])
    else {
      // A frame of another origin can't be read. It is opaque, so the page's
      // colour was picked to be read on it.
      try { p = drawnPicture(el) } catch { return points.map(() => [255, 255, 255, 1]) }
    }
    if (!p || p === 'wait') return p
    const cs = getComputedStyle(el)
    let w = box.width
    let h = box.height
    if (cs.objectFit !== 'fill') {
      const fits = [box.width / p.width, box.height / p.height]
      const scale = cs.objectFit === 'cover' ? Math.max(...fits) : cs.objectFit === 'none' ? 1
        : cs.objectFit === 'scale-down' ? Math.min(1, ...fits) : Math.min(...fits)
      w = p.width * scale
      h = p.height * scale
    }
    const [px, py] = cs.objectPosition.split(' ')
    const drawn = { left: box.left + offset(px, box.width - w), top: box.top + offset(py, box.height - h), width: w, height: h }
    return pixelsAt(p, drawn, points, false, false)
  }

  function over(top: InkColor[], under: InkColor[]): InkColor[] {
    return top.map((t, i) => {
      const u = under[i]
      const a = t[3] + u[3] * (1 - t[3])
      if (a === 0) return [0, 0, 0, 0]
      const mix = (n: 0 | 1 | 2): number => (t[n] * t[3] + u[n] * u[3] * (1 - t[3])) / a
      return [mix(0), mix(1), mix(2), a]
    })
  }

  function backgroundLayer(cs: CSSStyleDeclaration, box: Box, points: Point[]): Layer {
    const flat = drawnGround(parseColor(cs.backgroundColor) ?? [0, 0, 0, 0])
    let out: InkColor[] = points.map(() => flat)
    if (cs.backgroundImage === 'none') return out
    const images = listOf(cs.backgroundImage)
    const at = (value: string, i: number): string => {
      const all = listOf(value)
      return all[i % all.length]
    }
    for (let i = images.length - 1; i >= 0; i--) {
      if (!images[i].includes('url(')) {
        const stops = (images[i].match(COLOR) ?? []).map((c) => parseColor(c)).filter((c) => c !== null).map(drawnGround)
        const alpha = stops.reduce((a, c) => a + c[3], 0)
        if (!alpha) continue
        const mean = (n: 0 | 1 | 2): number => stops.reduce((a, c) => a + c[n] * c[3], 0) / alpha
        const color: InkColor = [mean(0), mean(1), mean(2), alpha / stops.length]
        out = over(points.map(() => color), out)
        continue
      }
      const url = imageUrl(images[i])
      const p = url ? fileOf(url) : null
      if (!p || p === 'wait') return p
      const size = at(cs.backgroundSize, i)
      let w = p.width
      let h = p.height
      if (size === 'cover' || size === 'contain') {
        const scale = Math[size === 'cover' ? 'max' : 'min'](box.width / w, box.height / h)
        w *= scale
        h *= scale
      } else {
        const [sw, sh = 'auto'] = size.split(' ')
        const side = (value: string, whole: number): number | null =>
          value === 'auto' ? null : value.endsWith('%') ? (whole * parseFloat(value)) / 100 : parseFloat(value) || null
        const [aw, ah] = [side(sw, box.width), side(sh, box.height)]
        if (aw || ah) [w, h] = [aw ?? (w * (ah ?? h)) / h, ah ?? (h * (aw ?? w)) / w]
      }
      const [px, py] = at(cs.backgroundPosition, i).split(' ')
      const [rx, ry = rx] = at(cs.backgroundRepeat, i).split(' ')
      const drawn = { left: box.left + offset(px, box.width - w), top: box.top + offset(py, box.height - h), width: w, height: h }
      out = over(pixelsAt(p, drawn, points, !/no-repeat|repeat-y/.test(rx), !/no-repeat|repeat-x/.test(ry)), out)
    }
    return out
  }

  /** A pseudo-element laid over the whole of its host. */
  function fills(cs: CSSStyleDeclaration, box: Box): boolean {
    return cs.content !== 'none' && cs.display !== 'none' && parseFloat(cs.width) >= box.width * 0.9 && parseFloat(cs.height) >= box.height * 0.9
  }

  function layerOf(el: Element, box: Box, points: Point[]): Layer {
    const DARKENED: InkColor[] = points.map(() => [18, 18, 18, 1])
    const backdrop = el.getAttribute(DARK_BACKDROP_ATTR)
    if (backdrop) return DARKENED
    if (el instanceof HTMLImageElement || el instanceof HTMLVideoElement) return replacedLayer(el, box, points)
    let out: InkColor[] = points.map(() => [0, 0, 0, 0])
    for (const pseudo of [null, '::before', '::after']) {
      const cs = getComputedStyle(el, pseudo)
      if (pseudo && !fills(cs, box)) continue
      if (cs.backgroundClip.includes('text') || cs.maskImage.includes('url(')) continue
      const layer = backgroundLayer(cs, box, points)
      if (!layer || layer === 'wait') return layer
      out = over(layer, out)
    }
    return out
  }

  /** How deep in the ink's ancestors a layer branches off, for the paint
   *  order: -1 when it's hidden or clipped away there. */
  function branch(layer: Element, depths: Map<Element, number>, x: number, y: number): number {
    for (let e: Element | null = layer; e; e = e.parentElement) {
      const depth = depths.get(e)
      if (depth !== undefined) return depth
      const cs = getComputedStyle(e)
      if (cs.opacity === '0' || cs.visibility === 'hidden') return -1
      if (e !== layer && cs.overflowX !== 'visible' && !covers(e.getBoundingClientRect(), x, y)) return -1
    }
    return -1
  }

  /** null: no picture under it; undefined: not to be told, or not yet. */
  function judge(el: Element, boxes: Map<Element, DOMRect>): boolean | null | undefined {
    let box: DOMRect
    if (el instanceof SVGElement) box = el.getBoundingClientRect()
    else {
      const range = document.createRange()
      range.selectNodeContents(el)
      box = range.getBoundingClientRect()
    }
    if (!box.width || !box.height) return null
    const x = box.left + box.width / 2
    const y = box.top + box.height / 2
    const depths = new Map<Element, number>()
    const chain: Element[] = []
    for (let e: Element | null = el; e; e = e.parentElement) chain.unshift(e)
    chain.forEach((e, i) => depths.set(e, i))
    const under: Array<{ el: Element; depth: number }> = []
    for (const [layer, r] of boxes) {
      // What's inside the text isn't under it.
      if (!covers(r, x, y) || (layer !== el && el.contains(layer))) continue
      const depth = branch(layer, depths, x, y)
      if (depth >= 0) under.push({ el: layer, depth })
    }
    // Whatever covers the text is under it, or it couldn't be read: what
    // branches off nearer the text lies higher (a menu over the pictures that
    // come after it), then as in the document, an ancestor below what it holds.
    under.sort((a, b) => a.depth - b.depth
      || (a.el === b.el ? 0 : a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    const points: Point[] = []
    for (let i = 0; i < COLUMNS; i++) {
      for (let j = 0; j < ROWS; j++) {
        points.push({ x: box.left + (box.width * (i + 0.5)) / COLUMNS, y: box.top + (box.height * (j + 0.5)) / ROWS })
      }
    }
    let ground: InkColor[] = points.map(() => [18, 18, 18, 1])
    let pictured = false
    // From the top down to the first that hides the rest: no file is fetched for those.
    const layers: InkColor[][] = []
    for (const { el: layer } of under.reverse()) {
      const colors = layerOf(layer, boxes.get(layer) as DOMRect, points)
      if (!colors || colors === 'wait') return undefined
      if (paints.get(layer) !== false) pictured = true
      layers.push(colors)
      if (colors.every((c) => c[3] > 0.98)) break
    }
    if (!pictured) return null
    for (const colors of layers.reverse()) ground = over(colors, ground)
    return isLightGround(ground)
  }

  function pass(): void {
    const top = -AHEAD * innerHeight
    const bottom = (AHEAD + 1) * innerHeight
    const boxes = new Map<Element, DOMRect>()
    const images: DOMRect[] = []
    const add = (el: Element, image: boolean): void => {
      const r = el.getBoundingClientRect()
      if (r.bottom < top || r.top > bottom || !r.width || !r.height) return
      if (image && r.width <= ICON_MAX && r.height <= ICON_MAX) return
      boxes.set(el, r)
      if (image) images.push(r)
    }
    for (const el of document.querySelectorAll('img, video')) if (!el.hasAttribute(DARK_LOGO_ATTR)) add(el, true)
    for (const [el, image] of paints) {
      if (el.isConnected) add(el, image)
      else paints.delete(el)
    }
    const next: Array<[Element, boolean | null]> = []
    for (const el of inks) {
      if (!el.isConnected) {
        inks.delete(el)
        continue
      }
      let verdict: boolean | null | undefined = null
      if (images.length) {
        const r = el.getBoundingClientRect()
        if (r.bottom < top || r.top > bottom || !r.width) continue
        if (images.some((i) => i.left < r.right && i.right > r.left && i.top < r.bottom && i.bottom > r.top)) verdict = judge(el, boxes)
      }
      if (verdict !== undefined) next.push([el, verdict])
    }
    // Written after all is read: a mark changes styles.
    for (const [el, verdict] of next) {
      if (verdict === null) verdicts.delete(el)
      else verdicts.set(el, verdict)
      settle(el)
    }
  }

  return {
    setInk(el, ink, flat): void {
      if (ink) {
        if (!inks.has(el)) schedule()
        inks.add(el)
        flats.set(el, !!flat && isLightGround([drawnGround(flat)]))
      } else inks.delete(el)
      settle(el)
    },
    note(el): void {
      const box = { left: 0, top: 0, width: el.offsetWidth, height: el.offsetHeight }
      let image: boolean | null = null
      if (box.width && box.height) {
        for (const pseudo of [null, '::before', '::after']) {
          const cs = getComputedStyle(el, pseudo)
          if (pseudo && !fills(cs, box)) continue
          if (cs.backgroundImage !== 'none') image = true
          else if ((parseColor(cs.backgroundColor)?.[3] ?? 0) > 0.05) image ??= false
        }
      }
      if (image === null) paints.delete(el)
      else paints.set(el, image)
      if (image) schedule()
    },
    schedule,
    clear(): void {
      if (timer) clearTimeout(timer)
      timer = null
      inks.clear()
      paints.clear()
      pictures.clear()
      for (const el of document.querySelectorAll(`[${DARK_KEEP_ATTR}]`)) el.removeAttribute(DARK_KEEP_ATTR)
    },
  }
}
