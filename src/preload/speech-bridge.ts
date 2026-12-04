// Page side of SpeechRecognition (main side: src/main/speech-bridge.ts): the page's SpeechRecognition and
// webkitSpeechRecognition are replaced with one that the Starshoy app recognizes for. Electron has no engine of its own.

import { contextBridge, ipcRenderer } from 'electron'
import { mainWorldSpeech } from './speech-main-world'

const bridgeGlobal = globalThis as typeof globalThis & { __vimperiumSpeechInstalled?: boolean }

export function installSpeechBridge(): void {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return
  if (location.protocol !== 'https:' && location.protocol !== 'http:') return
  // The preload can run twice in one frame (webPreferences + session).
  if (bridgeGlobal.__vimperiumSpeechInstalled) return
  bridgeGlobal.__vimperiumSpeechInstalled = true

  const cb = contextBridge as typeof contextBridge & {
    executeInMainWorld?: (spec: { func: (...a: never[]) => void; args?: unknown[] }) => void
  }
  if (typeof cb.executeInMainWorld !== 'function') return

  let handler: ((evt: unknown) => void) | null = null
  ipcRenderer.on('vimperium-speech-event', (_e, evt: unknown) => { handler?.(evt) })
  const start = (req: unknown): Promise<unknown> => ipcRenderer.invoke('speech:start', req)
  const stop = (session: string): void => { ipcRenderer.send('speech:stop', session) }
  const abort = (session: string): void => { ipcRenderer.send('speech:abort', session) }
  const available = (langs: unknown): Promise<unknown> => ipcRenderer.invoke('speech:available', langs)
  const listen = (fn: (evt: unknown) => void): void => { handler = fn }
  try {
    cb.executeInMainWorld({ func: mainWorldSpeech as (...a: never[]) => void, args: [start, stop, abort, available, listen] })
  } catch (err) {
    // eslint-disable-next-line no-console
    console.log('[vimperium-speech] main-world install failed:', err)
  }
}
