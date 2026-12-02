// Page side of SpeechRecognition (main side: src/main/speech-bridge.ts): the page's SpeechRecognition and
// webkitSpeechRecognition are replaced with one that the Starshoy app recognizes for. Electron has no engine of its own.

import { contextBridge, ipcRenderer } from 'electron'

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

/* eslint-disable @typescript-eslint/no-explicit-any */
// SERIALIZED into the page's main world — must stay self-contained, and no class fields: a bundler helper for
// them would live outside this function.
function mainWorldSpeech(
  start: (req: Record<string, unknown>) => Promise<any>,
  stop: (session: string) => void,
  abort: (session: string) => void,
  available: (langs: string[]) => Promise<any>,
  listen: (fn: (evt: any) => void) => void,
): void {
  const w = window as any
  const live = new Map<string, any>()
  listen((evt) => { live.get(evt?.session)?.__onStarshoy(evt) })

  const join = (...parts: unknown[]): string =>
    parts.map((p) => (typeof p === 'string' ? p.trim() : '')).filter(Boolean).join(' ')

  const list = (items: any[]): any => {
    const out: any = items.slice()
    out.item = (i: number) => out[i] ?? null
    return out
  }
  // As in Chrome, every result after the first starts with a space: pages concatenate the transcripts.
  const spaced = (text: string, index: number): string => (index > 0 ? ' ' + text : text)
  const result = (text: string, isFinal: boolean): any => {
    const r = list([{ transcript: text, confidence: isFinal ? 0.9 : 0 }])
    r.isFinal = isFinal
    return r
  }

  class SpeechRecognitionEvent extends Event {
    declare resultIndex: number
    declare results: any
    constructor(type: string, init: any = {}) {
      super(type, init)
      Object.defineProperty(this, 'resultIndex', { value: init.resultIndex ?? 0, enumerable: true })
      Object.defineProperty(this, 'results', { value: init.results ?? list([]), enumerable: true })
    }
  }
  class SpeechRecognitionErrorEvent extends Event {
    declare error: string
    declare message: string
    constructor(type: string, init: any = {}) {
      super(type, init)
      Object.defineProperty(this, 'error', { value: init.error ?? '', enumerable: true })
      Object.defineProperty(this, 'message', { value: init.message ?? '', enumerable: true })
    }
  }

  const HANDLERS = ['start', 'end', 'result', 'error', 'audiostart', 'audioend', 'soundstart', 'soundend', 'speechstart', 'speechend', 'nomatch']
  const state = new WeakMap<object, any>()

  class SpeechRecognition extends EventTarget {
    [key: string]: any
    constructor() {
      super()
      this.continuous = false
      this.interimResults = false
      this.lang = ''
      this.maxAlternatives = 1
      this.processLocally = false
      this.grammars = null
      for (const h of HANDLERS) this['on' + h] = null
    }

    static available(options?: { langs?: string[] }): Promise<string> {
      const langs = Array.isArray(options?.langs) ? options.langs.map(String) : []
      return available(langs).then((v) => (typeof v === 'string' ? v : 'unavailable'), () => 'unavailable')
    }

    static install(options?: { langs?: string[] }): Promise<boolean> {
      return SpeechRecognition.available(options).then((v) => v === 'available')
    }

    start(): void {
      if (state.get(this)) {
        throw new DOMException("Failed to execute 'start' on 'SpeechRecognition': recognition has already started.", 'InvalidStateError')
      }
      const id = 's-' + Math.random().toString(36).slice(2) + Date.now().toString(36)
      const st = {
        id, finals: [] as string[], committed: '', partial: '', shown: '',
        pending: false, timer: 0 as unknown as ReturnType<typeof setTimeout>,
        stopping: false, audio: false, speech: false, errored: false,
      }
      state.set(this, st)
      live.set(id, this)
      const lang = String(this.lang || document.documentElement.lang || navigator.language || '')
      start({ session: id, lang, interim: !!this.interimResults, title: document.title }).then(
        (r) => {
          if (state.get(this) !== st) return
          if (!r?.ok) { this.__fail(r?.error || 'network', r?.message || ''); return }
          this.__fire(new Event('start'))
        },
        (err) => { if (state.get(this) === st) this.__fail('network', String(err)) },
      )
    }

    stop(): void {
      const st = state.get(this)
      if (!st || st.stopping) return
      st.stopping = true
      stop(st.id)
    }

    abort(): void {
      const st = state.get(this)
      if (!st) return
      abort(st.id)
      this.__fire(new SpeechRecognitionErrorEvent('error', { error: 'aborted', message: '' }))
      this.__end()
    }

    __fire(e: Event): void {
      this.dispatchEvent(e)
      const h = this['on' + e.type]
      if (typeof h === 'function') {
        try { h.call(this, e) } catch (err) { setTimeout(() => { throw err }) }
      }
    }

    __fail(error: string, message: string): void {
      this.__fire(new SpeechRecognitionErrorEvent('error', { error, message }))
      this.__end()
    }

    __end(): void {
      const st = state.get(this)
      if (!st) return
      clearTimeout(st.timer)
      state.delete(this)
      live.delete(st.id)
      if (st.speech) { this.__fire(new Event('speechend')); this.__fire(new Event('soundend')) }
      if (st.audio) this.__fire(new Event('audioend'))
      this.__fire(new Event('end'))
    }

    // Each utterance (up to an end-of-turn pause) is one final result, made of committed words only: Starshoy commits
    // the words still partial at a pause just after it, so finalizing them at the pause put them in two results.
    // A non-continuous recognition ends after the first, as Chrome's does.
    __finalize(all: boolean): void {
      const st = state.get(this)
      if (!st) return
      clearTimeout(st.timer)
      st.pending = false
      if (!this.continuous && st.finals.length > 0) return
      const text = all ? join(st.committed, st.partial) : st.committed
      if (!text) return
      st.finals.push(text)
      st.committed = ''
      if (all) st.partial = ''
      st.shown = ''
      const finals = this.continuous ? st.finals : st.finals.slice(-1)
      this.__fire(new SpeechRecognitionEvent('result', {
        resultIndex: finals.length - 1,
        results: list(finals.map((t: string, i: number) => result(spaced(t, i), true))),
      }))
      if (!this.continuous) this.stop()
      else this.__interim()
    }

    __interim(): void {
      const st = state.get(this)
      if (!st || !this.interimResults || (!this.continuous && st.finals.length > 0)) return
      const text = join(st.committed, st.partial)
      if (!text || text === st.shown) return
      st.shown = text
      const finals = this.continuous ? st.finals : []
      const items = finals.map((t: string, i: number) => result(spaced(t, i), true))
      items.push(result(spaced(text, finals.length), false))
      this.__fire(new SpeechRecognitionEvent('result', { resultIndex: finals.length, results: list(items) }))
    }

    // After a pause, the utterance closes once the commits that follow it have stopped coming.
    __settle(): void {
      const st = state.get(this)
      if (!st) return
      clearTimeout(st.timer)
      st.timer = setTimeout(() => this.__finalize(false), 250)
    }

    __onStarshoy(evt: any): void {
      const st = state.get(this)
      if (!st) return
      switch (evt.event) {
        case 'audiostart':
          st.audio = true
          this.__fire(new Event('audiostart'))
          break
        case 'speechstart':
          if (st.speech) break
          st.speech = true
          this.__fire(new Event('soundstart'))
          this.__fire(new Event('speechstart'))
          break
        case 'speechend':
          if (!st.speech) break
          st.speech = false
          this.__fire(new Event('speechend'))
          this.__fire(new Event('soundend'))
          break
        case 'partial':
          st.partial = join(evt.open, evt.tail)
          this.__interim()
          break
        case 'commit':
          st.committed = join(st.committed, evt.text)
          st.partial = ''
          if (st.pending) this.__settle()
          this.__interim()
          break
        case 'eou':
          if (typeof evt.p !== 'number' || evt.p < 0.5 || (!st.committed && !st.partial)) break
          st.pending = true
          if (!st.partial) this.__settle()
          break
        case 'final':
          // The whole dictation after Starshoy's final pass and glossary: better than the commits, but only usable
          // while no utterance has been handed out yet.
          if (st.finals.length === 0 && typeof evt.text === 'string' && evt.text.trim()) {
            st.committed = evt.text
            st.partial = ''
          }
          this.__finalize(true)
          break
        case 'error':
          st.errored = true
          this.__fire(new SpeechRecognitionErrorEvent('error', { error: String(evt.error || 'network'), message: String(evt.message || '') }))
          break
        case 'end':
          this.__finalize(true)
          if (!st.errored && st.finals.length === 0) {
            this.__fire(new SpeechRecognitionErrorEvent('error', { error: 'no-speech', message: '' }))
          }
          this.__end()
          break
      }
    }
  }

  const define = (name: string, value: unknown): void => {
    Object.defineProperty(w, name, { value, writable: true, configurable: true, enumerable: false })
  }
  define('SpeechRecognition', SpeechRecognition)
  define('webkitSpeechRecognition', SpeechRecognition)
  define('SpeechRecognitionEvent', SpeechRecognitionEvent)
  define('webkitSpeechRecognitionEvent', SpeechRecognitionEvent)
  define('SpeechRecognitionErrorEvent', SpeechRecognitionErrorEvent)
  define('webkitSpeechRecognitionError', SpeechRecognitionErrorEvent)
}
