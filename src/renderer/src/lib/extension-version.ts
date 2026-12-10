/** Whether dotted version `a` is newer than `b` (Chrome's 1-4 numbers). */
export function isNewerVersion(a: string, b: string): boolean {
  const x = a.split('.').map((n) => parseInt(n, 10) || 0)
  const y = b.split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  }
  return false
}

/** The listing page; both stores redirect an id-only path to the full one. */
export function storeListingUrl(id: string, store: 'chrome' | 'edge'): string {
  return store === 'edge'
    ? `https://microsoftedge.microsoft.com/addons/detail/${id}`
    : `https://chromewebstore.google.com/detail/${id}`
}

export const STORE_NAMES = { chrome: 'Chrome Web Store', edge: 'Edge Add-ons' } as const
