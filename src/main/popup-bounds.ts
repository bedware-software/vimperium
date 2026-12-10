// Size and place of DetachedWindow popups with a `persistKey`, kept here, not
// in the renderer: main's setBounds lands on the exact size (a window.open
// popup built from its features drifts a pixel or two at 150%), and main sees
// the window close however it closes. Renderer half: DetachedWindow.tsx.

import Store from 'electron-store'
import { screen, type BrowserWindow, type Rectangle } from 'electron'
import { log } from './log'

/** Features-string token naming the popup's saved bounds. Mirrored in
 *  src/renderer/src/components/DetachedWindow.tsx. */
const PERSIST_FEATURE_RE = /(?:^|,)\s*vimperium-persist=([\w:-]{1,64})\s*(?:,|$)/

const MIN_SIZE = 200
// Enough of the window on a screen to grab it again.
const MIN_VISIBLE_W = 80
const MIN_VISIBLE_H = 60

const store = new Store<{ bounds: Record<string, Rectangle> }>({
  name: 'vimperium-popup-bounds',
  defaults: { bounds: {} },
})

export function persistKeyFromFeatures(features: string): string | null {
  return PERSIST_FEATURE_RE.exec(features)?.[1] ?? null
}

/** The bounds it had when last closed, or null when none are kept or the
 *  screen they were on is gone. */
export function savedPopupBounds(key: string): Rectangle | null {
  const b = store.get('bounds')[key]
  if (!b || ![b.x, b.y, b.width, b.height].every(Number.isFinite) || b.width < MIN_SIZE || b.height < MIN_SIZE) return null
  const area = screen.getDisplayMatching(b).workArea
  const visibleW = Math.min(b.x + b.width, area.x + area.width) - Math.max(b.x, area.x)
  const visibleH = Math.min(b.y + b.height, area.y + area.height) - Math.max(b.y, area.y)
  if (visibleW < MIN_VISIBLE_W || visibleH < MIN_VISIBLE_H) return null
  return { x: b.x, y: b.y, width: Math.min(b.width, area.width), height: Math.min(b.height, area.height) }
}

/** Keep the popup's bounds once the user has moved or resized it. Read as it
 *  changes and written on 'closed': a page's window.close() closes it with
 *  no 'close' event, and by 'closed' getBounds is gone. */
export function rememberPopupBounds(win: BrowserWindow, key: string): void {
  let opened: Rectangle | null = null
  let last: Rectangle | null = null
  // After the bounds main just set have settled, so they don't count as a change.
  setImmediate(() => {
    if (win.isDestroyed()) return
    opened = win.getBounds()
    const read = (): void => {
      if (!win.isDestroyed() && !win.isMinimized()) last = win.getBounds()
    }
    win.on('move', read)
    win.on('resize', read)
  })
  win.once('closed', () => {
    if (!last || !opened) return
    if (last.x === opened.x && last.y === opened.y && last.width === opened.width && last.height === opened.height) return
    store.set('bounds', { ...store.get('bounds'), [key]: last })
    log.info('popup-bounds: kept', { key, ...last })
  })
}
