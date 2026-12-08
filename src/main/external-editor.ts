// A text edited in an outside editor (Settings → Vim mode's keymap): it goes
// to a file under temp, the editor opens it, and each save there comes back
// to the window that asked (external-editor:changed). Renderer half:
// lib/external-editor.ts. The editor is picked once and kept in its own store,
// not in settings: a program's path is this machine's, and settings sync.

import { app, dialog, ipcMain, shell, type WebContents } from 'electron'
import Store from 'electron-store'
import { spawn } from 'child_process'
import fs from 'fs'
import path from 'path'
import { log } from './log'
import type { ExternalEditor } from '../shared/external-editor'

const store = new Store<{ editor: ExternalEditor | null }>({
  name: 'vimperium-external-editor',
  defaults: { editor: null },
})

function savedEditor(): ExternalEditor | null {
  const raw = store.get('editor') as unknown
  if (!raw || typeof raw !== 'object') return null
  const e = raw as { kind?: unknown; path?: unknown }
  if (e.kind === 'system') return { kind: 'system' }
  if (e.kind === 'program' && typeof e.path === 'string' && e.path) return { kind: 'program', path: e.path }
  return null
}

interface Watch {
  file: string
  /** What the window has: a save that leaves the file so sends nothing. */
  last: string
  sender: WebContents
}

/** By `${sender id}:${key}`. */
const watches = new Map<string, Watch>()

function stopWatch(id: string): void {
  const w = watches.get(id)
  if (!w) return
  fs.unwatchFile(w.file)
  watches.delete(id)
}

/** fs.watchFile, not fs.watch: editors that save by writing a new file and
 *  renaming it over the old one (Vim, VS Code) end an fs.watch on the old
 *  inode, and the polling one follows the path. */
function startWatch(id: string, key: string, file: string, text: string, sender: WebContents): void {
  stopWatch(id)
  const w: Watch = { file, last: text, sender }
  watches.set(id, w)
  fs.watchFile(file, { interval: 400 }, (cur, prev) => {
    if (cur.mtimeMs === prev.mtimeMs && cur.size === prev.size) return
    fs.readFile(file, 'utf8', (err, data) => {
      if (err || watches.get(id) !== w || w.sender.isDestroyed()) return
      // Windows editors may save CRLF; the field is LF.
      const next = data.replace(/\r\n/g, '\n')
      if (next === w.last) return
      w.last = next
      w.sender.send('external-editor:changed', key, next)
    })
  })
  sender.once('destroyed', () => stopWatch(id))
}

function launch(editor: ExternalEditor, file: string): Promise<string | null> {
  if (editor.kind === 'system') return shell.openPath(file).then((err) => err || null)
  return new Promise((resolve) => {
    // A macOS .app is a folder: `open -a` starts it with the file.
    const [cmd, args] = process.platform === 'darwin' && editor.path.endsWith('.app')
      ? ['open', ['-a', editor.path, file]]
      : [editor.path, [file]]
    try {
      const child = spawn(cmd, args, { detached: true, stdio: 'ignore' })
      child.once('error', (err) => resolve(err.message))
      // A program that started has no 'error' to send; a missing one sends it at once.
      child.once('spawn', () => { child.unref(); resolve(null) })
    } catch (err) {
      resolve(err instanceof Error ? err.message : String(err))
    }
  })
}

async function pickProgram(): Promise<ExternalEditor | null> {
  const mac = process.platform === 'darwin'
  const result = await dialog.showOpenDialog({
    title: 'Choose an editor',
    defaultPath: mac ? '/Applications' : undefined,
    properties: ['openFile'],
    filters: process.platform === 'win32'
      ? [{ name: 'Programs', extensions: ['exe', 'cmd', 'bat'] }, { name: 'All files', extensions: ['*'] }]
      : mac ? [{ name: 'Applications', extensions: ['app'] }] : [],
  })
  if (result.canceled || !result.filePaths[0]) return null
  return { kind: 'program', path: result.filePaths[0] }
}

export function registerExternalEditorIpc(): void {
  ipcMain.handle('external-editor:get', () => savedEditor())

  /** 'system', or 'pick' to choose a program; null when the pick was cancelled. */
  ipcMain.handle('external-editor:set', async (_e, choice: 'system' | 'pick') => {
    const editor: ExternalEditor | null = choice === 'system' ? { kind: 'system' } : await pickProgram()
    if (editor) store.set('editor', editor)
    return editor ? savedEditor() : null
  })

  ipcMain.handle('external-editor:open', async (e, key: string, text: string): Promise<{ error?: string; needsEditor?: boolean }> => {
    const editor = savedEditor()
    if (!editor) return { needsEditor: true }
    if (!/^[a-z0-9-]+$/.test(key)) return { error: 'bad key' }
    // .txt for the system's default, which always has an app for it; .vim
    // for a picked program, which then colours the `"` comments.
    const file = path.join(app.getPath('temp'), 'vimperium', `${key}.${editor.kind === 'system' ? 'txt' : 'vim'}`)
    try {
      await fs.promises.mkdir(path.dirname(file), { recursive: true })
      await fs.promises.writeFile(file, text, 'utf8')
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) }
    }
    startWatch(`${e.sender.id}:${key}`, key, file, text, e.sender)
    const error = await launch(editor, file)
    if (error) log.warn('external-editor: could not open', error)
    return error ? { error } : {}
  })

  ipcMain.on('external-editor:close', (e, key: string) => stopWatch(`${e.sender.id}:${key}`))
}
