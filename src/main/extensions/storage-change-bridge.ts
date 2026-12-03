// chrome.storage.onChanged events an extension page forwards to its service worker (Electron
// fires them in the writing context only). index.ts feeds it and serves the SW shim's /storage-poll.
//
// Keyed by partition AND extension id: with the same extension in two profiles, an id-only key
// handed one profile's changes to the other profile's worker. Bitwarden's worker then never saw
// the popup's login, its sync never answered and the popup spun until a restart.

export interface StorageChange {
  areaName: string
  changes: Record<string, unknown>
}

/** Pushes a change to a ready worker of `extId` in `partition`; false when none took it. */
export type StorageChangePush = (partition: string, extId: string, change: StorageChange) => boolean

export interface StorageChangeBridge {
  enqueue(partition: string, extId: string, change: StorageChange): void
  /** Resolves with `{ change }`, or `{}` once `timeoutMs` passes with nothing queued. */
  waitFor(partition: string, extId: string, timeoutMs: number): Promise<unknown>
}

export function createStorageChangeBridge(push: StorageChangePush): StorageChangeBridge {
  const queued = new Map<string, StorageChange[]>()
  const waiting = new Map<string, Array<(payload: unknown) => void>>()
  const keyOf = (partition: string, extId: string): string => `${partition}\n${extId}`

  function deliver(key: string): void {
    const queue = queued.get(key)
    const waiters = waiting.get(key)
    if (!queue?.length || !waiters?.length) return
    const change = queue.shift()!
    const wake = waiters.shift()!
    if (queue.length === 0) queued.delete(key)
    if (waiters.length === 0) waiting.delete(key)
    wake({ change })
  }

  return {
    enqueue(partition, extId, change) {
      if (push(partition, extId, change)) return
      const key = keyOf(partition, extId)
      const arr = queued.get(key) ?? []
      arr.push(change)
      queued.set(key, arr)
      deliver(key)
    },
    waitFor(partition, extId, timeoutMs) {
      const key = keyOf(partition, extId)
      return new Promise<unknown>((resolve) => {
        let settled = false
        const wake = (payload: unknown): void => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          const arr = waiting.get(key)
          if (arr) {
            const idx = arr.indexOf(wake)
            if (idx !== -1) arr.splice(idx, 1)
            if (arr.length === 0) waiting.delete(key)
          }
          resolve(payload)
        }
        const timer = setTimeout(() => wake({}), timeoutMs)
        const arr = waiting.get(key) ?? []
        arr.push(wake)
        waiting.set(key, arr)
        deliver(key)
      })
    },
  }
}
