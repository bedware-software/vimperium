// The page side of Dark pages' fixes (rules and thresholds in
// src/shared/dark-pages-fixes.ts): marks what Chromium's Auto Dark Mode left
// light. Top frame only; open shadow roots are not reached — the injected
// stylesheet couldn't style them anyway.

import { ipcRenderer } from 'electron'
import {
  BACKDROP_MIN_HEIGHT,
  BACKDROP_MIN_WIDTH,
  DARK_BACKDROP_ATTR,
  DARK_CUTOUT_ATTR,
  DARK_CUTOUT_COLOR_ATTR,
  DARK_PHOTO_ATTR,
  DARK_STROKE_ATTR,
  ICON_MAX,
  imageLightness,
  isLightBackdrop,
  isPhoto,
  type SampleRequest,
} from '../shared/dark-pages-fixes'

import { createDarkPagesGround, type Picture } from './dark-pages-ground'
import { createDarkPagesInk } from './dark-pages-ink'

export type Rgba = [number, number, number, number]
type BackdropKind = 'dim' | 'invert' | 'before' | 'after'
type ImageKind = Exclude<BackdropKind, 'invert'>
interface Behind { c: Rgba; small: boolean }

// Short: until a scan the backdrop shows light.
const SCAN_DELAY_MS = 250
const SCAN_MIN_GAP_MS = 600
/** A backdrop found dark this many times is left alone: a canvas a page
 *  paints late gets a few looks, not one per mutation forever. */
const BACKDROP_TRIES = 4
/** An image the main process can't fetch in this time is shown after all,
 *  for the pixel scan to judge. */
const HOLD_TIMEOUT_MS = 8000
/** Side of the thumbnail an image is judged on. */
const THUMB = 48
/** Small images fetched through main at a time. */
const PHOTO_FETCHES = 6
/** Long enough for a theme's colour transition. */
const RECHECK_DELAY_MS = 700
/** A page may write its body's style on every scroll. */
const RECHECK_GAP_MS = 4000
/** What may put another picture under a text without a mutation. */
const GROUND_EVENTS = ['scroll', 'transitionend', 'loadeddata'] as const
const MAX_CUTOUT_WIDTH = 6
/** Up to this size (CSS px) an element is badge-like: its ring may match any
 *  colour behind it, not only the nearest. */
const SMALL = 64
/** Things that paint over what's behind them, whatever their background. */
export const OPAQUE_TAGS = new Set(['IMG', 'CANVAS', 'VIDEO', 'IFRAME', 'OBJECT', 'EMBED', 'INPUT', 'TEXTAREA', 'SELECT'])

export function parseColor(value: string): Rgba | null {
  const m = /^rgba?\(([^)]+)\)$/.exec(value.trim())
  if (!m) return paintedColor(value)
  const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number)
  if (parts.length < 3 || parts.some((n) => Number.isNaN(n))) return null
  return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1]
}

const painted = new Map<string, Rgba | null>()
let paintCtx: CanvasRenderingContext2D | null = null

