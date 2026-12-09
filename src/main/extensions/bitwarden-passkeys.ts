// Bitwarden's passkey picker (its fido2 pop-out, a window popup-windows.ts opens): picks the
// only passkey where Settings → Passwords says so, and adds "Remember for this site" to it.
// Bitwarden has no API for this; it reads Bitwarden's DOM, so a redesign of that window
// only stops it (the picker then waits for a click as before).

import { app, BrowserWindow } from 'electron'
import { log } from '../log'
import { loadSettings, saveSettings } from '../settings-store'

// Chrome Web Store and Edge Add-ons; the renderer's Passwords section has the same pair.
const BITWARDEN_EXTENSION_IDS = new Set(['nngceckbapebfimnlniiiahkandclblb', 'jbkfoedolllekgbhcbcoahefnbanhhlh'])
// The passkey request has to follow the owner's own click or key in that tab, so a page
// can't sign itself in on load. Bitwarden may ask to unlock first, hence the room.
const INPUT_BEFORE_REQUEST_MS = 20_000

const lastInputAt = new Map<number, number>()

export function trackTabInputForPasskeys(): void {
  app.on('web-contents-created', (_event, wc) => {
    const id = wc.id
    const mark = (): void => { lastInputAt.set(id, Date.now()) }
    // Keys Vimperium's own bindings take (hints) never reach input-event.
    wc.on('before-input-event', (_e, input) => { if (input.type === 'keyDown') mark() })
    wc.on('input-event', (_e, input) => { if (input.type === 'mouseDown') mark() })
    wc.once('destroyed', () => lastInputAt.delete(id))
  })
}

interface PickRequest {
  host: string
  senderTabId: number
}

// Bitwarden's URL: popup/index.html?uilocation=popout&singleActionPopout=…#/fido2?sessionId=…&senderTabId=…&senderUrl=…
function pickRequestOf(url: string): PickRequest | null {
  try {
    const u = new URL(url)
    if (u.protocol !== 'chrome-extension:' || !BITWARDEN_EXTENSION_IDS.has(u.host) || u.pathname !== '/popup/index.html') return null
    if (!u.hash.startsWith('#/fido2?')) return null
    const params = new URLSearchParams(u.hash.slice('#/fido2?'.length))
    const host = new URL(params.get('senderUrl') ?? '').hostname.toLowerCase()
    const senderTabId = Number(params.get('senderTabId'))
    return host ? { host, senderTabId } : null
  } catch {
    return null
  }
}

export function attachBitwardenPasskeyPicker(win: BrowserWindow, url: string): void {
  const request = pickRequestOf(url)
  if (!request) return
  const { bitwardenPasskeyPick: mode, bitwardenPasskeySites: sites } = loadSettings().passwordManager
  if (mode === 'off') return
  const listed = mode === 'all' || sites.includes(request.host)
  const lastInput = lastInputAt.get(request.senderTabId) ?? 0
  const autoPick = listed && Date.now() - lastInput < INPUT_BEFORE_REQUEST_MS
  const offerRemember = mode === 'sites' && !listed
  log.info('bitwarden passkeys: sign-in window', { mode, listed, sinceInputMs: lastInput ? Date.now() - lastInput : null, autoPick, offerRemember })
  if (!autoPick && !offerRemember) return
  const wc = win.webContents
  wc.once('did-finish-load', () => {
    if (wc.isDestroyed()) return
    wc.executeJavaScript(`(${pickerScript.toString()})(${JSON.stringify({ autoPick, offerRemember })})`)
      .then((result: { picked: 'auto' | 'user' | null; remember?: boolean }) => {
        log.info('bitwarden passkeys: picker', { host: request.host, autoPick, picked: result?.picked ?? null, remember: !!result?.remember })
        if (result?.picked === 'user' && result.remember) rememberSite(request.host)
      })
      .catch(() => { /* the window closed first */ })
  })
}

function rememberSite(host: string): void {
  const settings = loadSettings()
  const pm = settings.passwordManager
  if (pm.bitwardenPasskeySites.includes(host)) return
  settings.passwordManager = { ...pm, bitwardenPasskeySites: [...pm.bitwardenPasskeySites, host] }
  saveSettings(settings)
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('settings:updated', settings)
  }
}

// SERIALIZED into Bitwarden's pop-out page: self-contained.
// The sign-in list is YQ in Bitwarden's fido2 component: rows straight under a bit-section's <section>.
// Saving a passkey has a bit-search and a bit-section-header; "you already have one" nests
// its rows in a div. Neither may be clicked.
function pickerScript(opts: { autoPick: boolean; offerRemember: boolean }): Promise<{ picked: 'auto' | 'user' | null; remember?: boolean }> {
  return new Promise((resolve) => {
    let finished = false
    let box: HTMLInputElement | null = null
    const signInRows = (): Element[] | null => {
      if (document.querySelector('bit-search')) return null
      const rows = Array.from(document.querySelectorAll('app-fido2-cipher-row'))
      // bit-section renders its content inside a <section>.
      const section = rows[0]?.parentElement
      if (!section || section.tagName !== 'SECTION' || section.parentElement?.tagName !== 'BIT-SECTION') return null
      if (section.querySelector('bit-section-header')) return null
      return rows.every((r) => r.parentElement === section) ? rows : null
    }
    const finish = (result: { picked: 'auto' | 'user' | null; remember?: boolean }): void => {
      if (finished) return
      finished = true
      observer.disconnect()
      clearTimeout(giveUp)
      resolve(result)
    }
    const check = (): void => {
      const rows = signInRows()
      if (!rows || rows.length !== 1) return
      const button = rows[0].querySelector('button') as HTMLButtonElement | null
      if (!button) return
      if (opts.autoPick) {
        observer.disconnect()
        // A beat so Angular has bound the row before the click.
        setTimeout(() => { button.click(); finish({ picked: 'auto' }) }, 150)
        return
      }
      if (!opts.offerRemember || box) return
      const label = document.createElement('label')
      label.style.cssText = 'display:flex;align-items:center;gap:8px;margin:12px 4px 0;font-size:13px;cursor:pointer;'
      box = document.createElement('input')
      box.type = 'checkbox'
      box.style.cssText = 'width:16px;height:16px;margin:0;cursor:pointer;'
      label.append(box, document.createTextNode('Remember for this site — next time Vimperium picks this passkey'))
      rows[0].after(label)
      rows[0].addEventListener('click', () => finish({ picked: 'user', remember: !!box?.checked }), true)
    }
    const observer = new MutationObserver(check)
    observer.observe(document.documentElement, { childList: true, subtree: true })
    const giveUp = setTimeout(() => finish({ picked: null }), 10 * 60_000)
    check()
  })
}
