// Windows extensions open with chrome.windows.create({type:'popup'}) — e.g.
// Bitwarden's "Pop out to a new window". Registered with the library as a
// one-tab window in chrome-extensions-bridge.ts.

import { BrowserWindow, dialog, nativeTheme, screen, type Session } from 'electron'
import { log } from '../log'
import { installFrameStorageBridge } from '../tab-views'
import { attachBitwardenPasskeyPicker } from './bitwarden-passkeys'
import type { PopupWindowDetails } from '../chrome-extensions-bridge'

const DEFAULT_WIDTH = 400
const DEFAULT_HEIGHT = 600
const MIN_SIZE = 200

export function createExtensionPopupWindow(
  ses: Session,
  details: PopupWindowDetails,
  url: string,
  openInWorkspace: (url: string) => void,
): BrowserWindow {
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
  const width = Math.min(Math.max(details.width ?? DEFAULT_WIDTH, MIN_SIZE), area.width)
  const height = Math.min(Math.max(details.height ?? DEFAULT_HEIGHT, MIN_SIZE), area.height)
  // Extensions place popouts relative to the window they came from; one off
  // every screen (a monitor since unplugged) is centred instead.
  const placed =
    typeof details.left === 'number' && typeof details.top === 'number'
      ? screen.getAllDisplays().some((d) => {
          const wa = d.workArea
          return details.left! >= wa.x && details.left! < wa.x + wa.width && details.top! >= wa.y && details.top! < wa.y + wa.height
        })
      : false
  const win = new BrowserWindow({
    width,
    height,
    ...(placed ? { x: details.left, y: details.top } : {}),
    show: false,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#202020' : '#ffffff',
    // Sandboxed like the toolbar popup view: the library's preload (chrome.*)
    // and the worker preload only run in sandboxed extension renderers.
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  const wc = win.webContents
  const extensionId = /^chrome-extension:\/\/([a-p]{32})\//i.exec(url)?.[1] ?? 'unknown'
  win.once('ready-to-show', () => {
    if (details.focused === false) return win.showInactive()
    win.show()
    // Opened from a page's inline menu, a bare show() left it behind the workspace window.
    win.moveTop()
    win.focus()
  })
  // Bitwarden's popout holds a beforeunload; Electron then cancels the close
  // without a word, so the X did nothing. Ask as Chrome does.
  wc.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question',
      title: 'Leave site?',
      message: 'Leave site?',
      detail: 'Changes that you made may not be saved.',
      buttons: ['Leave', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    })
    if (choice === 0) event.preventDefault()
  })
  wc.setWindowOpenHandler(({ url: target }) => {
    openInWorkspace(target)
    return { action: 'deny' }
  })
  // Menu accelerators go to the workspace's renderer, which this window
  // hasn't got: Cmd/Ctrl+W closes it here.
  wc.on('before-input-event', (event, input) => {
    const mod = process.platform === 'darwin' ? input.meta : input.control
    if (input.type === 'keyDown' && mod && !input.shift && !input.alt && input.key.toLowerCase() === 'w') {
      event.preventDefault()
      win.close()
    }
  })
  wc.on('did-finish-load', () => {
    if (!wc.getURL().startsWith('chrome-extension://')) return
    installFrameStorageBridge(wc, `window/${extensionId}`).catch((err) =>
      log.warn('extension window: storage bridge install threw', { extensionId, err: String(err) }),
    )
  })
  wc.on('console-message', (e) => {
    const detail = e as unknown as { level?: string; message?: string; sourceId?: string; line?: number }
    if (detail.level !== 'warning' && detail.level !== 'error') return
    log.info('extension window console', {
      extensionId,
      level: detail.level,
      sourceId: detail.sourceId,
      line: detail.line,
      msg: String(detail.message ?? '').slice(0, 400),
    })
  })
  attachBitwardenPasskeyPicker(win, url)
  wc.loadURL(url).catch((err) => log.warn('extension window: load failed', { extensionId, url, err: String(err) }))
  log.info('extensions: popup window opened', { extensionId, width, height })
  return win
}
