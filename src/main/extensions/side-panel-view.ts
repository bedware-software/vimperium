// When a side panel's page may be put on screen (side-panel.ts places it).
// Electron only, so scripts/check-side-panel-flash.mjs runs this very code.

import type { WebContentsView } from 'electron'

const SEE_THROUGH = '#00000000'
/** A page whose scripts hold dom-ready back is shown after this anyway. */
const READY_WAIT_MS = 1500

/**
 * Calls onReady once the panel's page has run its scripts (dom-ready); until
 * then the view is to stay off screen, the column's own background showing.
 * Shown at once, it flashed: the extension page's new renderer paints white
 * until its first frame, the view's colour reaching it only when set again
 * after the commit; and a page like Claude's paints light before its script
 * picks the dark theme.
 */
export function whenSidePanelReady(view: WebContentsView, onReady: () => void): void {
  const wc = view.webContents
  let done = false
  const ready = (): void => {
    if (done || wc.isDestroyed()) return
    done = true
    onReady()
  }
  view.setBackgroundColor(SEE_THROUGH)
  wc.on('did-navigate', () => {
    try { view.setBackgroundColor(SEE_THROUGH) } catch { /* view gone */ }
    setTimeout(ready, READY_WAIT_MS)
  })
  wc.on('dom-ready', ready)
  wc.on('did-fail-load', (_e, _code, _desc, _url, isMainFrame) => { if (isMainFrame) ready() })
}
