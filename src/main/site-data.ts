// The site info popup's data that main alone has (renderer
// components/SiteInfoPopup.tsx): a site's cookies in a profile, deleting them
// and its storage, and what routes the profile's traffic.

import { ipcMain, session } from 'electron'
import { extensionProxyOwner, getConfiguredPartitions } from './index'
import { listExtensions } from './extensions/manager'
import { loadSettings } from './settings-store'
import { isAppUiSender } from './vault-access'
import { siteKeyOf } from '../shared/dark-pages'
import { log } from './log'

export interface SiteCookieGroup {
  domain: string
  count: number
}

export type SiteProxy =
  | { kind: 'extension'; name: string }
  | { kind: 'custom'; rules: string }
  | { kind: 'system' }
  | { kind: 'direct' }

function knownPartition(partition: unknown): partition is string {
  return typeof partition === 'string' && getConfiguredPartitions().includes(partition)
}

/** Cookies of the site and its subdomains, and of its parent domains that
 *  the site sees (.example.com on www.example.com). */
async function siteCookies(partition: string, url: string): Promise<Electron.Cookie[]> {
  const site = siteKeyOf(url)
  if (!site) return []
  const host = new URL(url).hostname.toLowerCase()
  const all = await session.fromPartition(partition).cookies.get({})
  return all.filter((c) => {
    const d = (c.domain ?? '').replace(/^\./, '').toLowerCase()
    return d === site || d.endsWith(`.${site}`) || host === d || host.endsWith(`.${d}`)
  })
}

function grouped(cookies: Electron.Cookie[]): SiteCookieGroup[] {
  const counts = new Map<string, number>()
  for (const c of cookies) {
    const d = (c.domain ?? '').replace(/^\./, '')
    counts.set(d, (counts.get(d) ?? 0) + 1)
  }
  return [...counts].map(([domain, count]) => ({ domain, count })).sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain))
}

export function registerSiteDataIpc(): void {
  ipcMain.handle('site:cookies', async (e, partition: unknown, url: unknown) => {
    if (!isAppUiSender(e) || !knownPartition(partition) || typeof url !== 'string') return []
    return grouped(await siteCookies(partition, url))
  })

  /** One domain's cookies, or (domain null) all the site's cookies and its
   *  origin's storage. Returns what's left. */
  ipcMain.handle('site:delete-data', async (e, partition: unknown, url: unknown, domain: unknown) => {
    if (!isAppUiSender(e) || !knownPartition(partition) || typeof url !== 'string') return []
    const ses = session.fromPartition(partition)
    const cookies = (await siteCookies(partition, url)).filter((c) =>
      typeof domain !== 'string' || (c.domain ?? '').replace(/^\./, '') === domain)
    await Promise.all(cookies.map((c) => {
      const d = (c.domain ?? '').replace(/^\./, '')
      return ses.cookies.remove(`${c.secure ? 'https' : 'http'}://${d}${c.path ?? '/'}`, c.name)
        .catch((err: unknown) => log.warn('site-info: cookie not removed', { domain: d, err: String(err) }))
    }))
    if (domain === null) {
      await ses.clearStorageData({ origin: new URL(url).origin })
        .catch((err: unknown) => log.warn('site-info: storage not cleared', { err: String(err) }))
    }
    log.info('site-info: site data deleted', { cookies: cookies.length, all: domain === null })
    return grouped(await siteCookies(partition, url))
  })

  ipcMain.handle('site:proxy', (e, partition: unknown): SiteProxy => {
    if (!isAppUiSender(e) || !knownPartition(partition)) return { kind: 'system' }
    const owner = extensionProxyOwner(partition)
    if (owner) {
      const name = listExtensions().find((x) => x.id === owner)?.name ?? owner
      return { kind: 'extension', name }
    }
    const proxy = loadSettings().proxy
    if (proxy.mode === 'custom' && proxy.proxyRules.trim()) return { kind: 'custom', rules: proxy.proxyRules.trim() }
    return proxy.mode === 'direct' ? { kind: 'direct' } : { kind: 'system' }
  })
}
