// Pages opened from disk, through the real src/main/dark-pages.ts and the tab
// preload: Dark pages' rule for local files, what the menu is told of a page
// dark by itself, and that a script may name its own things close and focus.
//   npx electron-vite build && npx electron scripts/check-local-files.mjs
// Exit code 1 on any miss.

import { app, BrowserWindow, ipcMain, nativeTheme } from 'electron'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { rolldown } from 'rolldown'
import { sampleLightness } from '../src/shared/dark-pages-fixes.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const data = mkdtempSync(join(tmpdir(), 'vimperium-local-files-'))
app.setPath('userData', data)
app.disableHardwareAcceleration()
app.dock?.hide()
app.on('window-all-closed', () => {})
ipcMain.handle('vimperium-vim-state', () => null)

let failed = false
const expect = (what, ok, got) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${got}`)
  if (!ok) failed = true
}

const PAGES = {
  light: '<body style="background:#fff;color:#111"><h1>Light',
  bare: '<body><h1>No colours of its own',
  hard: '<html data-theme="dark"><style>[data-theme=dark] body{background:#111;color:#eee}</style><body><h1>Dark, always',
  own: '<style>body{background:#fff}@media(prefers-color-scheme:dark){body{background:#111;color:#eee}}</style><body><h1>Either',
  scheme: '<style>:root{color-scheme:dark}</style><body><h1>Dark canvas',
}
const SCRIPTS = {
  'const close': 'const close = () => 1',
  'let focus': 'let focus = 2',
  'function close': 'function close() {}',
  'window.close() and focus()': 'window.close(); window.focus()',
}

app.whenReady().then(async () => {
  // A page not asked to be dark follows the OS.
  nativeTheme.themeSource = 'light'
  const bundle = await rolldown({ input: join(root, 'src/main/dark-pages.ts'), platform: 'node', external: ['electron'], logLevel: 'silent' })
  await bundle.write({ file: join(data, 'dark-pages.mjs'), format: 'esm', codeSplitting: false })
  const main = await import(pathToFileURL(join(data, 'dark-pages.mjs')).href)
  main.registerDarkPagesIpc()
  const config = (over) => main.applySyncedDarkPages({ mode: 'on', style: 'smart', sites: {}, ...over })

  const open = async (name, html) => {
    const file = join(data, `${name.replace(/\W+/g, '-')}.html`)
    writeFileSync(file, `<!doctype html>${html}`)
    const win = new BrowserWindow({
      show: false, width: 800, height: 600,
      webPreferences: { offscreen: true, preload: join(root, 'out/preload/webview-stealth.js'), contextIsolation: true, sandbox: true },
    })
    main.trackDarkPages(win.webContents, { setBackground: () => {}, opaque: true, tabId: name })
    await win.loadFile(file)
    return win
  }
  config({})
  const wins = Object.fromEntries(await Promise.all(Object.entries(PAGES).map(async ([k, html]) => [k, await open(k, html)])))

  const step = async (what, over, dark, ownDark) => {
    config(over)
    await new Promise((r) => setTimeout(r, 2500))
    console.log(what)
    for (const [k, win] of Object.entries(wins)) {
      const img = await win.webContents.capturePage()
      const { width, height } = img.getSize()
      const l = sampleLightness(img.toBitmap(), width, height, { width: 800, points: [600, 400] })[0]
      expect(`${k} ${dark.includes(k) ? 'dark' : 'light'}`, dark.includes(k) ? l < 0.3 : l > 0.7, l.toFixed(2))
      const own = main.darkPagesOwnDark().includes(k)
      expect(`${k} dark by itself: ${ownDark.includes(k)}`, own === ownDark.includes(k), own)
    }
  }
  const all = Object.keys(PAGES)
  await step('on for every page', {}, all, ['hard', 'own', 'scheme'])
  await step('local files never dark', { sites: { 'file://': 'light' } }, ['hard', 'scheme'], ['hard', 'scheme'])
  await step('off, local files always dark', { mode: 'off', sites: { 'file:///any/file.html': 'dark' } }, all, ['hard', 'own', 'scheme'])
  await step('off', { mode: 'off' }, ['hard', 'scheme'], ['hard', 'scheme'])

  console.log('scripts')
  for (const [name, code] of Object.entries(SCRIPTS)) {
    const win = await open(name, `<body>EMPTY<script>${code}; document.body.textContent = 'ran'</script>`)
    const text = win.isDestroyed() ? 'window closed' : await win.webContents.executeJavaScript('document.body.textContent')
    expect(name, text === 'ran', text)
  }
  app.exit(failed ? 1 : 0)
}).catch((err) => { console.error(err); app.exit(1) })
