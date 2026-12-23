// The names Save Page As offers (src/shared/save-name.ts). Run with `npm test`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { suggestSaveName } from '../src/shared/save-name.ts'

const cases: [string, string, string, string][] = [
  // url path, type, title, expected
  ['/raw/notes', 'text/plain', '', 'notes.txt'],
  ['/name.txt', 'text/plain', '', 'name.txt'],
  ['/server.log', 'text/plain; charset=utf-8', '', 'server.log'],
  ['/README.md', 'text/plain', '', 'README.md'],
  ['/export.php', 'text/plain', '', 'export.txt'],
  ['/notes-1.2', 'text/plain', '', 'notes-1.2.txt'],
  ['/', 'text/plain', '', 'page.txt'],
  ['/%D0%B7%D0%B0%D0%BC%D0%B5%D1%82%D0%BA%D0%B0', 'text/plain', '', 'заметка.txt'],
  ['/100%', 'text/plain', '', '100%.txt'],
  ['/wiki/Electron', 'text/html', 'Electron: a / b', 'Electron a b.html'],
  ['/index.html', 'text/html', 'Home', 'index.html'],
  ['/view.php', 'text/html', 'View', 'View.html'],
  ['/a.txt', 'text/html', '', 'a.html'],
  ['/api/items', 'application/json', '', 'items.json'],
  ['/feed', 'application/atom+xml', '', 'feed.xml'],
  ['/photo', 'image/png', '', 'photo.png'],
  ['/photo.jpg', 'image/webp', '', 'photo.webp'],
  ['/icon', 'image/svg+xml', '', 'icon.svg'],
  ['/doc.pdf', 'application/pdf', '', 'doc.pdf'],
  ['/thing.xyz', 'application/x-thing', '', 'thing.xyz'],
]
for (const [path, contentType, title, name] of cases) {
  test(`${path} as ${contentType} → ${name}`, () => {
    assert.equal(suggestSaveName({ url: `https://example.com${path}`, title, contentType }).name, name)
  })
}
