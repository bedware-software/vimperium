// chrome.declarativeNetRequest modifyHeaders, applied to requests here.
// Electron keeps an extension's session/dynamic rules (get*Rules returns
// them) but its network stack never applies them. The extension-shim
// preload mirrors each rule list here after every update*Rules call;
// configureSession's webRequest hooks (index.ts) call the apply* functions.
// Only modifyHeaders is applied: block / redirect / allow rules stay inert.
//
// Why it matters: Claude in Chrome sets anthropic-client-platform /
// -version on its own api.anthropic.com requests by a session rule. Without
// them the server answers its worker's feature fetch with the side-panel
// iframe transport switched off, the worker refuses the panel's anchor tab
// group, and every browser tool fails with "anchor tab group not established".

import { log } from '../log'
import { registerExtensionApiHandler } from './api-ipc'
import { extensionIdsWithPermission } from './manager'
import { getTabLocationForChromeTabId } from '../tab-views'

interface HeaderInfo {
  header: string
  operation: 'set' | 'append' | 'remove'
  value?: string
}

interface Rule {
  id: number
  priority: number
  action: { type: string; requestHeaders?: HeaderInfo[]; responseHeaders?: HeaderInfo[] }
  condition: {
    urlFilter?: string
    regexFilter?: string
    isUrlFilterCaseSensitive?: boolean
    resourceTypes?: string[]
    excludedResourceTypes?: string[]
    requestMethods?: string[]
    excludedRequestMethods?: string[]
    requestDomains?: string[]
    excludedRequestDomains?: string[]
    initiatorDomains?: string[]
    excludedInitiatorDomains?: string[]
    tabIds?: number[]
    excludedTabIds?: number[]
  }
  /** Compiled urlFilter / regexFilter. */
  match: RegExp | null
}

export interface DnrRequest {
  url: string
  method: string
  resourceType: string
  webContentsId?: number
  /** Origin or Referer of the request, if any. */
  initiator?: string
}

/** partition → extensionId → kind → rules (modifyHeaders only). */
const rulesByPartition = new Map<string, Map<string, Map<string, Rule[]>>>()

const RESOURCE_TYPES: Record<string, string> = {
  mainFrame: 'main_frame',
  subFrame: 'sub_frame',
  stylesheet: 'stylesheet',
  script: 'script',
  image: 'image',
  font: 'font',
  object: 'object',
  xhr: 'xmlhttprequest',
  ping: 'ping',
  cspReport: 'csp_report',
  media: 'media',
  webSocket: 'websocket',
  other: 'other',
}

/** Chrome's urlFilter syntax: `||` domain anchor, `|` start/end anchor,
 *  `*` anything, `^` a separator or the end. Unanchored = substring. */
export function urlFilterToRegExp(filter: string, caseSensitive: boolean): RegExp {
  let s = filter
  let prefix = ''
  let suffix = ''
  if (s.startsWith('||')) {
    s = s.slice(2)
    prefix = '^[a-z][a-z0-9+.-]*:\\/\\/(?:[^/?#@]*@)?(?:[^/?#]*\\.)?'
  } else if (s.startsWith('|')) {
    s = s.slice(1)
    prefix = '^'
  }
  if (s.endsWith('|')) {
    s = s.slice(0, -1)
    suffix = '$'
  }
  let body = ''
  for (const c of s) {
    if (c === '*') body += '.*'
    else if (c === '^') body += '(?:[^A-Za-z0-9_\\-.%]|$)'
    else body += c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  }
  return new RegExp(prefix + body + suffix, caseSensitive ? '' : 'i')
}

function compile(raw: unknown): Rule | null {
  const r = raw as Partial<Rule> | null
  if (!r || typeof r.id !== 'number' || !r.action || r.action.type !== 'modifyHeaders') return null
  const condition = (r.condition ?? {}) as Rule['condition']
  let match: RegExp | null = null
  try {
    if (typeof condition.regexFilter === 'string') {
      match = new RegExp(condition.regexFilter, condition.isUrlFilterCaseSensitive ? '' : 'i')
    } else if (typeof condition.urlFilter === 'string' && condition.urlFilter !== '') {
      match = urlFilterToRegExp(condition.urlFilter, condition.isUrlFilterCaseSensitive === true)
    }
  } catch {
    return null
  }
  return { id: r.id, priority: typeof r.priority === 'number' ? r.priority : 1, action: r.action, condition, match }
}

export function setDnrRules(partition: string, extensionId: string, kind: string, rules: unknown): void {
  const compiled = (Array.isArray(rules) ? rules : []).map(compile).filter((r): r is Rule => r !== null)
  let byExt = rulesByPartition.get(partition)
  if (!byExt) rulesByPartition.set(partition, (byExt = new Map()))
  let byKind = byExt.get(extensionId)
  if (!byKind) byExt.set(extensionId, (byKind = new Map()))
  byKind.set(kind, compiled)
  // Filters only: header values can be Bearer tokens.
  log.info('dnr: rules', {
    extensionId,
    kind,
    count: compiled.length,
    filters: compiled.map((r) => r.condition.urlFilter ?? r.condition.regexFilter ?? '(any)').slice(0, 10),
  })
}

function hostOf(url: string | undefined): string | null {
  if (!url) return null
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
}

function domainIn(host: string | null, domains: string[] | undefined): boolean {
  if (!host || !domains) return false
  return domains.some((d) => {
    const dd = d.toLowerCase()
    return host === dd || host.endsWith('.' + dd)
  })
}