/** Colours computed styles keep in their own space: oklch(), color(srgb …). */
function paintedColor(value: string): Rgba | null {
  if (!/^(color|lab|lch|oklab|oklch)\(/.test(value)) return null
  let c = painted.get(value)
  if (c === undefined) {
    if (!paintCtx) {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 1
      paintCtx = canvas.getContext('2d', { willReadFrequently: true })
    }
    if (!paintCtx) return null
    paintCtx.clearRect(0, 0, 1, 1)
    paintCtx.fillStyle = value
    paintCtx.fillRect(0, 0, 1, 1)
    const d = paintCtx.getImageData(0, 0, 1, 1).data
    c = [d[0], d[1], d[2], d[3] / 255]
    if (painted.size > 500) painted.clear()
    painted.set(value, c)
  }
  return c
}

function isSmall(el: Element): boolean {
  const r = el.getBoundingClientRect()
  return r.width <= SMALL && r.height <= SMALL
}

function sameColor(a: Rgba, b: Rgba): boolean {
  return Math.abs(a[0] - b[0]) <= 6 && Math.abs(a[1] - b[1]) <= 6 && Math.abs(a[2] - b[2]) <= 6
}

export interface DarkPagesFixes {
  setActive(on: boolean): void
  /** Look at the whole page again: its colours all changed. */
  recheck(): void
}

export function createDarkPagesFixes(): DarkPagesFixes {
  let active = false
  let observer: MutationObserver | null = null

  // ── Cutout borders ──
  let checked = new WeakSet<Element>()
  let queue: Element[] = []
  let idle: number | null = null
  let behindCache = new WeakMap<Element, Behind[]>()

  /** The opaque backgrounds an element is drawn on, nearest first, up to
   *  the page's; cut short at an image or a see-through colour we can't
   *  place. `small`: the box is badge-sized (an avatar under a badge). */
  function colorsBehind(el: Element | null): Behind[] {
    if (!el) return [{ c: [255, 255, 255, 1], small: false }]
    const cached = behindCache.get(el)
    if (cached) return cached
    const cs = getComputedStyle(el)
    const c = parseColor(cs.backgroundColor)
    let found: Behind[]
    if (cs.backgroundImage !== 'none' || (c && c[3] > 0.05 && c[3] < 0.95)) found = []
    else if (c && c[3] >= 0.95) found = [{ c, small: isSmall(el) }, ...colorsBehind(el.parentElement)]
    else found = colorsBehind(el.parentElement)
    behindCache.set(el, found)
    return found
  }

  function checkCutout(el: Element): void {
    if (checked.has(el) || !el.isConnected) return
    checked.add(el)
    checkSmallBackground(el)
    ink.check(el)
    if (el instanceof SVGGeometryElement) {
      if (isCutoutStroke(el)) el.setAttribute(DARK_STROKE_ATTR, '')
      else el.removeAttribute(DARK_STROKE_ATTR)
      return
    }
    const width = cutoutWidth(el)
    if (width) {
      el.setAttribute(DARK_CUTOUT_ATTR, `${width}px`)
      el.setAttribute(DARK_CUTOUT_COLOR_ATTR, getComputedStyle(el).borderTopColor)
    } else if (el.hasAttribute(DARK_CUTOUT_ATTR)) {
      el.removeAttribute(DARK_CUTOUT_ATTR)
      el.removeAttribute(DARK_CUTOUT_COLOR_ATTR)
    }
  }

  /** An outline-only shape stroked in the colour of what's behind its svg
   *  (the ring between an icon and its badge). Fills are left alone: a
   *  white plus on a badge is white whatever's behind. */
  function isCutoutStroke(el: SVGGeometryElement): boolean {
    const cs = getComputedStyle(el)
    if (cs.fill !== 'none' && !(parseColor(cs.fill)?.[3] === 0)) return false
    const c = parseColor(cs.stroke)
    if (!c || c[3] < 0.95 || !(parseFloat(cs.strokeWidth) > 0)) return false
    const svg = el.ownerSVGElement
    const behind = colorsBehind(svg?.parentElement ?? null)
    return behind.length > 0 && sameColor(c, behind[0].c)
  }

  /** The width of a border in the colour of what's behind the element, 0 if
   *  it hasn't one. */
  function cutoutWidth(el: Element): number {
    const cs = getComputedStyle(el)
    const width = parseFloat(cs.borderTopWidth)
    if (!(width > 0) || width > MAX_CUTOUT_WIDTH || cs.borderTopStyle !== 'solid') return 0
    const color = cs.borderTopColor
    for (const side of ['Right', 'Bottom', 'Left'] as const) {
      if (parseFloat(cs[`border${side}Width`]) !== width || cs[`border${side}Style`] !== 'solid' || cs[`border${side}Color`] !== color) return 0
    }
    const c = parseColor(color)
    if (!c || c[3] < 0.95) return 0
    // A badge's ring is the card's colour, not the avatar's it sits on: past
    // the nearest background only when that and the element are badge-sized.
    for (const [i, b] of colorsBehind(el.parentElement).entries()) {
      if (sameColor(c, b.c)) return width
      if (!b.small || (i === 0 && !isSmall(el))) return 0
    }
    return 0
  }

  function enqueue(node: Node, deep = true): void {
    if (!(node instanceof Element)) return
    queue.push(node)
    if (deep) for (const el of node.querySelectorAll('*')) queue.push(el)
    if (idle === null) idle = requestIdleCallback(drain, { timeout: 2000 })
  }

  function drain(deadline: IdleDeadline): void {
    idle = null
    if (!active) return
    let i = 0
    while (i < queue.length && (deadline.timeRemaining() > 2 || deadline.didTimeout && i < 300)) checkCutout(queue[i++])
    queue = queue.slice(i)
    if (queue.length) idle = requestIdleCallback(drain, { timeout: 2000 })
    else behindCache = new WeakMap()
  }

  // ── Light backdrops ──
  /** A backdrop darkened (its kind), held for its verdict, or how many times
   *  it was found not light. */
  const backdrops = new WeakMap<Element, BackdropKind | 'held' | number>()
  let scanTimer: ReturnType<typeof setTimeout> | null = null
  let lastScan = 0
  let scanning = false

  function kindOf(el: Element): BackdropKind | null {
    if (el instanceof HTMLCanvasElement) return 'invert'
    if (el instanceof SVGSVGElement && !el.ownerSVGElement) return 'invert'
    if (el instanceof SVGElement) return null
    if (getComputedStyle(el).backgroundImage.includes('url(')) return 'dim'
    // elementsFromPoint gives a pseudo's host, never the pseudo.
    for (const kind of ['before', 'after'] as const) {
      const cs = getComputedStyle(el, `::${kind}`)
      if (cs.content !== 'none' && cs.backgroundImage.includes('url(')) return kind
    }
    return null
  }

  // ── Image backdrops, before their first paint ──
  // A frame callback runs before the frame paints: a large element with a
  // background image found there is held (its image not drawn) until the
  // image file says wallpaper (shown dimmed) or not (shown as it is).
  const verdicts = new Map<string, Promise<boolean | null>>()
  let holdFrame: number | null = null

  function imageUrl(bg: string): string | null {
    const m = /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)\s]*))\s*\)/.exec(bg)
    const raw = m ? (m[1] ?? m[2] ?? m[3] ?? '') : ''
    try { return raw ? new URL(raw.replace(/\\(.)/g, '$1'), document.baseURI).href : null } catch { return null }
  }

  function imageOf(el: Element): { kind: ImageKind; url: string; under: [number, number, number]; opacity: number } | null {
    const own = getComputedStyle(el)
    const sources: Array<[ImageKind, CSSStyleDeclaration]> = [['dim', own]]
    for (const kind of ['before', 'after'] as const) {
      const cs = getComputedStyle(el, `::${kind}`)
      if (cs.content !== 'none') sources.push([kind, cs])
    }
    for (const [kind, cs] of sources) {
      if (!cs.backgroundImage.includes('url(')) continue
      const url = imageUrl(cs.backgroundImage)
      if (!url) return null
      const c = parseColor(cs.backgroundColor)
      const under = c && c[3] >= 0.95 ? c : (kind === 'dim' ? colorsBehind(el.parentElement) : colorsBehind(el))[0]?.c ?? [255, 255, 255, 1]
      return { kind, url, under: [under[0], under[1], under[2]], opacity: kind === 'dim' ? 1 : parseFloat(cs.opacity) || 0 }
    }
    return null
  }

  /** An image, its pixels THUMB px square; null when its file couldn't be had. */
  async function pictureOf(url: string): Promise<Picture | null> {
    let src = url
    let blobUrl: string | null = null
    if (!url.startsWith('data:')) {
      const file: unknown = await ipcRenderer.invoke('dark-pages:image', url)
      const f = file as { type?: unknown; data?: unknown } | null
      if (!f || !(f.data instanceof Uint8Array)) return null
      blobUrl = URL.createObjectURL(new Blob([f.data as Uint8Array<ArrayBuffer>], { type: typeof f.type === 'string' ? f.type : '' }))
      src = blobUrl
    }
    try {
      const img = new Image()
      img.src = src
      await img.decode()
      return drawnPicture(img)
    } catch {
      return null
    } finally {
      if (blobUrl) URL.revokeObjectURL(blobUrl)
    }
  }

  async function pixelsOf(url: string): Promise<Uint8ClampedArray | null> {
    return (await pictureOf(url))?.pixels ?? null
  }

  function drawnPicture(source: HTMLImageElement | HTMLVideoElement): Picture | null {
    const pixels = drawnPixels(source)
    const [width, height] = source instanceof HTMLVideoElement
      ? [source.videoWidth, source.videoHeight] : [source.naturalWidth, source.naturalHeight]
    return pixels && { pixels, side: THUMB, width: width || THUMB, height: height || THUMB }
  }

  /** Throws for an image from another origin. */
  function drawnPixels(img: HTMLImageElement | HTMLVideoElement): Uint8ClampedArray | null {
    const canvas = document.createElement('canvas')
    canvas.width = THUMB
    canvas.height = THUMB
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, THUMB, THUMB)
    return ctx.getImageData(0, 0, THUMB, THUMB).data
  }

  /** Whether an image is a light, near-uniform backdrop; null when its file
   *  couldn't be had. */
  async function judge(url: string, under: [number, number, number], opacity: number): Promise<boolean | null> {
    const pixels = await pixelsOf(url)
    return pixels && isLightBackdrop(imageLightness(pixels, under, opacity), true)
  }

  // ── Small photos ──
  // Chromium inverts a dark one as if it were an icon.
  type PhotoKind = 'self' | 'before' | 'after'
  const photoVerdicts = new Map<string, Promise<boolean | null>>()
  /** The address an element's image was judged by. */
  const photoSeen = new WeakMap<Element, string>()
  const fetchQueue: Array<() => void> = []
  let fetches = 0

  /** At most PHOTO_FETCHES at a time. */
  async function inTurn<T>(work: () => Promise<T>): Promise<T> {
    if (fetches >= PHOTO_FETCHES) await new Promise<void>((resolve) => fetchQueue.push(resolve))
    fetches++
    try {
      return await work()
    } finally {
      fetches--
      fetchQueue.shift()?.()
    }
  }

  function photoVerdict(url: string): Promise<boolean | null> {
    let verdict = photoVerdicts.get(url)
    if (!verdict) {
      verdict = inTurn(async () => {
        const pixels = await pixelsOf(url)
        return pixels && isPhoto(pixels, THUMB)
      }).catch(() => null)
      photoVerdicts.set(url, verdict)
      void verdict.then((v) => { if (v === null) photoVerdicts.delete(url) })
    }
    return verdict
  }

  function markPhoto(el: Element, kind: PhotoKind | null): void {
    if (kind) el.setAttribute(DARK_PHOTO_ATTR, kind)
    else if (el.hasAttribute(DARK_PHOTO_ATTR)) el.removeAttribute(DARK_PHOTO_ATTR)
  }

  /** Left as it is until the verdict: an icon dark for a moment is less than a
   *  photo flashing white. */
  function judgePhoto(el: Element, kind: PhotoKind, url: string): void {
    if (photoSeen.get(el) === url) return
    photoSeen.set(el, url)
    markPhoto(el, kind)
    void photoVerdict(url).then((photo) => {
      if (photoSeen.get(el) !== url) return
      if (!photo) markPhoto(el, null)
      if (photo === null) photoSeen.delete(el)
    })
  }

  /** Whether an <img> is drawn small enough for Chromium to take it for an icon. */
  function drawnSmall(img: HTMLImageElement): boolean {
    const w = img.clientWidth
    const h = img.clientHeight
    if (w === 0 || h === 0) return false
    if (w <= ICON_MAX && h <= ICON_MAX) return true
    const cs = getComputedStyle(img)
    const boxW = w - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
    const boxH = h - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)
    let scale = 1
    if (cs.objectFit === 'contain' || cs.objectFit === 'scale-down') scale = Math.min(boxW / img.naturalWidth, boxH / img.naturalHeight)
    else if (cs.objectFit !== 'none') return boxW <= ICON_MAX && boxH <= ICON_MAX
    if (cs.objectFit === 'scale-down') scale = Math.min(1, scale)
    return img.naturalWidth * scale <= ICON_MAX && img.naturalHeight * scale <= ICON_MAX
  }

  function checkImage(img: HTMLImageElement): void {
    if (!img.complete || !img.naturalWidth) return
    const url = img.currentSrc
    if (photoSeen.get(img) === url) return
    if (!drawnSmall(img)) {
      // Another image than the one it was marked for.
      photoSeen.delete(img)
      markPhoto(img, null)
      return
    }
    try {
      const pixels = drawnPixels(img)
      photoSeen.set(img, url)
      markPhoto(img, pixels && isPhoto(pixels, THUMB) ? 'self' : null)
    } catch {
      judgePhoto(img, 'self', url)
    }
  }

  function checkSmallBackground(el: Element): void {
    if (el instanceof SVGImageElement) {
      const url = imageUrl(`url(${JSON.stringify(el.href.baseVal)})`)
      const r = el.getBoundingClientRect()
      if (url && r.width <= ICON_MAX && r.height <= ICON_MAX) judgePhoto(el, 'self', url)
      return
    }
    if (!(el instanceof HTMLElement) || el instanceof HTMLImageElement) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    if (w === 0 || h === 0 || w > ICON_MAX || h > ICON_MAX) return
    for (const [kind, pseudo] of [['self', null], ['before', '::before'], ['after', '::after']] as const) {
      const bg = getComputedStyle(el, pseudo).backgroundImage
      const url = bg.includes('url(') ? imageUrl(bg) : null
      if (!url) continue
      judgePhoto(el, kind, url)
      return
    }
    if (photoSeen.delete(el)) markPhoto(el, null)
  }

  const ground = createDarkPagesGround({
    parseColor,
    imageUrl,
    pictureOf: (url) => inTurn(() => pictureOf(url)),
    drawnPicture,
    onChange: (el) => {
      if (el instanceof SVGElement) for (const shape of el.querySelectorAll('*')) ink.check(shape)
      else ink.check(el)
    },
  })
  const ink = createDarkPagesInk({ parseColor, groundOf: (el) => colorsBehind(el)[0]?.c ?? null, imageUrl, pixelsOf, ground })

  let recheckTimer: ReturnType<typeof setTimeout> | null = null
  let lastRecheck = 0
  function recheck(): void {
    if (!active || recheckTimer) return
    recheckTimer = setTimeout(() => {
      recheckTimer = null
      if (!active) return
      lastRecheck = Date.now()
      checked = new WeakSet()
      behindCache = new WeakMap()
      queue = []
      enqueue(document.documentElement)
    }, Math.max(RECHECK_DELAY_MS, lastRecheck + RECHECK_GAP_MS - Date.now()))
  }

  let imagesFrame: number | null = null
  /** In a frame callback: an image there already is judged before it paints. */
  function scheduleImages(): void {
    if (!active || imagesFrame !== null) return
    imagesFrame = requestAnimationFrame(() => {
      imagesFrame = null
      if (active) for (const img of document.images) checkImage(img)
    })
  }

  function hold(el: Element): void {
    const found = imageOf(el)
    if (!found) return
    const { kind, url, under, opacity } = found
    const key = `${url} ${under.join(',')} ${opacity}`
    let verdict = verdicts.get(key)
    if (!verdict) {
      verdict = Promise.race([
        judge(url, under, opacity),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), HOLD_TIMEOUT_MS)),
      ])
      verdicts.set(key, verdict)
      // A file that couldn't be had may come next time.
      void verdict.then((v) => { if (v === null) verdicts.delete(key) })
    }
    backdrops.set(el, 'held')
    el.setAttribute(DARK_BACKDROP_ATTR, kind === 'dim' ? 'hold' : `hold-${kind}`)
    void verdict.then((light) => {
      if (backdrops.get(el) !== 'held') return
      if (light) {
        backdrops.set(el, kind)
        el.setAttribute(DARK_BACKDROP_ATTR, kind)
      } else {
        el.removeAttribute(DARK_BACKDROP_ATTR)
        // Not a wallpaper: done; not had: the pixel scan judges it.
        backdrops.set(el, light === false ? BACKDROP_TRIES : 0)
        if (light === null) scheduleScan()
      }
      ground.schedule()
    })
  }

  function holdPass(): void {
    holdFrame = null
    if (!active || document.hidden) return
    const W = innerWidth
    const H = innerHeight
    const seen = new Set<Element>()
    // The edges too: an element coming into view shows there first.
    const xs = [2, ...Array.from({ length: 8 }, (_, i) => (W * (i + 0.5)) / 8), W - 2]
    const ys = [2, ...Array.from({ length: 6 }, (_, i) => (H * (i + 0.5)) / 6), H - 2]
    for (const x of xs) {
      for (const y of ys) {
        for (const el of document.elementsFromPoint(x, y)) {
          if (seen.has(el)) continue
          seen.add(el)
          const state = backdrops.get(el)
          if (typeof state === 'string' || (typeof state === 'number' && state >= BACKDROP_TRIES)) continue
          if (el instanceof SVGElement || el instanceof HTMLCanvasElement) continue
          const r = el.getBoundingClientRect()
          if (r.width < BACKDROP_MIN_WIDTH || r.height < BACKDROP_MIN_HEIGHT) continue
          hold(el)
        }
      }
    }
  }

  function scheduleHold(): void {
    if (active && holdFrame === null) holdFrame = requestAnimationFrame(holdPass)
  }

  function seeThrough(el: Element, styles: Map<Element, boolean>): boolean {
    let v = styles.get(el)
    if (v === undefined) {
      if (OPAQUE_TAGS.has(el.tagName) || el instanceof SVGElement) v = false
      else {
        const cs = getComputedStyle(el)
        const c = parseColor(cs.backgroundColor)
        v = cs.backgroundImage === 'none' && (!c || c[3] < 0.1)
      }
      styles.set(el, v)
    }
    return v
  }

  function scheduleScan(delay = SCAN_DELAY_MS): void {
    if (!active || scanTimer) return
    const wait = Math.max(delay, lastScan + SCAN_MIN_GAP_MS - Date.now())
    scanTimer = setTimeout(() => { scanTimer = null; void scanBackdrops() }, wait)
  }

  async function scanBackdrops(): Promise<void> {
    if (!active || scanning || document.hidden) return
    scanning = true
    lastScan = Date.now()
    try {
      const W = innerWidth
      const H = innerHeight
      const candidates = new Map<Element, BackdropKind>()
      for (let gx = 1; gx <= 8; gx++) {
        for (let gy = 1; gy <= 6; gy++) {
          for (const el of document.elementsFromPoint((W * gx) / 9, (H * gy) / 7)) {
            if (candidates.has(el)) continue
            const seen = backdrops.get(el)
            if (typeof seen === 'string' || (typeof seen === 'number' && seen >= BACKDROP_TRIES)) continue
            const r = el.getBoundingClientRect()
            if (r.width < BACKDROP_MIN_WIDTH || r.height < BACKDROP_MIN_HEIGHT) continue
            const kind = kindOf(el)
            if (kind) candidates.set(el, kind)
          }
        }
      }
      if (candidates.size === 0) return
      const styles = new Map<Element, boolean>()
      const points: number[] = []
      const slices: Array<{ el: Element; kind: BackdropKind; from: number; to: number }> = []
      for (const [el, kind] of candidates) {
        const r = el.getBoundingClientRect()
        const left = Math.max(0, r.left) + 4
        const top = Math.max(0, r.top) + 4
        const right = Math.min(W, r.right) - 4
        const bottom = Math.min(H, r.bottom) - 4
        const from = points.length / 2
        for (let i = 0; i < 6; i++) {
          for (let j = 0; j < 4; j++) {
            const x = left + ((right - left) * (i + 0.5)) / 6
            const y = top + ((bottom - top) * (j + 0.5)) / 4
            const stack = document.elementsFromPoint(x, y)
            const at = stack.indexOf(el)
            if (at < 0) continue
            // An svg's own shapes are its paint, not something over it.
            if (stack.slice(0, at).every((e) => e.contains(el) || (kind === 'invert' && el.contains(e)) || seeThrough(e, styles))) points.push(x, y)
          }
        }
        slices.push({ el, kind, from, to: points.length / 2 })
      }
      if (points.length === 0) return
      const req: SampleRequest = { width: W, points }
      const samples: unknown = await ipcRenderer.invoke('dark-pages:sample', req)
      if (!active || !Array.isArray(samples)) return
      for (const s of slices) {
        if (isLightBackdrop(samples.slice(s.from, s.to) as number[], s.kind !== 'invert')) {
          backdrops.set(s.el, s.kind)
          s.el.setAttribute(DARK_BACKDROP_ATTR, s.kind)
          ground.schedule()
        } else {
          const tries = backdrops.get(s.el)
          backdrops.set(s.el, (typeof tries === 'number' ? tries : 0) + 1)
        }
      }
    } catch {
      // A document going away mid-scan.
    } finally {
      scanning = false
    }
  }

  function onMutations(records: MutationRecord[]): void {
    for (const r of records) {
      if (r.type === 'attributes') {
        checked.delete(r.target as Element)
        // A theme switched on the root changes colours all over.
        if (r.target === document.documentElement || r.target === document.body) recheck()
        enqueue(r.target, false)
      } else {
        for (const n of r.addedNodes) enqueue(n)
      }
    }
    scheduleHold()
    scheduleImages()
    scheduleScan()
    ground.schedule()
  }

  const onWake = (): void => {
    scheduleHold()
    scheduleImages()
    scheduleScan(300)
    ground.schedule()
  }
  // A stylesheet that arrives late may give an element its image.
  const onLoaded = (e: Event): void => {
    if (e.target instanceof HTMLImageElement) {
      ground.schedule()
      checkImage(e.target)
      checked.delete(e.target)
      enqueue(e.target)
    } else if (e.target instanceof HTMLLinkElement) {
      recheck()
      scheduleHold()
      scheduleImages()
    }
  }

  return {
    recheck,
    setActive(on: boolean): void {
      if (on === active) return
      active = on
      if (on) {
        observer = new MutationObserver(onMutations)
        observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] })
        if (document.documentElement) enqueue(document.documentElement)
        addEventListener('resize', onWake)
        addEventListener('load', onWake)
        addEventListener('scroll', scheduleHold, { capture: true, passive: true })
        document.addEventListener('load', onLoaded, true)
        document.addEventListener('visibilitychange', onWake)
        for (const type of GROUND_EVENTS) document.addEventListener(type, ground.schedule, { capture: true, passive: true })
        scheduleHold()
        scheduleImages()
        scheduleScan()
      } else {
        observer?.disconnect()
        observer = null
        queue = []
        checked = new WeakSet()
        if (recheckTimer) clearTimeout(recheckTimer)
        recheckTimer = null
        ink.clear()
        if (scanTimer) clearTimeout(scanTimer)
        scanTimer = null
        if (holdFrame !== null) cancelAnimationFrame(holdFrame)
        holdFrame = null
        if (imagesFrame !== null) cancelAnimationFrame(imagesFrame)
        imagesFrame = null
        removeEventListener('resize', onWake)
        removeEventListener('load', onWake)
        removeEventListener('scroll', scheduleHold, { capture: true })
        document.removeEventListener('load', onLoaded, true)
        document.removeEventListener('visibilitychange', onWake)
        for (const type of GROUND_EVENTS) document.removeEventListener(type, ground.schedule, { capture: true })
        ground.clear()
      }
    },
  }
}
