// Check that a tab's DevTools device mode (Ctrl+Shift+M) really emulates a phone:
//   npx electron scripts/check-devtools-device-mode.mjs [--old]
// A page in a WebContentsView under a titleBarOverlay window as tab-views.ts has
// it, with a debugger holding prefers-color-scheme: dark as Dark pages does, and
// DevTools' saved dock side 'undocked' as 1.1.395–1.1.425 left it. Opens DevTools
// with openPageDevTools twice: docked on PAGE_DEVTOOLS_MODE both times, with no
// separate window on the way, at a usable size. Turns device mode on through DevTools'
// own action and checks the page: narrow, media query, touch, mobile UA, mouse press as
// touch. Picks a phone, closes and reopens DevTools: the phone must fill its area again
// ("Fit to window"), not stay a thumbnail. Then off and closed: desktop again, still
// dark. --old opens DevTools without the fit fix (must show the thumbnail). Exit 1 on any miss.

import { app, BrowserWindow, WebContentsView } from 'electron'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PAGE_DEVTOOLS_MODE, openPageDevTools as openFixed } from '../src/main/page-devtools.ts'

const OLD = process.argv.includes('--old')
const openPageDevTools = OLD ? (wc) => wc.openDevTools({ mode: PAGE_DEVTOOLS_MODE }) : (wc) => openFixed(wc, (err) => console.error('fit not kept:', err))

// The window may open behind others: occluded, its page never takes the new size.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
app.setPath('userData', mkdtempSync(join(tmpdir(), 'vimperium-devtools-check-')))

const PAGE = 'data:text/html,' + encodeURIComponent(`<!doctype html>
<meta name=viewport content="width=device-width">
<style>html,body{margin:0;height:100%}</style>
<body><script>
window.touches = 0
addEventListener('touchstart', () => touches++)
</script>`)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const misses = []
const expect = (what, ok, got) => {
  console.log(`${ok ? 'ok  ' : 'MISS'} ${what}: ${got}`)
  if (!ok) misses.push(what)
}