function ruleMatches(rule: Rule, req: DnrRequest, type: string, tabId: number): boolean {
  const c = rule.condition
  if (rule.match && !rule.match.test(req.url)) return false
  if (c.resourceTypes) {
    if (!c.resourceTypes.includes(type)) return false
  } else if (c.excludedResourceTypes) {
    if (c.excludedResourceTypes.includes(type)) return false
  } else if (type === 'main_frame') {
    return false // Chrome's default: every type but main_frame
  }
  const method = req.method.toLowerCase()
  if (c.requestMethods && !c.requestMethods.includes(method)) return false
  if (c.excludedRequestMethods?.includes(method)) return false
  const host = hostOf(req.url)
  if (c.requestDomains && !domainIn(host, c.requestDomains)) return false
  if (domainIn(host, c.excludedRequestDomains)) return false
  const initiator = hostOf(req.initiator)
  if (c.initiatorDomains && !domainIn(initiator, c.initiatorDomains)) return false
  if (domainIn(initiator, c.excludedInitiatorDomains)) return false
  if (c.tabIds && !c.tabIds.includes(tabId)) return false
  if (c.excludedTabIds?.includes(tabId)) return false
  return true
}

// The extensions store re-reads its file on every get; this runs per
// request, so the enabled set is cached briefly.
let enabledCache: { at: number; ids: Set<string> } | null = null
function enabledExtensions(): Set<string> {
  if (enabledCache && Date.now() - enabledCache.at < 5000) return enabledCache.ids
  const ids = new Set([
    ...extensionIdsWithPermission('declarativeNetRequest'),
    ...extensionIdsWithPermission('declarativeNetRequestWithHostAccess'),
  ])
  enabledCache = { at: Date.now(), ids }
  return ids
}

/** The header operations of every matching rule, highest priority first. */
function matchingOps(partition: string, req: DnrRequest, which: 'requestHeaders' | 'responseHeaders'): HeaderInfo[] {
  const byExt = rulesByPartition.get(partition)
  if (!byExt || byExt.size === 0) return []
  const enabled = enabledExtensions()
  const type = RESOURCE_TYPES[req.resourceType] ?? 'other'
  // Extension workers and side panels are not tabs: Chrome gives them -1.
  const wcId = req.webContentsId
  const tabId = wcId !== undefined && getTabLocationForChromeTabId(wcId) ? wcId : -1
  // Chrome hides one extension's requests from another's rules.
  const fromExtension = /^chrome-extension:\/\/([^/]+)/.exec(req.initiator ?? '')?.[1]
  const hits: Rule[] = []
  for (const [extensionId, byKind] of byExt) {
    if (!enabled.has(extensionId)) continue
    if (fromExtension && fromExtension !== extensionId) continue
    for (const rules of byKind.values()) {
      for (const rule of rules) if (rule.action[which] && ruleMatches(rule, req, type, tabId)) hits.push(rule)
    }
  }
  hits.sort((a, b) => b.priority - a.priority)
  return hits.flatMap((r) => r.action[which] ?? [])
}

/** Chrome: once a header is set or removed, lower-priority rules leave it
 *  alone; appends stack only on appends. */
function applyOps<T>(
  ops: HeaderInfo[],
  headers: Record<string, T>,
  toValue: (v: string, existing: T | undefined) => T,
): Record<string, T> {
  const out = { ...headers }
  const touched = new Map<string, HeaderInfo['operation']>()
  for (const op of ops) {
    if (typeof op?.header !== 'string') continue
    const name = op.header.toLowerCase()
    const prev = touched.get(name)
    if (prev && !(prev === 'append' && op.operation === 'append')) continue
    const keys = Object.keys(out).filter((k) => k.toLowerCase() === name)
    if (op.operation === 'remove') {
      for (const k of keys) delete out[k]
    } else if (op.operation === 'set' && typeof op.value === 'string') {
      for (const k of keys) delete out[k]
      out[op.header] = toValue(op.value, undefined)
    } else if (op.operation === 'append' && typeof op.value === 'string') {
      const key = keys[0] ?? op.header
      out[key] = toValue(op.value, out[key])
      for (const k of keys.slice(1)) delete out[k]
    } else {
      continue
    }
    touched.set(name, op.operation)
  }
  return out
}

/** Request headers after the extensions' modifyHeaders rules, or the
 *  given object when none match. */
export function applyDnrRequestHeaders(
  partition: string,
  req: DnrRequest,
  headers: Record<string, string>,
): Record<string, string> {
  const ops = matchingOps(partition, req, 'requestHeaders')
  if (ops.length === 0) return headers
  return applyOps(ops, headers, (v, existing) => (existing === undefined ? v : `${existing}, ${v}`))
}

/** Response headers after the extensions' rules, or null when none match. */
export function applyDnrResponseHeaders(
  partition: string,
  req: DnrRequest,
  headers: Record<string, string[]>,
): Record<string, string[]> | null {
  const ops = matchingOps(partition, req, 'responseHeaders')
  if (ops.length === 0) return null
  return applyOps(ops, headers, (v, existing) => (existing === undefined ? [v] : [...existing, v]))
}

export function registerDnrIpc(): void {
  registerExtensionApiHandler('dnr', (caller, payload) => {
    const { op, args } = (payload ?? {}) as { op?: unknown; args?: { kind?: unknown; rules?: unknown } }
    if (op !== 'sync') throw new Error(`declarativeNetRequest.${String(op)} is not supported`)
    const kind = args?.kind === 'dynamic' ? 'dynamic' : 'session'
    setDnrRules(caller.partition, caller.extensionId, kind, args?.rules)
    return undefined
  })
}
