// Opens a tab's DevTools; scripts/check-devtools-device-mode.mjs runs it, so no relative imports.
import type { WebContents } from 'electron'

// Docked: Electron emulates a device (DevTools' device toolbar, Ctrl+Shift+M) only for docked
// DevTools; undocked, the toggle lights up and the page keeps its size, User-Agent and mouse.
// Not right: in a window with titleBarOverlay (ours on Windows) Electron turns 'right' into a
// separate window, which flashes. Bottom is the owner's pick over left (2026-12-10).
// The mode reaches DevTools as its dock side (GetPreferences) on every open, so a side the user
// drags DevTools to lasts until they close; a side saved as 'undocked' by 1.1.395–1.1.424 doesn't matter.
export const PAGE_DEVTOOLS_MODE = 'bottom'

// Device mode with "Fit to window" fits its scale once, on the first size of the page area;
// docked DevTools report a few dozen pixels there before their layout settles, so a phone
// (or Responsive) reopened that way stayed at ~9% until the device was picked again. This fits it again
// whenever the fit and the scale part, so the dock's later size (and any resize) counts.
// Only while auto-adjust is on: a scale the user picked from the list turns it off.
// Module paths are DevTools' bundled ones (Electron 45); a miss is logged, not thrown.
const KEEP_DEVICE_FIT = `(async () => {
  if (window.__vimperiumKeepFit) return 'kept'
  const E = await import('devtools://devtools/bundled/models/emulation/emulation.js')
  const C = await import('devtools://devtools/bundled/core/common/common.js')
  const model = E.DeviceModeModel.DeviceModeModel.instance()
  const auto = C.Settings.Settings.instance().createSetting('emulation.auto-adjust-scale', true)
  let busy = false
  const refit = () => {
    if (busy || !auto.get() || model.type() === 'None') return
    const fit = model.fitScale()
    if (!(fit > 0) || Math.abs(model.scale() - fit) < 0.005) return
    busy = true
    try { model.scaleSetting().set(fit) } finally { busy = false }
  }
  model.addEventListener('Updated', refit)
  refit()
  window.__vimperiumKeepFit = true
  return 'kept'
})()`

export function openPageDevTools(wc: WebContents, onError?: (err: unknown) => void): void {
  wc.once('devtools-opened', () => {
    const dt = wc.devToolsWebContents
    if (!dt || dt.isDestroyed()) return
    dt.executeJavaScript(KEEP_DEVICE_FIT).catch((err: unknown) => onError?.(err))
  })
  wc.openDevTools({ mode: PAGE_DEVTOOLS_MODE })
}
