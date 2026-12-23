// The whole page as one picture, top to bottom (Copy Full Page Screenshot).
// Taken over the page's DevTools session without scrolling it; what sticks to
// the window is put where it belongs on the page for the moment, and a still
// of the page covers it meanwhile (main/tab-views.ts).

import { nativeImage, type NativeImage, type WebContents } from 'electron'
import { log } from './log'
import { holdDebugger, releaseDebugger } from './tab-debugger'

const WORLD = 1274
/** Chromium draws nothing below 16384 device pixels of one shot: strips. */
const STRIP_PX = 8000
/** 480 MB of bitmap, and about half a second to encode. */
const MAX_PIXELS = 120e6
const IMAGES_WAIT_MS = 3000

export interface PageScreenshot {
  image: NativeImage
  /** Page heights in CSS pixels: what's in the picture and the whole. */
  shown: number
  total: number
  /** The page scrolls inside itself: only what's on screen of that part. */
  inner: boolean
}

// Fixed things go to the page's top or bottom, whichever they're nearer to,
// sticky ones back to their place in the flow. By `top`, not a transform: that
// would become the frame of fixed things inside.
const PREPARE = `(async () => {
  const root = document.documentElement
  const H = Math.max(root.scrollHeight, document.body ? document.body.scrollHeight : 0)
  const undo = []
  const set = (el, props) => {
    const had = el.hasAttribute('style')
    const old = Object.keys(props).map((p) => [p, el.style.getPropertyValue(p), el.style.getPropertyPriority(p)])
    undo.push(() => {
      for (const [p, v, prio] of old) v ? el.style.setProperty(p, v, prio) : el.style.removeProperty(p)
      if (!had && !el.getAttribute('style')) el.removeAttribute('style')
    })
    for (const p in props) el.style.setProperty(p, props[p], 'important')
  }
  globalThis.restorePage = () => { while (undo.length) undo.pop()() }
  const lazy = [...document.images].filter((i) => i.loading === 'lazy' && !i.complete)
  for (const i of lazy) i.loading = 'eager'
  await Promise.race([
    Promise.all(lazy.map((i) => i.decode().catch(() => {}))),
    new Promise((r) => setTimeout(r, ${IMAGES_WAIT_MS})),
  ])
  const up = (el) => el.assignedSlot || el.parentElement || (el.getRootNode() instanceof ShadowRoot ? el.getRootNode().host : null)
  const framed = (el, sticky) => {
    for (let p = up(el); p && p !== root && p !== document.body; p = up(p)) {
      const cs = getComputedStyle(p)
      if (sticky ? cs.overflowY !== 'visible' && cs.overflowY !== 'clip'
        : cs.transform !== 'none' || cs.translate !== 'none' || cs.scale !== 'none' || cs.rotate !== 'none' || cs.filter !== 'none'
          || cs.backdropFilter !== 'none' || cs.perspective !== 'none' || /transform|filter|perspective/.test(cs.willChange)
          || /paint|layout|strict|content/.test(cs.contain)) return true
    }
    return false
  }
  const all = (scope) => [...scope.querySelectorAll('*')].flatMap((el) => el.shadowRoot ? [el, ...all(el.shadowRoot)] : [el])
  const vh = innerHeight
  const work = []
  for (const el of all(document)) {
    const cs = getComputedStyle(el)
    if (cs.display === 'none') continue
    if (cs.position === 'sticky' && !framed(el, true)) {
      work.push([el, { position: 'relative', top: 'auto', bottom: 'auto', isolation: 'isolate', transition: 'none' }])
    } else if (cs.position === 'fixed' && !framed(el, false) && scrollY + (H - vh) > 0) {
      const r = el.getBoundingClientRect()
      const low = r.top + r.height / 2 > vh / 2 && r.height < vh * 0.9
      const by = low ? H - vh - scrollY : -scrollY
      work.push([el, { top: parseFloat(cs.top) + by + 'px', bottom: 'auto', height: cs.height, transition: 'none' }])
    }
  }
  for (const [el, props] of work) set(el, props)
  await new Promise((r) => { requestAnimationFrame(() => r()); setTimeout(r, 200) })
  let inner = false
  if (H <= vh + 4) {
    for (let el = document.elementFromPoint(innerWidth / 2, vh / 2); el && el !== root; el = up(el)) {
      if (el.scrollHeight > el.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(el).overflowY)) inner = true
    }
  }
  return { width: root.clientWidth || innerWidth, height: Math.max(H, 1), dpr: devicePixelRatio, inner }
})()`

interface Prepared { width: number; height: number; dpr: number; inner: boolean }

/** How the page fits the limit: at the screen's sharpness, else as sharp as
 *  fits, down to one pixel to a pixel; past that, its top. */
export function planScreenshot(width: number, height: number, density: number, maxPixels = MAX_PIXELS): { scale: number; shown: number } {
  const fits = Math.sqrt(maxPixels / (width * height))
  const pixels = Math.min(density, Math.max(Math.min(1, density), fits))
  return { scale: pixels / density, shown: Math.min(height, Math.floor(maxPixels / (width * pixels * pixels))) }
}

/** BGRA, premultiplied: see-through pixels get the colour behind the page. */
function putBehind(bitmap: Buffer, shade: number): void {
  for (let i = 3; i < bitmap.length; i += 4) {
    const a = bitmap[i]
    if (a === 255) continue
    const add = (shade * (255 - a)) / 255
    bitmap[i - 3] += add
    bitmap[i - 2] += add
    bitmap[i - 1] += add
    bitmap[i] = 255
  }
}

/** `behind`: the grey level that shows where the page paints nothing. Null
 *  when the page can't be captured. */
export async function capturePageWhole(wc: WebContents, behind: number): Promise<PageScreenshot | null> {
  if (!holdDebugger(wc, 'screenshot')) return null
  const run = (code: string): Promise<unknown> => wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code }])
  try {
    const page = (await run(PREPARE)) as Prepared
    // The clip is in the view's own pixels: CSS ones times the page's zoom.
    const zoom = wc.getZoomFactor()
    const width = Math.round(page.width * zoom)
    const height = Math.floor(page.height * zoom)
    const density = page.dpr / zoom
    const { scale, shown } = planScreenshot(width, height, density)
    const step = Math.max(1, Math.floor(STRIP_PX / (density * scale)))
    const strips: Buffer[] = []
    let pxWidth = 0
    let pxHeight = 0
    for (let y = 0; y < shown; y += step) {
      const { data } = (await wc.debugger.sendCommand('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: true,
        optimizeForSpeed: true,
        clip: { x: 0, y, width, height: Math.min(step, shown - y), scale },
      })) as { data: string }
      const strip = nativeImage.createFromBuffer(Buffer.from(data, 'base64'))
      const size = strip.getSize()
      if (strip.isEmpty() || (pxWidth && size.width !== pxWidth)) throw new Error(`bad strip at ${y}: ${size.width}x${size.height}`)
      pxWidth = size.width
      pxHeight += size.height
      strips.push(strip.toBitmap())
    }
    const bitmap = strips.length === 1 ? strips[0] : Buffer.concat(strips)
    putBehind(bitmap, behind)
    return {
      image: nativeImage.createFromBitmap(bitmap, { width: pxWidth, height: pxHeight }),
      shown: Math.round(shown / zoom),
      total: page.height,
      inner: page.inner,
    }
  } catch (err) {
    log.warn('page-screenshot: failed', String(err))
    return null
  } finally {
    if (!wc.isDestroyed()) await run('globalThis.restorePage?.()').catch(() => {})
    releaseDebugger(wc, 'screenshot')
  }
}
