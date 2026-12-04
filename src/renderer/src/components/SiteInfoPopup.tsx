// The padlock's popup, under it as in Chrome / Edge: the connection, the
// site's permissions in this profile, its cookies, the extensions that read
// it, the profile's proxy. Main's half: src/main/site-data.ts (cookies, proxy)
// and permissions-store.ts. The full certificate is CertificatePopup.
//
// A permission reset to the default stays listed, as "Ask (default)", until
// the tab loads again (Edge does the same): forgetSiteInfoResets.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  Bell, BellOff, ChevronLeft, ChevronRight, Clipboard, ClipboardX, Cookie, Copy, Globe, Lock, MapPin, MapPinOff,
  Mic, MicOff, Music, Puzzle, Settings2, ShieldAlert, Trash2, Unlock, Video, VideoOff, X,
} from 'lucide-react'
import { Badge, Button, GroupTitle, IconButton, LinkButton, Switch } from '@bedware/ui'
import { DetachedWindow, type PopupPlacement } from './DetachedWindow'
import { PERMISSION_KINDS, PERMISSION_LABEL, type PermissionGrant, type PermissionKind } from '../lib/permissions'
import { log } from '../lib/log'

export const SITE_INFO_WIDTH = 340

type Security = 'secure' | 'insecure' | 'warning' | 'internal'
type View = 'main' | 'cookies' | 'connection' | 'extensions'
type Proxy = Awaited<ReturnType<typeof window.electronAPI.siteProxy>>

interface CertSummary {
  subject: { CN?: string; O?: string }
  issuer: { CN?: string; O?: string }
  validTo: string
  protocol?: string
  cipher?: string
}

interface ExtensionRow { id: string; name: string; enabled: boolean; iconUrl?: string | null; hostPermissions: string[]; contentScriptMatches: string[] }

const ICON: Record<PermissionKind, [ReactNode, ReactNode]> = {
  microphone: [<Mic size={15} />, <MicOff size={15} />],
  camera: [<Video size={15} />, <VideoOff size={15} />],
  geolocation: [<MapPin size={15} />, <MapPinOff size={15} />],
  notifications: [<Bell size={15} />, <BellOff size={15} />],
  clipboard: [<Clipboard size={15} />, <ClipboardX size={15} />],
  midi: [<Music size={15} />, <Music size={15} />],
}

/** Kinds reset per tab, shown as Ask until the tab loads again. */
const resets = new Map<string, { origin: string; kinds: Set<PermissionKind> }>()
export function forgetSiteInfoResets(tabId: string): void {
  resets.delete(tabId)
}

/** A Chrome match pattern (`*://*.example.com/*`, `<all_urls>`) against a page. */
function patternMatches(pattern: string, url: URL): boolean {
  if (pattern === '<all_urls>') return /^(https?|wss?|ftp|file):$/.test(url.protocol)
  const m = /^(\*|https?|wss?|ftp|file):\/\/([^/]*)(\/.*)?$/.exec(pattern)
  if (!m) return false
  const [, scheme, host] = m
  if (scheme === '*' ? !/^https?:$/.test(url.protocol) : url.protocol !== `${scheme}:`) return false
  if (host === '*') return true
  if (host.startsWith('*.')) {
    const base = host.slice(2)
    return url.hostname === base || url.hostname.endsWith(`.${base}`)
  }
  return url.hostname === host.replace(/:\d+$/, '')
}

function proxyLabel(p: Proxy | null): string | null {
  if (!p) return null
  if (p.kind === 'extension') return `Proxy: ${p.name}`
  if (p.kind === 'custom') return `Proxy: ${p.rules.length > 24 ? p.rules.slice(0, 23) + '…' : p.rules}`
  return p.kind === 'direct' ? 'No proxy' : null
}

const ROW = 'flex items-center gap-2.5 px-3.5 py-2 text-[13px] text-foreground'
const ROW_BUTTON = `${ROW} w-full text-left hover:bg-secondary/60 focus-visible:bg-secondary/60 outline-none`
const SUB = 'text-[11px] text-muted-foreground'
const Sep = () => <div className="my-1 h-px bg-border" />
const Chevron = () => <ChevronRight size={14} className="shrink-0 text-muted-foreground" />

