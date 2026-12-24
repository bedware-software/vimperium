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
  /** A part that scrolls inside itself couldn't be opened up: only what's on
   *  screen of it. */
  inner: boolean
  /** A dialog is open over the page: the picture is the screen, with the
   *  dialog at its full length, not the page under it. */
  over: boolean
}

// What scrolls inside the page (a dialog, a mail app's list) is made as tall
// as its content, and everything around it grows by as much. Under a dialog
// the page stays at its scroll: its other parts aren't what the user sees.
//
// Fixed things go to the page's top or bottom, whichever they're nearer to,
// sticky ones back to their place in the flow. By `top`, not a transform: that
// would become the frame of fixed things inside.
const PREPARE = `(async () => {
  const root = document.documentElement
  const H = Math.max(root.scrollHeight, document.body ? document.body.scrollHeight : 0)
  const undo = []
  const kept = new Map()
  const set = (el, props) => {
    let was = kept.get(el)
    if (!was) {
      was = { attr: el.hasAttribute('style'), text: el.style.cssText, ours: '', old: {} }
      kept.set(el, was)
      undo.push(() => {
        // Whole, unless the page changed it meanwhile: a longhand of an inset
        // with a var() in it reads as empty.
        if (el.style.cssText === was.ours) el.style.cssText = was.text
        else for (const p in was.old) was.old[p][0] ? el.style.setProperty(p, ...was.old[p]) : el.style.removeProperty(p)
        if (!was.attr && !el.getAttribute('style')) el.removeAttribute('style')
      })
    }
    for (const p in props) {
      was.old[p] ??= [el.style.getPropertyValue(p), el.style.getPropertyPriority(p)]
      el.style.setProperty(p, props[p], 'important')
    }
    was.ours = el.style.cssText
  }
  const frame = () => new Promise((r) => { requestAnimationFrame(() => r()); setTimeout(r, 200) })
  let scrolledBack = null
  globalThis.restorePage = async () => {
    while (undo.length) undo.pop()()
    if (!scrolledBack) return
    scrolledBack()
    scrolledBack = null
    await frame()
    await frame()
  }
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
  const fixed = (el) => getComputedStyle(el).position === 'fixed'
  const fills = (el) => { const r = el.getBoundingClientRect(); return r.height >= vh * 0.9 && r.width >= innerWidth * 0.9 }
  const hits = document.elementsFromPoint(innerWidth / 2, vh / 2)
  let hit = hits[0]
  while (hit?.shadowRoot) {
    const deeper = hit.shadowRoot.elementFromPoint(innerWidth / 2, vh / 2)
    if (!deeper || deeper === hit) break
    hit = deeper
  }
  const chain = []
  for (let el = hit; el && el !== root; el = up(el)) chain.push(el)
  const front = chain.findLastIndex(fixed)
  // Only on evidence of a dialog: a page's fixed full-screen hero looks alike.
  const scrolls = (el) => el !== document.body && el.clientHeight > 100 && el.scrollHeight > el.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(el).overflowY)
  const inFront = chain.slice(0, front + 1)
  const locked = [root, document.body].some((el) => el && /hidden|clip/.test(getComputedStyle(el).overflowY))
  const over = front >= 0 && (inFront.some((el) => el.matches(':modal'))
    || (hits.some((el) => fixed(el) && fills(el))
      && (locked || inFront.some((el) => scrolls(el) || el.matches('[aria-modal=true],[role=dialog],[role=alertdialog]')))))
  const area = (el) => el.clientWidth * el.clientHeight
  const scroller = over ? inFront.filter(scrolls).sort((a, b) => area(b) - area(a))[0]
    : H <= vh + 4 ? chain.filter((el) => scrolls(el) && area(el) > innerWidth * vh * 0.2).sort((a, b) => area(b) - area(a))[0]
      : undefined
  let grow = 0
  if (scroller) {
    const { scrollTop, scrollLeft } = scroller
    scrolledBack = () => scroller.scrollTo({ top: scrollTop, left: scrollLeft, behavior: 'instant' })
    scroller.scrollTo({ top: 0, left: scrollLeft, behavior: 'instant' })
    // A header that folds on scroll unfolds now, before the measuring.
    await frame()
    await frame()
    grow = scroller.scrollHeight - scroller.clientHeight
  }
  const work = []
  const pinned = []
  const grown = new Set()
  if (grow) {
    const from = chain.indexOf(scroller)
    const grows = over ? chain.slice(from, front + 1) : [...chain.slice(from), root]
    for (const el of grows) {
      const cs = getComputedStyle(el)
      const parent = up(el)
      const props = { height: parseFloat(cs.height) + grow + 'px', 'max-height': 'none', transition: 'none' }
      if (parent && /flex/.test(getComputedStyle(parent).display) && /column/.test(getComputedStyle(parent).flexDirection)) {
        props['flex-basis'] = 'auto'
        props['flex-shrink'] = '0'
      }
      if (cs.position === 'fixed') {
        props.top = cs.top
        props.bottom = 'auto'
        pinned.push([el, el.getBoundingClientRect().top])
      }
      grown.add(el)
      work.push([el, props])
    }
  }
  const pageTop = over ? scrollY : 0
  const height = over || grow ? vh + grow : H
  for (const el of all(document)) {
    if (grown.has(el)) continue
    const cs = getComputedStyle(el)
    if (cs.display === 'none') continue
    if (cs.position === 'sticky' && !over && !framed(el, true)) {
      work.push([el, { position: 'relative', top: 'auto', bottom: 'auto', isolation: 'isolate', transition: 'none' }])
    } else if (cs.position === 'fixed' && !framed(el, false) && (over || scrollY + (height - vh) > 0)) {
      const r = el.getBoundingClientRect()
      const full = r.height >= vh * 0.9
      const low = r.top + r.height / 2 > vh / 2 && !full
      const by = pageTop - scrollY + (low ? height - vh : 0)
      // What lies over the whole window (a backdrop) lies over all of it.
      const tall = full && grow ? parseFloat(cs.height) + grow + 'px' : cs.height
      work.push([el, { top: parseFloat(cs.top) + by + 'px', bottom: 'auto', height: tall, 'max-height': 'none', transition: 'none' }])
    }
  }
  for (const [el, props] of work) set(el, props)
  // Centred by a transform, it moved up as it grew.
  for (const [el, top] of pinned) {
    const off = top - el.getBoundingClientRect().top
    if (Math.abs(off) > 0.5) set(el, { top: parseFloat(getComputedStyle(el).top) + off + 'px' })
  }
  await frame()
  const inner = !!scroller && scroller.scrollHeight > scroller.clientHeight + 40
  return { width: root.clientWidth || innerWidth, top: pageTop, height: Math.max(height, 1), dpr: devicePixelRatio, inner, over }
})()`

interface Prepared { width: number; top: number; height: number; dpr: number; inner: boolean; over: boolean }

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
    const top = page.top * zoom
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
        clip: { x: 0, y: top + y, width, height: Math.min(step, shown - y), scale },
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
      over: page.over,
    }
  } catch (err) {
    log.warn('page-screenshot: failed', String(err))
    return null
  } finally {
    if (!wc.isDestroyed()) await run('globalThis.restorePage?.()').catch(() => {})
    releaseDebugger(wc, 'screenshot')
  }
}
