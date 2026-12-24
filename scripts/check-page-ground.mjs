// What's under a page and the ink on it, through the real src/main/dark-pages.ts
// and the tab preload, on a shop's markup (scripts/dark-pages/shop.html):
//   npx electron-vite build && npx electron scripts/check-page-ground.mjs
//   light  a page that paints no background is white, not Vimperium's black;
//   dark   with the contrast slider moved, no strips beside the page's own grey;
//          icons and logos readable, greens not duller than the page's;
//   flash  the window filmed: no light frame before a dark page, no dark one
//          before a light page once the tab has a page.
// The parts run at once, each in its own Electron; a part's name runs it alone.
// SAVE=<dir> writes pictures. Exit code 1 on any miss.

import { app, BrowserWindow, WebContentsView, ipcMain } from 'electron'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { rolldown } from 'rolldown'

const PARTS = ['light', 'dark', 'flash']
const part = PARTS.find((p) => process.argv.includes(p))
if (!part) {
  app.dock?.hide()
  const codes = await Promise.all(PARTS.map((p) => new Promise((done) => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), p], { stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    child.stdout.on('data', (d) => { out += d })
    child.on('close', (code) => { console.log(`== ${p}\n${out}`); done(code) })
  })))
  process.exit(codes.every((c) => c === 0) ? 0 : 1)
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const data = mkdtempSync(join(tmpdir(), 'vimperium-ground-'))
app.setPath('userData', data)
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
setTimeout(() => { console.log('  FAIL timed out'); app.exit(1) }, 45_000)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
const bright = ([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 4)
const contrast = (c) => c.map((v) => v * 0.82 + 127.5 * 0.18)
let failed = false
const expect = (what, ok, got) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${got}`)
  if (!ok) failed = true
}

const APP = [14, 13, 12]
const OWN_DARK = [38, 38, 36]
const server = createServer(async (q, res) => {
  const { pathname } = new URL(q.url, 'http://x')
  if (pathname.endsWith('.css')) {
    await sleep(400)
    return res.writeHead(200, { 'content-type': 'text/css' }).end(pathname === '/dark.css' ? `body{background:rgb(${OWN_DARK})}` : 'body{color:#000}')
  }
  res.writeHead(200, { 'content-type': 'text/html' })
  res.end(pathname === '/shop' ? readFileSync(join(root, 'scripts/dark-pages/shop.html'))
    : `<!doctype html><link rel="stylesheet" href="${pathname}.css">text`)
})

app.whenReady().then(async () => {
  await new Promise((r) => server.listen(0, r))
  const at = (path, host = '127.0.0.1') => `http://${host}:${server.address().port}/${path}`
  const bundle = await rolldown({ input: join(root, 'src/main/dark-pages.ts'), platform: 'node', external: ['electron'], logLevel: 'silent' })
  await bundle.write({ file: join(data, 'dark-pages.mjs'), format: 'esm', codeSplitting: false })
  const main = await import(pathToFileURL(join(data, 'dark-pages.mjs')).href)
  ipcMain.handle('vimperium-vim-state', () => null)
  main.registerDarkPagesIpc()

  // As Vimperium's window in its dark theme: black, the renderer's background, the tab's view over it.
  const film = part === 'flash'
  const win = new BrowserWindow({ width: 1000, height: 700, x: 40, y: 60, show: false, alwaysOnTop: film, backgroundColor: '#000000' })
  win.showInactive()
  await win.loadURL(`data:text/html,<style>html{background:rgb(${APP})}</style>`)
  const newTab = () => {
    const view = new WebContentsView({ webPreferences: { preload: join(root, 'out/preload/webview-stealth.js'), contextIsolation: true } })
    // As main/tab-views.ts sets it.
    view.setBackgroundColor('#00000000')
    win.contentView.addChildView(view)
    main.trackDarkPages(view.webContents, { tabId: 't', setBackground: (c) => view.setBackgroundColor(c ?? '#00000000') })
    view.setBounds({ x: 0, y: 0, width: 1000, height: 640 })
    return view
  }

  if (part === 'flash') {
    main.applySyncedDarkPages({ mode: 'off' })
    writeFileSync(join(data, 'film.js'), `const { ipcRenderer } = require('electron')
      ipcRenderer.on('film', async (_e, id) => {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: id, minFrameRate: 60, maxFrameRate: 60 } } })
        const reader = new MediaStreamTrackProcessor({ track: stream.getVideoTracks()[0] }).readable.getReader()
        const ctx = new OffscreenCanvas(3, 3).getContext('2d', { willReadFrequently: true })
        for (;;) {
          const { value: f } = await reader.read()
          if (!f) break
          ctx.drawImage(f, f.displayWidth / 2, f.displayHeight * 0.6, 3, 3, 0, 0, 3, 3)
          f.close()
          ipcRenderer.send('frame', [...ctx.getImageData(1, 1, 1, 1).data].slice(0, 3))
        }
      })`)
    const camera = new BrowserWindow({ show: false, webPreferences: { preload: join(data, 'film.js'), backgroundThrottling: false } })
    await camera.loadURL(at('camera'))
    let frames = []
    const started = new Promise((r) => ipcMain.once('frame', r))
    ipcMain.on('frame', (_e, c) => frames.push(c))
    camera.webContents.send('film', win.getMediaSourceId())
    await started
    await sleep(300)
    const go = async (what, view, url, allowed, last) => {
      frames = []
      view.webContents.loadURL(url).catch(() => {})
      await sleep(1100)
      const strays = frames.filter((c) => !allowed.some((a) => near(c, a)))
      const seen = [...new Set(frames.map(hex))].join(' ')
      expect(what, frames.length > 20 && !strays.length && near(frames.at(-1), last), `${frames.length} frames, ${seen}`)
    }
    const WHITE = [255, 255, 255]
    let tab = newTab()
    await go('new tab, a dark site', tab, at('dark'), [APP, OWN_DARK], OWN_DARK)
    await go('then a light one', tab, at('light', 'localhost'), [OWN_DARK, WHITE], WHITE)
    await go('light to light', tab, at('light'), [WHITE], WHITE)
    await go('light to dark', tab, at('dark', 'localhost'), [WHITE, OWN_DARK], OWN_DARK)
    await go('dark to dark', tab, at('dark'), [OWN_DARK], OWN_DARK)
    win.contentView.removeChildView(tab)
    tab.webContents.close()
    await sleep(300)
    tab = newTab()
    await go('new tab, a light site', tab, at('light'), [APP, WHITE], WHITE)
    app.exit(failed ? 1 : 0)
    return
  }

  main.applySyncedDarkPages(part === 'dark' ? { mode: 'on', style: 'smart', contrast: 82 } : { mode: 'off' })
  const tab = newTab()
  const wc = tab.webContents
  await main.readyDarkFirstLoad(wc, at('shop'))
  await wc.loadURL(at('shop'))
  let img
  const read = async (step) => {
    await sleep(2500)
    img = await wc.capturePage()
    if (!process.env.SAVE) return
    mkdirSync(process.env.SAVE, { recursive: true })
    writeFileSync(join(process.env.SAVE, `shop-${step}.png`), img.toPNG())
  }
  const px = (x, y) => {
    const { width } = img.getSize()
    const k = width / 1000
    const b = img.toBitmap()
    const o = (Math.round(y * k) * width + Math.round(x * k)) * 4
    // Laid over Vimperium's own background, where see-through.
    return [2, 1, 0].map((i, n) => b[o + i] + (APP[n] * (255 - b[o + 3])) / 255)
  }
  const probes = await wc.executeJavaScript(`[...document.querySelectorAll('[data-probe]')].map((e) => {
    const r = e.getBoundingClientRect()
    return { what: e.dataset.probe, want: e.dataset.want, x: r.left + r.width * 0.6, y: r.top + r.height / 2 }
  })`)
  const grounds = (ground) => {
    for (const [what, x, y] of [['beside the card', 40, 400], ['behind the header', 700, 60], ['in the bar', 700, 20], ['in the card', 700, 600]]) {
      expect(`${what} ${hex(ground)}`, near(px(x, y), ground), hex(px(x, y)))
    }
  }

  if (part === 'light') {
    await read('light')
    grounds([255, 255, 255])
    expect('black logo readable', bright(px(probes[1].x, probes[1].y)) < 30, hex(px(probes[1].x, probes[1].y)))
    app.exit(failed ? 1 : 0)
    return
  }

  const VIVID = { 'green text': [0, 178, 86], 'bright green text': [4, 224, 97], 'green text in oklch': [0, 173, 73], 'blue text': [0, 170, 255], 'green button': [4, 224, 97] }
  const inks = () => {
    for (const { what, want, x, y } of probes) {
      const c = px(x, y)
      const ok = want === 'light' ? bright(c) > 170 : want === 'faint' ? bright(c) > 65
        : want === 'dark' ? bright(c) < 110 : bright(c) >= bright(contrast(VIVID[what])) - 3
      expect(`${what}, ${want}`, ok, hex(c))
    }
  }
  await read('dark')
  grounds(contrast([18, 18, 18]))
  inks()

  // The site's own body background comes later, and goes.
  await wc.executeJavaScript(`document.body.style.background = '#336'`)
  await read('body-background')
  expect("the page's own background shows", near(px(40, 400), contrast([51, 51, 102])), hex(px(40, 400)))
  await wc.executeJavaScript(`document.body.style.background = ''`)
  await read('back')
  grounds(contrast([18, 18, 18]))

  main.applySyncedDarkPages({ mode: 'off' })
  await read('off')
  console.log('  turned off')
  grounds([255, 255, 255])
  const left = await wc.executeJavaScript(`document.documentElement.outerHTML.match(/data-vimperium-dark-[a-z-]+/g)`)
  expect('no marks left', !left, left)
  app.exit(failed ? 1 : 0)
}).catch((err) => { console.error(err); console.log(String(err)); app.exit(1) })
