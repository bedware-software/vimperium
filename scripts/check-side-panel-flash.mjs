// Check that an extension's side panel opens without a flash:
//   npx electron scripts/check-side-panel-flash.mjs [--old]
// A window with the column's dark background, and the panel's view placed as
// side-panel.ts does (whenSidePanelReady) over it, loading an extension page
// that paints nothing for 1.2 s, then its own dark background. The window is
// captured over and over while it opens: every frame must be the column's
// colour or the page's, never light. --old shows the view at once, as before
// whenSidePanelReady: a white frame, so the check must fail. Exit code 1 on any miss.

import { app, BrowserWindow, WebContentsView, desktopCapturer, session } from 'electron'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { whenSidePanelReady } from '../src/main/extensions/side-panel-view.ts'

app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
app.setPath('userData', mkdtempSync(join(tmpdir(), 'vimperium-side-panel-check-')))

const EXT = join(dirname(fileURLToPath(import.meta.url)), 'side-panel-flash')
const COLUMN = [0x0e, 0x0d, 0x0c]
const PAGE = [0x26, 0x26, 0x24]
const old = process.argv.includes('--old')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const near = (px, c) => px.every((v, i) => Math.abs(v - c[i]) <= 6)

app.whenReady().then(async () => {
  const ses = session.fromPartition('persist:side-panel-check')
  const ext = await (ses.extensions ?? ses).loadExtension(EXT)
  const win = new BrowserWindow({
    width: 900, height: 600, x: 60, y: 60, alwaysOnTop: true, backgroundColor: '#000000',
  })
  await win.loadURL(`data:text/html,<style>html{background:rgb(${COLUMN})}</style>`)
  await sleep(500)
  const rect = { x: 500, y: 40, width: 380, height: 500 }

  const sourceId = win.getMediaSourceId()
  const [cw, ch] = win.getContentSize()
  const grab = async () => {
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: cw, height: ch } })
    const src = sources.find((s) => s.id === sourceId)
    if (!src || src.thumbnail.isEmpty()) return null
    const img = src.thumbnail
    const { width, height } = img.getSize()
    const bmp = img.toBitmap()
    // The middle of the panel, scaled to the thumbnail (it keeps the window's frame).
    const x = Math.round(((rect.x + rect.width / 2) / cw) * width)
    const y = Math.round(((rect.y + rect.height / 2) / ch) * height)
    const i = (y * width + x) * 4
    return [bmp[i + 2], bmp[i + 1], bmp[i]]
  }

  const view = new WebContentsView({ webPreferences: { session: ses, sandbox: true } })
  win.contentView.addChildView(view)
  view.setBounds({ x: 0, y: 0, width: 0, height: 0 })
  if (old) {
    view.setBackgroundColor('#00000000')
    view.setBounds(rect)
  } else {
    whenSidePanelReady(view, () => view.setBounds(rect))
  }
  view.webContents.loadURL(`chrome-extension://${ext.id}/panel.html`)

  const seen = []
  const end = Date.now() + 2500
  while (Date.now() < end) {
    const px = await grab()
    if (px) seen.push(px)
  }
  const hex = (px) => '#' + px.map((v) => v.toString(16).padStart(2, '0')).join('')
  const strays = seen.filter((px) => !near(px, COLUMN) && !near(px, PAGE))
  console.log(`frames: ${seen.length}, colours: ${[...new Set(seen.map(hex))].join(' ')}`)
  const misses = []
  if (seen.length < 5) misses.push('too few frames captured')
  if (strays.length) misses.push(`${strays.length} frames neither the column's colour nor the page's: ${[...new Set(strays.map(hex))].join(' ')}`)
  if (!seen.length || !near(seen[seen.length - 1], PAGE)) misses.push('the page never showed')
  for (const m of misses) console.log('MISS', m)
  console.log(misses.length ? 'FAIL' : 'ok')
  app.exit(misses.length ? 1 : 0)
})
