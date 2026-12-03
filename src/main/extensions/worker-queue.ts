// Events main hands to one extension's service worker in one profile: storage.onChanged from its
// pages, runtime.sendMessage and runtime.connect traffic from userscripts. index.ts owns one queue
// per channel; sw-bridge pushes over IPC, the shim's HTTP polls take the rest.
//
// Keyed by partition AND extension id. Extensions load into every profile, so an id-only key
// handed one profile's events to the other profile's worker (Bitwarden's login spun forever).
// `flush` runs on the worker's 'hello': without it, an event queued while the worker was stopped
// waited for an HTTP poll that an IPC worker never makes.

/** Partition of a caller that can't name its profile: the SW shim on disk is shared by all
 *  profiles. Its polls take from any profile of the extension. */
export const ANY_PARTITION = '*'

/** Pushes to a ready worker of `extId` in `partition`; false when none took it. */
export type WorkerPush<T> = (partition: string, extId: string, item: T) => boolean

export interface WorkerQueue<T> {
  enqueue(partition: string, extId: string, item: T): void
  /** Next item for a polling worker, or undefined once `timeoutMs` passes. */
  waitFor(partition: string, extId: string, timeoutMs: number): Promise<T | undefined>
  /** Pushes what is queued for a worker that just became ready; returns how many went. */
  flush(partition: string, extId: string): number
}

interface Queued<T> {
  item: T
  at: number
}

export interface WorkerQueueOptions {
  /** Items older than this are dropped: their sender has given up. */
  maxAgeMs?: number
  /** Per partition + extension; the oldest go first. */
  maxItems?: number
  now?: () => number
}

export function createWorkerQueue<T>(push: WorkerPush<T>, opts: WorkerQueueOptions = {}): WorkerQueue<T> {
  const maxAgeMs = opts.maxAgeMs ?? 60_000
  const maxItems = opts.maxItems ?? 500
  const now = opts.now ?? Date.now
  // extId -> partition -> items / waiters
  const queued = new Map<string, Map<string, Queued<T>[]>>()
  const waiting = new Map<string, Map<string, Array<(item: T | undefined) => void>>>()

  const sub = <V>(m: Map<string, Map<string, V>>, extId: string): Map<string, V> => {
    let s = m.get(extId)
    if (!s) m.set(extId, (s = new Map()))
    return s
  }

  function prune(extId: string, partition: string): Queued<T>[] | undefined {
    const parts = queued.get(extId)
    const list = parts?.get(partition)
    if (!parts || !list) return undefined
    const cutoff = now() - maxAgeMs
    while (list.length && list[0].at < cutoff) list.shift()
    if (list.length === 0) {
      parts.delete(partition)
      if (parts.size === 0) queued.delete(extId)
      return undefined
    }
    return list
  }

  /** Takes the oldest item for this poller: its own partition, or any for ANY_PARTITION. */
  function take(partition: string, extId: string): T | undefined {
    const parts = queued.get(extId)
    if (!parts) return undefined
    const candidates = partition === ANY_PARTITION ? [...parts.keys()] : [partition]
    for (const p of candidates) {
      const list = prune(extId, p)
      if (!list) continue
      const { item } = list.shift()!
      prune(extId, p)
      return item
    }
    return undefined
  }

  function popWaiter(partition: string, extId: string): ((item: T | undefined) => void) | undefined {
    const parts = waiting.get(extId)
    if (!parts) return undefined
    for (const p of [partition, ANY_PARTITION]) {
      const list = parts.get(p)
      const wake = list?.shift()
      if (list && list.length === 0) parts.delete(p)
      if (parts.size === 0) waiting.delete(extId)
      if (wake) return wake
    }
    return undefined
  }

  return {
    enqueue(partition, extId, item) {
      if (push(partition, extId, item)) return
      const wake = popWaiter(partition, extId)
      if (wake) {
        wake(item)
        return
      }
      const list = sub(queued, extId).get(partition) ?? []
      list.push({ item, at: now() })
      if (list.length > maxItems) list.splice(0, list.length - maxItems)
      sub(queued, extId).set(partition, list)
    },

    waitFor(partition, extId, timeoutMs) {
      const ready = take(partition, extId)
      if (ready !== undefined) return Promise.resolve(ready)
      return new Promise((resolve) => {
        let settled = false
        const wake = (item: T | undefined): void => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          const list = waiting.get(extId)?.get(partition)
          const idx = list?.indexOf(wake) ?? -1
          if (list && idx !== -1) list.splice(idx, 1)
          if (list && list.length === 0) waiting.get(extId)?.delete(partition)
          if (waiting.get(extId)?.size === 0) waiting.delete(extId)
          resolve(item)
        }
        const timer = setTimeout(() => wake(undefined), timeoutMs)
        const parts = sub(waiting, extId)
        parts.set(partition, [...(parts.get(partition) ?? []), wake])
      })
    },

    flush(partition, extId) {
      let sent = 0
      for (;;) {
        const list = prune(extId, partition)
        if (!list) return sent
        if (!push(partition, extId, list[0].item)) return sent
        list.shift()
        sent++
      }
    },
  }
}
