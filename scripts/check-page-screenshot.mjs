// Copy Full Page Screenshot (src/main/page-screenshot.ts) on hidden pages: the
// whole height, sticky and fixed things once and in their place, dark pages
// dark, zoom, a page past the limit, and the page left as it was.
//   npx electron-vite build && npx electron scripts/check-page-screenshot.mjs
// Shows no window and leaves the clipboard alone. SAVE=<dir> keeps the
// pictures. Exit code 1 on any miss.

import { app, BrowserWindow, ipcMain, nativeTheme } from 'electron'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { rolldown } from 'rolldown'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const data = mkdtempSync(join(tmpdir(), 'vimperium-page-shot-'))
app.setPath('userData', data)
app.dock?.hide()
app.on('window-all-closed', () => {})
ipcMain.handle('vimperium-vim-state', () => null)

let failed = false
const expect = (what, ok, got) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}: ${got}`)
  if (!ok) failed = true
}

const page = (rows, extra = '') => `<!doctype html><style>body{margin:0;background:#fff;font:20px sans-serif}
header{position:sticky;top:0;height:60px;background:#c00}.hero{height:100vh;background:#ccf}
.top{position:fixed;top:100px;left:0;width:50px;height:50px;background:#f0f}.chat{position:fixed;bottom:10px;right:10px;width:80px;height:50px;background:#0a0}
.r{height:100px}.end{height:40px;background:#00c}</style><header></header><div class=top></div><div class=chat></div><div class=hero></div>${extra}
${'<div class=r></div>'.repeat(rows)}<div class=end></div>`
const RED = [204, 0, 0], BLUE = [0, 0, 204], GREEN = [0, 170, 0], PINK = [255, 0, 255], WHITE = [255, 255, 255]

app.whenReady().then(async () => {
  nativeTheme.themeSource = 'light'
  const entry = join(data, 'entry.ts')
  writeFileSync(entry, `export * from ${JSON.stringify(join(root, 'src/main/dark-pages.ts'))}\nexport * from ${JSON.stringify(join(root, 'src/main/page-screenshot.ts'))}\nexport * from ${JSON.stringify(join(root, 'src/main/tab-debugger.ts'))}`)
  const bundle = await rolldown({ input: entry, platform: 'node', external: ['electron'], logLevel: 'silent', resolve: { modules: [join(root, 'node_modules')] } })
  await bundle.write({ file: join(data, 'main.mjs'), format: 'esm', codeSplitting: false })
  const main = await import(pathToFileURL(join(data, 'main.mjs')).href)
  main.registerDarkPagesIpc()

  const shoot = async (name, html, { scroll = 0, zoom = 1, mode = 'off' } = {}) => {
    console.log(name)
    main.applySyncedDarkPages({ mode, style: 'smart', sites: {} })
    const file = join(data, `${name.replace(/\W+/g, '-')}.html`)
    writeFileSync(file, html)
    const win = new BrowserWindow({ show: false, width: 900, height: 700, webPreferences: { preload: join(root, 'out/preload/webview-stealth.js'), contextIsolation: true, sandbox: true } })
    const wc = win.webContents
    main.trackDarkPages(wc, { setBackground: () => {}, opaque: true, tabId: name })
    await win.loadFile(file)
    wc.setZoomFactor(zoom)
    await new Promise((r) => setTimeout(r, 600))
    const state = `JSON.stringify([scrollY, document.documentElement.outerHTML.replace(/ loading="\\w+"/g, '')])`
    await wc.executeJavaScript(`scrollTo(0, ${scroll}); 1`)
    await new Promise((r) => setTimeout(r, 200))
    await wc.executeJavaScript(`window.scrolls = 0; addEventListener('scroll', () => scrolls++); 1`)
    const before = await wc.executeJavaScript(state)
    const held = main.holdsDebugger(wc, 'dark-pages')
    const t = Date.now()
    const shot = await main.capturePageWhole(wc, main.isPageRepainted(wc) ? 0x12 : 0xff)
    const ms = Date.now() - t
    if (!shot) { expect('taken', false, 'null'); return null }
    expect('page left as it was', before === await wc.executeJavaScript(state) && await wc.executeJavaScript('scrolls') === 0, `scrollY ${JSON.parse(before)[0]}`)
    expect('debugger as it was', main.holdsDebugger(wc, 'dark-pages') === held && wc.debugger.isAttached() === held, held)
    const { width, height } = shot.image.getSize()
    const per = width / Math.round((await wc.executeJavaScript('innerWidth')))
    const bitmap = shot.image.toBitmap()
    const at = (x, y) => { const i = (Math.round(y * per) * width + Math.round(x * per)) * 4; return [bitmap[i + 2], bitmap[i + 1], bitmap[i]] }
    const is = (what, x, y, want) => { const got = at(x, y); expect(what, want.every((v, i) => Math.abs(v - got[i]) < 12), got) }
    console.log(`  ${width}x${height}, ${ms} ms`)
    if (process.env.SAVE) { mkdirSync(process.env.SAVE, { recursive: true }); writeFileSync(join(process.env.SAVE, `${name.replace(/\W+/g, '-')}.png`), shot.image.toPNG()) }
    const vh = await wc.executeJavaScript('innerHeight')
    const full = await wc.executeJavaScript('document.documentElement.scrollHeight')
    const right = await wc.executeJavaScript('innerWidth')
    win.destroy()
    return { ...shot, at, is, height, per, vh, full, right }
  }
  /** Header and pink at the top, chat and blue at the bottom, none halfway. */
  const whole = (s, scroll) => {
    if (!s) return
    expect('the whole height', Math.abs(s.height / s.per - s.full) < 3 && s.shown >= s.full - 1, `${Math.round(s.height / s.per)} of ${s.full}`)
    s.is('header on top', 200, 20, RED)
    s.is('fixed on top', 20, 120, PINK)
    s.is('bottom', 200, s.full - 20, BLUE)
    s.is('chat at the bottom', s.right - 50, s.full - 35, GREEN)
    s.is('no header where the page is scrolled', 200, scroll + 20, WHITE)
    s.is('no chat there', s.right - 50, scroll + s.vh - 35, WHITE)
  }

  whole(await shoot('scrolled', page(40), { scroll: 1500 }), 1500)
  whole(await shoot('long', page(300), { scroll: 9000 }), 9000)
  whole(await shoot('zoomed', page(40), { scroll: 1500, zoom: 1.5 }), 1500)

  const dark = await shoot('dark', page(40), { scroll: 1500, mode: 'on' })
  if (dark) for (const y of [1520, 3000, 4000]) expect(`dark at ${y}`, Math.max(...dark.at(300, y)) < 40, dark.at(300, y))
  const bare = await shoot('no colours of its own', `<!doctype html><body>${'<p>text'.repeat(100)}`)
  bare?.is('paper white', 600, 1500, WHITE)

  const lazy = await shoot('lazy picture', page(80, '').replace('<div class=end>', `<img loading=lazy style="display:block;width:300px;height:100px" src="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><rect width="300" height="100" fill="#0a0"/></svg>')}"><div class=end>`))
  lazy?.is('picture there', 150, lazy.full - 90, GREEN)

  const huge = await shoot('past the limit', page(1800))
  if (huge) {
    expect('cut, and says so', huge.shown < huge.total && huge.total === huge.full, `${huge.shown} of ${huge.total}`)
    huge.is('header on top', 200, 20, RED)
  }
  const inner = await shoot('scrolls inside', `<!doctype html><body style="margin:0"><div style="height:100vh;overflow:auto">${'<p>text'.repeat(200)}</div>`)
  if (inner) expect('says it scrolls inside', inner.inner, inner.inner)
  app.exit(failed ? 1 : 0)
}).catch((err) => { console.error(err); app.exit(1) })
