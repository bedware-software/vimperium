// The file name Save Page As offers (src/main/tab-views.ts): the address's
// last segment, with an extension that fits what the server sent.

/** What each type is saved as; the first extension is the one given. */
const TYPE_EXTENSIONS: Record<string, string[]> = {
  'text/plain': ['txt'],
  'text/html': ['html', 'htm', 'xhtml', 'shtml'],
  'application/xhtml+xml': ['html', 'htm', 'xhtml'],
  'text/markdown': ['md', 'markdown'],
  'text/css': ['css'],
  'text/csv': ['csv'],
  'text/javascript': ['js', 'mjs', 'cjs'],
  'application/javascript': ['js', 'mjs', 'cjs'],
  'application/json': ['json'],
  'text/xml': ['xml'],
  'application/xml': ['xml'],
  'application/pdf': ['pdf'],
  'image/png': ['png', 'apng'],
  'image/jpeg': ['jpg', 'jpeg', 'jfif'],
  'image/gif': ['gif'],
  'image/webp': ['webp'],
  'image/avif': ['avif'],
  'image/bmp': ['bmp'],
  'image/x-icon': ['ico'],
  'image/vnd.microsoft.icon': ['ico'],
  'image/svg+xml': ['svg'],
  'video/mp4': ['mp4', 'm4v'],
  'video/webm': ['webm'],
  'audio/mpeg': ['mp3'],
  'audio/ogg': ['ogg', 'oga', 'opus'],
  'audio/wav': ['wav'],
}

/** Scripts on the server: the extension says nothing about what came back. */
const SERVER_SCRIPT = /^(php\d?|aspx?|ashx|jspx?|cgi|do|cfm)$/

function extensionOf(name: string): string {
  // Starts with a letter: "notes-1.2" has none.
  return /[^.]\.([a-z][a-z0-9]{0,9})$/i.exec(name)?.[1].toLowerCase() ?? ''
}

function lastSegment(url: string): string {
  let raw = ''
  try { raw = new URL(url).pathname.split('/').pop() ?? '' } catch { return '' }
  // A stray % that isn't an escape: the name as it's written.
  try { return decodeURIComponent(raw) } catch { return raw }
}

const clean = (s: string): string => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim()

export interface SaveName { name: string; ext: string; isHtml: boolean }

export function suggestSaveName(page: { url: string; title: string; contentType: string }): SaveName {
  const type = page.contentType.split(';')[0].trim().toLowerCase() || 'text/html'
  const isHtml = type === 'text/html' || type === 'application/xhtml+xml'
  const base = clean(lastSegment(page.url))
  const had = extensionOf(base)
  const fits = TYPE_EXTENSIONS[type] ?? (/[+/]json$/.test(type) ? ['json'] : /[+/]xml$/.test(type) ? ['xml'] : null)
  // Plain text goes by many names (a .log, a .py, a README.md), so its own
  // extension stays; a page, a picture or a PDF is only what it is.
  const anyText = !isHtml && (/^text\//.test(type) || /[+/](json|xml|javascript)$/.test(type)) && type !== 'image/svg+xml'
  if (had && (!fits || fits.includes(had) || (anyText && !SERVER_SCRIPT.test(had)))) return { name: base, ext: had, isHtml }
  const ext = fits?.[0] ?? ''
  const stem = had ? base.slice(0, -had.length - 1) : base
  // Routes ("/wiki/Electron", "/") are named after the page.
  const name = (isHtml ? clean(page.title) || stem : stem || clean(page.title)) || 'page'
  return { name: ext ? `${name}.${ext}` : name, ext, isHtml }
}
