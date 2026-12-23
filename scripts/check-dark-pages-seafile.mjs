// Dark pages on Seafile's markup (scripts/dark-pages/seafile.html), through the
// real src/main/dark-pages.ts and the tab preload: a page that declares a dark
// scheme but paints light, dark photos' thumbnails, and what the moon is told.
//   npx electron-vite build && npx electron scripts/check-dark-pages-seafile.mjs
// Runs its three parts at once, each in its own Electron; a part's name runs it
// alone. SAVE=<dir> writes a picture of each step. Exit code 1 on any miss.

import { app, BrowserWindow } from 'electron'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { rolldown } from 'rolldown'
import { sampleLightness } from '../src/shared/dark-pages-fixes.ts'

const PARTS = ['list', 'view', 'native']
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
const data = mkdtempSync(join(tmpdir(), 'vimperium-dark-seafile-'))
app.setPath('userData', data)
app.disableHardwareAcceleration()
app.on('window-all-closed', () => {})

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = false
const expect = (what, ok, got) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${got}`)
  if (!ok) failed = true
}

async function loadMain() {
  const bundle = await rolldown({ input: join(root, 'src/main/dark-pages.ts'), platform: 'node', external: ['electron'], logLevel: 'silent' })
  const file = join(data, 'dark-pages.mjs')
  await bundle.write({ file, format: 'esm', codeSplitting: false })
  return import(pathToFileURL(file).href)
}

const serve = async (handler) => {
  const server = createServer(handler)
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { server, port: server.address().port }
}

app.whenReady().then(async () => {
  const main = await loadMain()
  main.registerDarkPagesIpc()
  const config = (over) => main.applySyncedDarkPages({ mode: 'on', style: 'smart', sites: {}, ...over })
  config({})

  const page = readFileSync(join(root, 'scripts/dark-pages/seafile.html'))
  let photo = Buffer.alloc(0)
  const cdn = await serve((_q, res) => res.writeHead(200, { 'content-type': 'image/png' }).end(photo))
  const site = await serve((_q, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(page))
  const base = `http://127.0.0.1:${site.port}/`
  // localhost: another site than 127.0.0.1.
  const cdnUrl = `http://localhost:${cdn.port}/thumb.png`

  let n = 0
  const open = async (query) => {
    const win = new BrowserWindow({
      show: false, width: 1200, height: 800,
      webPreferences: { offscreen: true, preload: join(root, 'out/preload/webview-stealth.js'), contextIsolation: true, sandbox: true },
    })
    const tabId = `tab-${++n}`
    main.trackDarkPages(win.webContents, { setBackground: () => {}, tabId })
    await main.readyDarkFirstLoad(win.webContents, base + query)
    // The lightest the header got in any frame, the first included: no flash.
    let lightest = 0
    let frames = 0
    win.webContents.on('paint', (_e, _d, img) => {
      if (!win.webContents.getURL().startsWith(base)) return
      const { width, height } = img.getSize()
      if (width < 2) return
      frames++
      lightest = Math.max(lightest, sampleLightness(img.toBitmap(), width, height, { width: 1200, points: [600, 10] })[0])
    })
    await win.webContents.loadURL(base + query)
    return { win, tabId, flash: () => ({ lightest, frames }) }
  }
  const js = (tab, code) => tab.win.webContents.executeJavaScript(code)
  const look = async (tab, step) => {
    const img = await tab.win.webContents.capturePage()
    if (process.env.SAVE) {
      mkdirSync(process.env.SAVE, { recursive: true })
      writeFileSync(join(process.env.SAVE, `${step.replace(/\W+/g, '-')}.png`), img.toPNG())
    }
    const at = await js(tab, `Object.fromEntries([...document.querySelectorAll('[data-probe]')].map((e) => {
      const r = e.getBoundingClientRect()
      const k = e.dataset.probe
      return [k, k === 'margins' ? [r.left + 100, r.top + 15] : k === 'icon-boxed' ? [r.left + 3, r.top + 3] : [r.left + r.width / 2, r.top + r.height / 2]]
    }))`)
    return Object.fromEntries(Object.entries(at).map(([k, points]) =>
      [k, sampleLightness(img.toBitmap(), img.getSize().width, img.getSize().height, { width: 1200, points })[0]]))
  }
  const PHOTO = 0.76
  const check = async (tab, step, dark, { moonLight = false, repainted = dark } = {}) => {
    console.log(step)
    const l = await look(tab, step)
    for (const k of ['header', 'margins', 'arrow']) expect(k, dark ? l[k] < 0.3 : l[k] > 0.7, l[k].toFixed(2))
    expect('photo unchanged', Math.abs(l.photo - PHOTO) < 0.03, l.photo.toFixed(2))
    for (const k of Object.keys(l).filter((k) => k.startsWith('thumb'))) expect(`${k} not inverted`, l[k] < 0.3, l[k].toFixed(2))
    if (repainted) {
      for (const k of ['icon', 'icon-background']) expect(`${k} readable`, l[k] > 0.6, l[k].toFixed(2))
      expect('icon-boxed box dark', l['icon-boxed'] < 0.3, l['icon-boxed'].toFixed(2))
    }
    const light = main.darkPagesStillLight?.().includes(tab.tabId) ?? false
    expect('moon says light', light === moonLight, light)
  }

  if (part === 'list') {
  const list = await open('?list')
  photo = Buffer.from((await js(list, 'window.photoUrl')).split(',')[1], 'base64')
  await sleep(2000)
  await check(list, 'file list', true)
  config({ sites: { '127.0.0.1': 'light' } })
  await sleep(500)
  config({})
  await sleep(2000)
  await check(list, 'file list, D twice in half a second', true)
  list.win.destroy()

  const cdnList = await open(`?list&cdn=${encodeURIComponent(cdnUrl)}`)
  await sleep(2000)
  await check(cdnList, 'file list, thumbnail from another origin', true)
  cdnList.win.destroy()
  }

  if (part === 'view') {
  const host = '127.0.0.1'
  const view = await open('')
  await sleep(2000)
  await check(view, 'image view', true)
  const { lightest, frames } = view.flash()
  expect('no light frame', frames > 0 && lightest < 0.3, `${lightest.toFixed(2)} of ${frames}`)
  config({ sites: { [host]: 'light' } })
  await sleep(1500)
  await check(view, 'D: off', false)
  config({})
  await sleep(2000)
  await check(view, 'D: on again', true)
  config({ sites: { [host]: 'light' } })
  await sleep(500)
  config({})
  await sleep(2000)
  await check(view, 'D twice in half a second', true)

  // Its own dark theme, picked while on screen, isn't darkened again.
  await js(view, `document.body.dataset.bsTheme = 'dark'`)
  await sleep(2000)
  await check(view, 'its own dark theme picked', true, { repainted: false })
  expect('its own scheme is back', (await js(view, 'getComputedStyle(document.body).colorScheme')) === 'dark', await js(view, 'getComputedStyle(document.body).colorScheme'))
  await js(view, `document.body.dataset.bsTheme = 'light'`)
  await sleep(2000)
  await check(view, 'back to its light theme', true)
  view.win.destroy()

  const only = await open('?scheme=only%20light')
  await sleep(2000)
  await check(only, 'only light', true)
  only.win.destroy()
  }

  if (part === 'native') {
  // Sites' own themes only: nothing repainted, the page stays light, and the moon says so.
  config({ style: 'native' })
  const native = await open('')
  await sleep(2000)
  await check(native, 'native style, light page', false, { moonLight: true })
  await js(native, `document.body.dataset.bsTheme = 'dark'`)
  await sleep(2000)
  await check(native, 'native style, its dark theme picked', true, { repainted: false })
  native.win.destroy()
  }

  site.server.close()
  cdn.server.close()
  app.exit(failed ? 1 : 0)
}).catch((err) => { console.error(err); app.exit(1) })