async function until(probe, ms = 5000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await probe()) return true
    await sleep(200)
  }
  return false
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1280, height: 800, x: 40, y: 40,
    titleBarStyle: 'hidden', titleBarOverlay: { height: 47 },
  })
  const view = new WebContentsView()
  win.contentView.addChildView(view)
  view.setBounds({ x: 0, y: 47, width: 1264, height: 714 })
  const wc = view.webContents
  await wc.loadURL(PAGE)
  wc.debugger.attach('1.3')
  await wc.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })

  const page = () => wc.executeJavaScript(`({
    width: innerWidth,
    height: innerHeight,
    narrow: matchMedia('(max-width: 600px)').matches,
    touch: navigator.maxTouchPoints,
    mobile: /Mobile|Android|iPhone/.test(navigator.userAgent),
    dark: matchMedia('(prefers-color-scheme: dark)').matches,
    touches,
  })`)
  const desktop = await page()

  wc.openDevTools({ mode: 'undocked' })
  await new Promise((r) => wc.once('devtools-opened', r))
  await sleep(2000)
  await wc.devToolsWebContents.executeJavaScript(`(async () => {
    const UI = await import('devtools://devtools/bundled/ui/legacy/legacy.js')
    UI.DockController.DockController.instance().setDockSide('undocked')
  })()`)
  wc.closeDevTools()
  await sleep(500)

  // A separate DevTools window has its own size; docked, DevTools reports the main window's.
  const open = async () => {
    const sizes = new Set()
    openPageDevTools(wc)
    const end = Date.now() + 2500
    while (Date.now() < end) {
      const dt = wc.devToolsWebContents
      const size = dt && await dt.executeJavaScript('outerWidth + "x" + outerHeight').catch(() => null)
      if (size && size !== '0x0') sizes.add(size)
      await sleep(10)
    }
    const side = await wc.devToolsWebContents.executeJavaScript(`(async () => {
      const UI = await import('devtools://devtools/bundled/ui/legacy/legacy.js')
      return UI.DockController.DockController.instance().dockSide()
    })()`)
    const area = await wc.executeJavaScript('innerWidth + "x" + innerHeight')
    return { side, sizes: [...sizes], area }
  }
  for (const run of ['first', 'again']) {
    if (run === 'again') { wc.closeDevTools(); await sleep(500) }
    const { side, sizes, area } = await open()
    expect(`DevTools docked ${PAGE_DEVTOOLS_MODE}, ${run}`, side === PAGE_DEVTOOLS_MODE, side)
    expect(`no separate DevTools window, ${run}`, sizes.length === 1, sizes.join(' -> '))
    // Bottom: the page keeps its width and a fair share of the height.
    const [w, h] = area.split('x').map(Number)
    expect(`page beside DevTools keeps a usable size, ${run}`, w === desktop.width && h >= 200 && h <= desktop.height - 150, `${desktop.width}x${desktop.height} -> ${area}`)
  }
  const dt = wc.devToolsWebContents
  const deviceMode = (on) => wc.devToolsWebContents.executeJavaScript(`(async () => {
    const UI = await import('devtools://devtools/bundled/ui/legacy/legacy.js')
    const reg = UI.ActionRegistry.ActionRegistry.instance()
    if (!reg.hasAction('emulation.toggle-device-mode')) return 'no device mode action'
    const a = reg.getAction('emulation.toggle-device-mode')
    if (a.toggled() !== ${on}) await a.execute()
    return 'sent'
  })()`)
  // The action exists before DevTools has the page's targets; toggled that early it does nothing.
  await sleep(2000)
  console.log('device mode on:', await deviceMode(true))

  const narrowed = await until(async () => (await page()).width < 600, 10000)
  let phone = await page()
  expect('page narrowed to a phone', narrowed, `${desktop.width} -> ${phone.width}`)
  expect('max-width media query', phone.narrow, phone.narrow)
  expect('touch points', phone.touch > 0, phone.touch)
  expect('mobile User-Agent', phone.mobile, phone.mobile)

  // A mouse drag over the page arrives as touch while device mode is on.
  const at = { x: Math.round(phone.width / 2), y: 200 }
  wc.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1 })
  wc.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y + 40, button: 'left', modifiers: ['leftButtonDown'] })
  wc.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y + 40, button: 'left', clickCount: 1 })
  const touched = await until(async () => (await page()).touches > 0, 3000)
  phone = await page()
  expect('mouse press as touchstart', touched, phone.touches)
  expect('still dark in device mode', phone.dark, phone.dark)

  // A phone with "Fit to window", then DevTools closed and opened again: the fit must
  // follow the page area, not the few pixels it has while the dock lays out.
  const emulation = `const E = await import('devtools://devtools/bundled/models/emulation/emulation.js')
    const m = E.DeviceModeModel.DeviceModeModel.instance()`
  const picked = await dt.executeJavaScript(`(async () => { ${emulation}
    const d = E.EmulatedDevices.EmulatedDevicesList.instance().standard().find((d) => /iPhone/.test(d.title))
    m.emulate(E.DeviceModeModel.Type.Device, d, d.modes[0])
    return d.title
  })()`)
  await sleep(1000)
  const fitState = () => wc.devToolsWebContents.executeJavaScript(`(async () => { ${emulation}
    return { scale: m.scale(), fit: m.fitScale(), type: m.type() }
  })()`)
  const reopenFits = async (what) => {
    const before = await fitState()
    expect(`${what} fits on picking`, before.fit > 0.3 && Math.abs(before.scale - before.fit) < 0.01, JSON.stringify(before))
    for (const run of ['reopened', 'reopened again']) {
      wc.closeDevTools(); await sleep(500)
      openPageDevTools(wc)
      await new Promise((r) => wc.once('devtools-opened', r))
      await until(async () => { const s = await fitState(); return s.type === before.type && Math.abs(s.scale - s.fit) < 0.01 && s.fit > 0.3 }, 4000)
      const st = await fitState()
      expect(`${what} fits its area, ${run}`, st.type === before.type && st.fit > 0.3 && Math.abs(st.scale - st.fit) < 0.01, JSON.stringify(st))
      const shot = (await wc.capturePage()).getSize()
      expect(`${what} drawn at a readable size, ${run}`, shot.width >= 150 && shot.height >= 200, `${shot.width}x${shot.height}`)
      phone = await page()
      expect(`${what} still emulated, ${run}`, phone.width < 600 && phone.touch > 0 && phone.mobile, JSON.stringify(phone))
    }
  }
  await reopenFits(picked)
  // Responsive at 400 wide, height following the area, "Fit to window".
  await wc.devToolsWebContents.executeJavaScript(`(async () => { ${emulation}
    m.emulate(E.DeviceModeModel.Type.Responsive, null, null)
    m.setSizeAndScaleToFit(400, 0)
  })()`)
  await sleep(1000)
  await reopenFits('Responsive')

  console.log('device mode off:', await deviceMode(false))
  wc.closeDevTools()
  await until(async () => (await page()).width === desktop.width)
  await sleep(300)
  const back = await page()
  expect('desktop width back', back.width === desktop.width, back.width)
  expect('no touch after', back.touch === desktop.touch, back.touch)
  expect('desktop User-Agent back', !back.mobile, back.mobile)
  expect('still dark after DevTools', back.dark, back.dark)

  console.log(misses.length ? `\n${misses.length} miss(es)` : '\nall ok')
  app.exit(misses.length ? 1 : 0)
}).catch((err) => {
  console.error(err)
  app.exit(1)
})
