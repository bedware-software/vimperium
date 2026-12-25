// Headless check of Dark pages' fixes for what Chromium's Auto Dark Mode
// leaves light (src/preload/dark-pages-fixes.ts). Needs a build (out/preload):
//   npx electron-vite build && npx electron scripts/check-dark-pages.mjs
// Loads scripts/dark-pages/cases.html in an offscreen window with the tab
// preload and Auto Dark Mode on, and checks each [data-probe] pixel against its
// data-expect (dark | light). Exit code 1 on any mismatch.
// Before / after pictures of any pages:
//   npx electron scripts/check-dark-pages.mjs --shots <dir> <url>...
// writes <dir>/<n>-before.png (Chromium alone) and <n>-after.png.

import { app, BrowserWindow, ipcMain } from 'electron'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { darkFixesCss, sampleLightness } from '../src/shared/dark-pages-fixes.ts'
import { darkInkCss } from '../src/shared/dark-pages-ink.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const preload = join(root, 'out/preload/webview-stealth.js')
const args = process.argv.slice(process.argv.indexOf(fileURLToPath(import.meta.url)) + 1)
const shotsAt = args.indexOf('--shots')
const SETTLE_MS = Number(process.env.SETTLE_MS || 4000)

app.disableHardwareAcceleration()
// Each page gets its own window, and the last one closing mustn't quit.
app.on('window-all-closed', () => {})

let fixesOn = true
ipcMain.on('dark-pages:comfort-css', (e) => {
  e.returnValue = fixesOn ? { css: `${darkFixesCss()}\n${darkInkCss()}`, dark: true, repaint: true } : { css: '', repaint: false }
})
ipcMain.handle('dark-pages:image', async (_e, url) => {
  // As main/dark-pages.ts does, file: included for the cases page.
  const res = url.startsWith('file:') ? null : await _e.sender.session.fetch(url).catch(() => null)
  if (url.startsWith('file:')) return { type: url.endsWith('.png') ? 'image/png' : '', data: new Uint8Array(readFileSync(fileURLToPath(url))) }
  return res?.ok ? { type: res.headers.get('content-type') ?? '', data: new Uint8Array(await res.arrayBuffer()) } : null
})
ipcMain.handle('dark-pages:sample', async (e, req) => {
  const img = await e.sender.capturePage()
  const size = img.getSize()
  return img.isEmpty() ? null : sampleLightness(img.toBitmap(), size.width, size.height, req)
})

async function open(url, fixes, height = 800) {
  fixesOn = fixes
  const win = new BrowserWindow({
    show: false,
    width: 1200,
    height,
    webPreferences: { offscreen: true, preload, contextIsolation: true, sandbox: true },
  })
  const wc = win.webContents
  wc.debugger.attach()
  await wc.loadURL('about:blank').catch(() => {})
  await wc.debugger.sendCommand('Emulation.setAutoDarkModeOverride', { enabled: true })
  await wc.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
  // A page that never finishes loading is pictured as it is by then.
  await Promise.race([wc.loadURL(url).catch(() => {}), new Promise((r) => setTimeout(r, 20_000))])
  await new Promise((r) => setTimeout(r, SETTLE_MS))
  return win
}

function lightnessAt(img, x, y, cssWidth) {
  return sampleLightness(img.toBitmap(), img.getSize().width, img.getSize().height, { width: cssWidth, points: [x, y] })[0]
}

app.whenReady().then(async () => {
  let failed = false
  if (shotsAt >= 0) {
    const dir = resolve(args[shotsAt + 1])
    mkdirSync(dir, { recursive: true })
    const urls = args.slice(shotsAt + 2)
    for (const [i, url] of urls.entries()) {
      for (const fixes of [false, true]) {
        const win = await open(url, fixes)
        const marks = await win.webContents.executeJavaScript(
          `[...document.querySelectorAll('[data-vimperium-dark-backdrop],[data-vimperium-dark-cutout]')]
            .map((e) => e.tagName.toLowerCase() + ' ' + (e.getAttribute('data-vimperium-dark-backdrop') || 'cutout')).join(', ') || 'nothing'`).catch(() => '?')
        writeFileSync(join(dir, `${i + 1}-${fixes ? 'after' : 'before'}.png`), (await win.webContents.capturePage()).toPNG())
        if (fixes) console.log(`${i + 1}. ${url}: ${marks}`)
        win.destroy()
      }
    }
  } else {
    const page = pathToFileURL(join(root, 'scripts/dark-pages/cases.html')).href
    for (const fixes of [false, true]) {
      const win = await open(page, fixes, 1560)
      const img = await win.webContents.capturePage()
      if (process.env.SAVE) writeFileSync(join(process.env.SAVE, `cases-${fixes ? 'after' : 'before'}.png`), img.toPNG())
      const probes = await win.webContents.executeJavaScript(`[...document.querySelectorAll('[data-probe]')].map((e) => {
        const r = e.getBoundingClientRect()
        const at = e.dataset.at
        const label = (e.closest('.p').querySelector('b') || e.closest('.p')).textContent.trim().slice(0, 24)
        return { label, expect: e.dataset.expect,
          x: at === 'border' || at === 'stroke' || at === 'center' ? r.left + r.width / 2 : at === 'shadow' ? r.right + 1 : r.right - 12,
          y: at === 'border' ? r.top + 1 : at === 'stroke' ? r.top : at === 'center' ? r.top + r.height / 2 : at === 'shadow' ? r.top + r.height / 2 : r.top + 12 }
      })`)
      console.log(fixes ? '\nwith the fixes' : 'Chromium alone')
      for (const p of probes) {
        const l = lightnessAt(img, p.x, p.y, 1200)
        const ok = p.expect === 'dark' ? l < 0.3 : l > 0.45
        console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${p.label.padEnd(24)} ${p.expect.padEnd(5)} lightness ${l.toFixed(2)}`)
        if (fixes && !ok) failed = true
      }
      if (fixes) {
        const held = await win.webContents.executeJavaScript('window.heldBeforePaint')
        const ok = held === 'hold-before,hold-before'
        console.log(`  ${ok ? 'ok  ' : 'FAIL'} held before first paint     ${held}`)
        if (!ok) failed = true
      }
      win.destroy()
    }
  }
  app.exit(failed ? 1 : 0)
})