export function SiteInfoPopup({ url, tabId, partition, security, placement, onClose, onCertificate, onSiteSettings, onManageExtension }: {
  url: string
  tabId: string
  partition: string
  security: Security
  placement: PopupPlacement
  onClose: () => void
  /** The whole certificate (CertificatePopup). */
  onCertificate: () => void
  /** Settings → Site permissions. */
  onSiteSettings: () => void
  onManageExtension: (extensionId: string) => void
}) {
  const parsed = (() => { try { return new URL(url) } catch { return null } })()
  const origin = parsed?.origin ?? ''
  const host = parsed?.hostname ?? url
  const [view, setView] = useState<View>('main')
  const [grants, setGrants] = useState<PermissionGrant[]>([])
  const [, bump] = useState(0)
  const [cookies, setCookies] = useState<Array<{ domain: string; count: number }> | null>(null)
  const [proxy, setProxy] = useState<Proxy | null>(null)
  const [extensions, setExtensions] = useState<ExtensionRow[]>([])
  const [cert, setCert] = useState<CertSummary | null>(null)
  const [copied, setCopied] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState(320)

  useEffect(() => {
    const api = window.electronAPI
    api.permissionsList?.().then(setGrants).catch((err: unknown) => log.warn('site-info: permissions unreadable', err))
    api.siteCookies?.(partition, url).then(setCookies).catch((err: unknown) => log.warn('site-info: cookies unreadable', err))
    api.siteProxy?.(partition).then(setProxy).catch((err: unknown) => log.warn('site-info: proxy unreadable', err))
    api.listExtensions?.().then((list) => setExtensions(list as ExtensionRow[])).catch((err: unknown) => log.warn('site-info: extensions unreadable', err))
    if (url.startsWith('https://')) api.getCertInfo(url).then((c) => setCert(c as CertSummary | null)).catch(() => setCert(null))
  }, [partition, url])

  // The window fits what the view shows.
  useLayoutEffect(() => {
    const h = boxRef.current?.scrollHeight
    if (h && h !== height) setHeight(h)
  })

  const reset = resets.get(tabId)
  const resetKinds = reset && reset.origin === origin ? reset.kinds : new Set<PermissionKind>()
  const mine = grants.filter((g) => g.partition === partition && g.origin === origin)
  const shownKinds = PERMISSION_KINDS.filter((k) => mine.some((g) => g.kind === k) || resetKinds.has(k))
  const decisionOf = (k: PermissionKind) => mine.find((g) => g.kind === k)?.decision ?? null

  const setDecision = (kind: PermissionKind, allow: boolean): void => {
    window.electronAPI.permissionsSet?.(partition, origin, kind, allow ? 'allow' : 'block')
      .then((next) => {
        resetKinds.delete(kind)
        setGrants(next)
      })
      .catch((err: unknown) => log.warn('site-info: permission not set', err))
  }
  const resetAll = (): void => {
    const kinds = mine.map((g) => g.kind)
    const kept = resets.get(tabId)?.origin === origin ? resets.get(tabId)!.kinds : new Set<PermissionKind>()
    for (const k of kinds) kept.add(k)
    resets.set(tabId, { origin, kinds: kept })
    Promise.all(kinds.map((k) => window.electronAPI.permissionsClear?.(partition, origin, k)))
      .then((all) => {
        const last = all[all.length - 1]
        if (last) setGrants(last)
        bump((n) => n + 1)
        log.action('site-info-reset-permissions', { kinds })
      })
      .catch((err: unknown) => log.warn('site-info: permissions not reset', err))
  }

  const deleteData = (domain: string | null): void => {
    window.electronAPI.siteDeleteData?.(partition, url, domain).then(setCookies)
      .catch((err: unknown) => log.warn('site-info: data not deleted', err))
  }

  const readers = parsed
    ? extensions.filter((x) => x.enabled && [...x.hostPermissions, ...x.contentScriptMatches].some((p) => patternMatches(p, parsed)))
    : []
  const cookieTotal = cookies?.reduce((n, c) => n + c.count, 0) ?? 0
  const proxyText = proxyLabel(proxy)

  const head = (title: string, back: boolean): ReactNode => (
    <div className="flex items-center gap-1 pt-2.5 pr-2.5 pb-1.5 pl-3.5">
      {back && (
        <IconButton bare size={24} label="Back" className="-ml-1.5 mr-1" onClick={() => setView('main')}>
          <ChevronLeft size={14} />
        </IconButton>
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold text-foreground">{title}</div>
        {back && <div className={`${SUB} truncate`}>{host}</div>}
      </div>
      {!back && (
        <IconButton bare size={24} label={copied ? 'Copied' : 'Copy address'} onClick={() => {
          window.electronAPI.clipboardWriteText(url)
          setCopied(true)
        }}>
          <Copy size={13} />
        </IconButton>
      )}
      <IconButton bare size={24} label="Close" onClick={onClose}><X size={14} /></IconButton>
    </div>
  )

  const connection = security === 'secure'
    ? { icon: <Lock size={15} className="text-success" />, text: 'Connection is secure' }
    : security === 'warning'
      ? { icon: <ShieldAlert size={15} className="text-destructive" />, text: 'Certificate error' }
      : { icon: <Unlock size={15} className="text-muted-foreground" />, text: 'Connection is not secure' }

  let body: ReactNode
  if (view === 'connection') {
    body = (
      <>
        {head(connection.text, true)}
        <Sep />
        <div className="px-3.5 py-1 text-xs leading-5 text-foreground">
          {security === 'insecure' && <p className="text-muted-foreground">Plain HTTP: what you send here can be read on the way.</p>}
          {security === 'warning' && <p className="text-destructive">The certificate isn't valid: someone could be in the middle.</p>}
          {cert && (
            <>
              <div><span className="text-muted-foreground">Issued to </span>{cert.subject.CN ?? host}</div>
              <div><span className="text-muted-foreground">Issued by </span>{cert.issuer.O ?? cert.issuer.CN}</div>
              <div><span className="text-muted-foreground">Valid until </span>{new Date(cert.validTo).toLocaleDateString()}</div>
              {cert.protocol && <div><span className="text-muted-foreground">Protocol </span>{cert.protocol}{cert.cipher ? ` · ${cert.cipher}` : ''}</div>}
            </>
          )}
        </div>
        {url.startsWith('https://') && <div className="px-3.5 pt-1 pb-1"><LinkButton onClick={onCertificate}>Certificate details</LinkButton></div>}
      </>
    )
  } else if (view === 'cookies') {
    body = (
      <>
        {head('Cookies and site data', true)}
        <Sep />
        {cookies && cookies.length === 0 && <div className={`${SUB} px-3.5 py-2`}>No cookies from {host}.</div>}
        {cookies?.map((c) => (
          <div key={c.domain} className={ROW}>
            <Globe size={15} className="shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1"><span className="block truncate">{c.domain}</span><span className={SUB}>{c.count} {c.count === 1 ? 'cookie' : 'cookies'}</span></span>
            <IconButton bare danger size={24} label={`Delete cookies of ${c.domain}`} onClick={() => deleteData(c.domain)}><Trash2 size={13} /></IconButton>
          </div>
        ))}
        <Sep />
        <div className="px-3.5 py-1.5">
          <Button size="sm" variant="danger" onClick={() => deleteData(null)}>Delete all data of {host}</Button>
        </div>
      </>
    )
  } else if (view === 'extensions') {
    body = (
      <>
        {head('Extensions on this site', true)}
        <Sep />
        {readers.map((x) => (
          <button key={x.id} type="button" className={ROW_BUTTON} onClick={() => onManageExtension(x.id)}>
            {x.iconUrl ? <img src={x.iconUrl} alt="" className="h-4 w-4 shrink-0" /> : <Puzzle size={15} className="shrink-0 text-muted-foreground" />}
            <span className="min-w-0 flex-1 truncate">{x.name}</span>
            <Chevron />
          </button>
        ))}
      </>
    )
  } else {
    body = (
      <>
        {head(host, false)}
        <button type="button" className={ROW_BUTTON} onClick={() => setView('connection')}>
          <span className="flex shrink-0">{connection.icon}</span>
          <span className="flex-1">{connection.text}</span>
          <Chevron />
        </button>
        {shownKinds.length > 0 && (
          <>
            <Sep />
            <div className="px-3.5 pt-1.5 pb-0.5"><GroupTitle>Permissions for this site</GroupTitle></div>
            {shownKinds.map((k) => {
              const decision = decisionOf(k)
              const allowed = decision === 'allow'
              return (
                <div key={k} className={ROW}>
                  <span className="flex shrink-0 text-muted-foreground">{ICON[k][allowed ? 0 : 1]}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block">{PERMISSION_LABEL[k]}</span>
                    {!decision && <span className={SUB}>Ask (default)</span>}
                  </span>
                  <Switch checked={allowed} onChange={(on) => setDecision(k, on)} label={PERMISSION_LABEL[k]} />
                </div>
              )
            })}
            <div className="px-3.5 pt-0.5 pb-1.5 pl-[39px]">
              <Button size="sm" variant="secondary" disabled={mine.length === 0} onClick={resetAll}>Reset to default</Button>
            </div>
          </>
        )}
        <Sep />
        <button type="button" className={ROW_BUTTON} onClick={() => setView('cookies')}>
          <Cookie size={15} className="shrink-0 text-muted-foreground" />
          <span className="flex-1">Cookies and site data{cookies && <span className={`${SUB} block`}>{cookieTotal === 0 ? 'None' : `${cookieTotal} ${cookieTotal === 1 ? 'cookie' : 'cookies'}`}</span>}</span>
          <Chevron />
        </button>
        {readers.length > 0 && (
          <button type="button" className={ROW_BUTTON} onClick={() => setView('extensions')}>
            <Puzzle size={15} className="shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">Extensions on this site<span className={`${SUB} block truncate`}>{readers.map((x) => x.name).join(', ')}</span></span>
            <Chevron />
          </button>
        )}
        <Sep />
        <div className="flex items-center justify-between gap-2 px-3.5 py-2">
          <span className="flex items-center gap-2"><Settings2 size={15} className="text-muted-foreground" /><LinkButton onClick={onSiteSettings}>Site settings</LinkButton></span>
          {proxyText && <Badge tone="neutral" title={proxy?.kind === 'extension' ? "This profile's traffic goes through this extension's proxy" : undefined}>{proxyText}</Badge>}
        </div>
      </>
    )
  }

  return (
    <DetachedWindow
      open
      title={`Site information - ${host}`}
      width={SITE_INFO_WIDTH}
      height={320}
      fitHeight={height}
      fitWidth={SITE_INFO_WIDTH}
      resizable={false}
      closeOnBlur
      placement={placement}
      onClose={onClose}
    >
      <div ref={boxRef} className="overflow-hidden rounded-lg border border-border bg-popover pb-1.5 text-popover-foreground">
        {body}
      </div>
    </DetachedWindow>
  )
}
