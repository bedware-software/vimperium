// Opens a tab's DevTools docked; scripts/check-devtools-device-mode.mjs runs it, so no relative imports.
import type { WebContents } from 'electron'

// Electron emulates a device (DevTools' device toolbar, Ctrl+Shift+M) only for docked DevTools:
// undocked, the toggle lights up and the page keeps its size, User-Agent and mouse.
const DOCK_SIDE = 'right'

// `mode` alone doesn't dock: Electron passes it to the frontend through a global
// (UI.DockController.instance) this frontend no longer has, so DevTools opens on its saved
// side — 'undocked' in profiles from 1.1.395 on. Only 'undocked' is moved: left/bottom dock too.
// Waits for the inspector view: DockController.instance() before it would build a second one.
const DOCK_SCRIPT = `(async () => {
  const UI = await import('devtools://devtools/bundled/ui/legacy/legacy.js')
  for (let i = 0; i < 100 && !UI.InspectorView.InspectorView.maybeGetInspectorViewInstance(); i++) {
    await new Promise((r) => setTimeout(r, 100))
  }
  const dock = UI.DockController.DockController.instance()
  if (dock.dockSide() === 'undocked') dock.setDockSide('${DOCK_SIDE}')
  return dock.dockSide()
})()`

/** Settles with the dock side DevTools ended up on. */
export function openPageDevTools(wc: WebContents): Promise<string> {
  const docked = new Promise<string>((resolve, reject) => {
    wc.once('devtools-opened', () => {
      const dt = wc.devToolsWebContents
      if (!dt || dt.isDestroyed()) return resolve('closed')
      const run = (): void => { dt.executeJavaScript(DOCK_SCRIPT).then(resolve, reject) }
      if (dt.isLoading()) dt.once('did-finish-load', run)
      else run()
    })
  })
  wc.openDevTools({ mode: DOCK_SIDE })
  return docked
}
