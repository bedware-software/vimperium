// Whether a page that's to be dark paints light, by the colours it asks for:
// Chromium skips one that declares a dark color-scheme, or 'only light',
// whatever it paints (LIGHT_SCHEME_CSS). Seafile declares "dark light" and is
// light by its own setting. Then what's on screen is sampled, and main told
// when the page stayed light after all, for the moon. Top frame only.

import { ipcRenderer, webFrame } from 'electron'
import { LIGHT_SCHEME_CSS, type SampleRequest } from '../shared/dark-pages-fixes'
import { OPAQUE_TAGS, parseColor } from './dark-pages-fixes'

const CHECK_GAP_MS = 200
/** Long enough for a theme's colour transition and Chromium's repaint. */
const REPORT_DELAY_MS = 700
/** A page found dark isn't pictured again sooner: one that changes all the
 *  time would be captured all the time. */
const SAMPLE_GAP_MS = 5000
/** A sample above this is light, the comfort sliders' darkest included. */
const LIGHT = 0.4

export interface DarkPagesTone {
  setMode(mode: { dark: boolean; repaint: boolean }): void
}

export function createDarkPagesTone(): DarkPagesTone {
  let dark = false
  let repaint = false
  let observer: MutationObserver | null = null
  let schemeKey: string | null = null
  let frame: number | null = null
  let checkTimer: ReturnType<typeof setTimeout> | null = null
  let reportTimer: ReturnType<typeof setTimeout> | null = null
  let lastCheck = 0
  let lastSample = 0
  let reported: boolean | null = null

  function setLightScheme(on: boolean): void {
    if (on === (schemeKey !== null)) return
    if (on) schemeKey = webFrame.insertCSS(LIGHT_SCHEME_CSS)
    else if (schemeKey !== null) {
      try { webFrame.removeInsertedCSS(schemeKey) } catch { /* document gone */ }
      schemeKey = null
    }
  }

  /** The schemes the page declares; not to be read while ours is over them. */
  function declared(): string {
    const root = getComputedStyle(document.documentElement).colorScheme
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme" i]')?.content ?? ''
    const body = document.body ? getComputedStyle(document.body).colorScheme : ''
    return `${root === 'normal' ? meta : root} ${body}`.toLowerCase()
  }

  /** The viewport's points painted a plain light colour, and how many a dark
   *  one. Computed colours are the page's own: Chromium darkens at paint. A
   *  picture says nothing, nor does a point where nothing is painted. */
  function tones(): { light: number[]; dark: number } {
    const out: { light: number[]; dark: number } = { light: [], dark: 0 }
    const colors = new Map<Element, number | 'picture' | null>()
    const toneOf = (el: Element): number | 'picture' | null => {
      let v = colors.get(el)
      if (v === undefined) {
        if (OPAQUE_TAGS.has(el.tagName)) v = 'picture'
        else {
          const cs = getComputedStyle(el)
          const c = parseColor(cs.backgroundColor)
          v = cs.backgroundImage.includes('url(') ? 'picture'
            : c && c[3] >= 0.9 ? (0.3 * c[0] + 0.4 * c[1] + 0.3 * c[2]) / 255
            : null
        }
        colors.set(el, v)
      }
      return v
    }
    const W = innerWidth
    const H = innerHeight
    // The edges too: an image view's picture can leave only them.
    const xs = [4, ...Array.from({ length: 7 }, (_, i) => (W * (i + 0.5)) / 7), W - 4]
    const ys = [4, ...Array.from({ length: 6 }, (_, i) => (H * (i + 0.5)) / 6), H - 4]
    for (const x of xs) {
      for (const y of ys) {
        for (const el of document.elementsFromPoint(x, y)) {
          const tone = toneOf(el)
          if (tone === null) continue
          if (tone === 'picture') break
          if (tone > 0.6) out.light.push(x, y)
          else if (tone < 0.4) out.dark++
          break
        }
      }
    }
    return out
  }

  function check(): void {
    if (!dark || !document.body || document.hidden) return
    lastCheck = Date.now()
    if (repaint) {
      const applied = schemeKey !== null
      if (applied || /\b(dark|only)\b/.test(declared())) {
        const t = tones()
        const light = t.light.length / 2
        // Neither: a page mid-load, or all picture. Keep what's there.
        if (light + t.dark >= 3) setLightScheme(light > t.dark)
      }
    }
    scheduleReport(REPORT_DELAY_MS)
  }

  function scheduleReport(delay: number): void {
    if (!reportTimer) reportTimer = setTimeout(() => { reportTimer = null; void report() }, delay)
  }

  async function report(): Promise<void> {
    if (!dark || !document.body || document.hidden) return
    const t = tones()
    let still = false
    if (t.light.length / 2 > t.dark) {
      const wait = reported === false ? lastSample + SAMPLE_GAP_MS - Date.now() : 0
      if (wait > 0) {
        scheduleReport(wait)
        return
      }
      lastSample = Date.now()
      const req: SampleRequest = { width: innerWidth, points: t.light }
      const samples: unknown = await ipcRenderer.invoke('dark-pages:sample', req).catch(() => null)
      // Not to be pictured now: no news.
      if (!dark || !Array.isArray(samples)) return
      still = (samples as number[]).filter((l) => l > LIGHT).length > samples.length / 2
    }
    if (still === reported) return
    reported = still
    ipcRenderer.send('dark-pages:still-light', still)
  }

  /** In a frame callback, so a page's first frame has the verdict already;
   *  loaded, a page changing all the time is looked at now and then. */
  function schedule(): void {
    if (!dark || frame !== null || checkTimer) return
    const wait = document.readyState === 'complete' ? lastCheck + CHECK_GAP_MS - Date.now() : 0
    const run = (): void => {
      checkTimer = null
      frame = requestAnimationFrame(() => { frame = null; check() })
    }
    if (wait > 0) checkTimer = setTimeout(run, wait)
    else run()
  }

  const onLoaded = (e: Event): void => { if (e.target instanceof HTMLLinkElement) schedule() }
  // Back from the back/forward cache: main has started the page anew.
  const onShow = (e: PageTransitionEvent): void => {
    if (e.persisted) reported = null
    schedule()
  }

  return {
    setMode(mode): void {
      const was = dark
      if (mode.dark === dark && mode.repaint === repaint) return
      dark = mode.dark
      repaint = mode.dark && mode.repaint
      reported = null
      if (!repaint) setLightScheme(false)
      if (dark === was) {
        schedule()
      } else if (dark) {
        observer = new MutationObserver(schedule)
        observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'content', 'data-theme', 'data-bs-theme', 'data-color-mode', 'data-mode', 'theme'] })
        addEventListener('load', schedule)
        addEventListener('resize', schedule)
        addEventListener('pageshow', onShow)
        // A theme fading in: its colours are only there at the end.
        document.addEventListener('transitionend', schedule, true)
        document.addEventListener('load', onLoaded, true)
        document.addEventListener('visibilitychange', schedule)
        schedule()
      } else {
        observer?.disconnect()
        observer = null
        if (frame !== null) cancelAnimationFrame(frame)
        frame = null
        if (checkTimer) clearTimeout(checkTimer)
        checkTimer = null
        if (reportTimer) clearTimeout(reportTimer)
        reportTimer = null
        removeEventListener('load', schedule)
        removeEventListener('resize', schedule)
        removeEventListener('pageshow', onShow)
        document.removeEventListener('transitionend', schedule, true)
        document.removeEventListener('load', onLoaded, true)
        document.removeEventListener('visibilitychange', schedule)
      }
    },
  }
}
