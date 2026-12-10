// Opens a tab's DevTools; scripts/check-devtools-device-mode.mjs runs it, so no relative imports.
import type { WebContents } from 'electron'

// Docked: Electron emulates a device (DevTools' device toolbar, Ctrl+Shift+M) only for docked
// DevTools; undocked, the toggle lights up and the page keeps its size, User-Agent and mouse.
// Left, not right: in a window with titleBarOverlay (ours on Windows) Electron turns 'right'
// into a separate window. Bottom halves the emulated phone's height.
// The mode reaches DevTools as its dock side (GetPreferences), so a side saved as 'undocked'
// by 1.1.395–1.1.424 doesn't matter.
export const PAGE_DEVTOOLS_MODE = 'left'

export function openPageDevTools(wc: WebContents): void {
  wc.openDevTools({ mode: PAGE_DEVTOOLS_MODE })
}
