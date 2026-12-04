// chrome.runtime.connectNative / sendNativeMessage for extensions, over native-host.ts.
// Service workers and pages without the library's API reach this over the
// 'native' channel (preload extension-shim.ts mainWorldApis); pages with the library's preload go
// through its runtime.* handlers, replaced in chrome-extensions-bridge.ts.

import { app, type WebContents } from 'electron'
import path from 'node:path'
import { log } from '../log'
import { configureNativeHosts, HostConnection, sendNativeOnce } from './native-host'
import { registerExtensionApiHandler, type ExtensionApiCaller } from './api-ipc'
import { onWorkerStopped, sendToExtensionWorkers } from './sw-bridge'
import { extensionHasPermission, onExtensionDeactivated } from './manager'
import { optionalGrant } from './chrome-settings'

interface Port {
  conn: HostConnection
  partition: string
  extensionId: string
  /** Service worker version that owns the port; the port dies with it. */
  versionId?: number
  frame?: WebContents
}

const ports = new Map<string, Port>()

function assertAllowed(partition: string, extensionId: string): void {
  if (extensionHasPermission(extensionId, 'nativeMessaging')) return
  if (optionalGrant(partition, extensionId).permissions.includes('nativeMessaging')) return
  throw new Error('The "nativeMessaging" permission is required.')
}

/** What the library hands as event.sender: a page's WebContents, or a ServiceWorkerMain, which
 *  has ipc/send but no events (once/off threw "sender.off is not a function" on quit). */
type LibrarySender = Pick<WebContents, 'ipc' | 'send' | 'isDestroyed'> & {
  once?: WebContents['once']
  off?: WebContents['off']
  versionId?: number
  startTask?: () => { end(): void }
}

/** Callers on the library's preload: its connection ids and crx-native-msg-* channels. */
export function connectNativeForLibraryPage(
  partition: string,
  extensionId: string,
  sender: LibrarySender,
  connectionId: string,
  application: string,
): void {
  assertAllowed(partition, extensionId)
  const channel = `crx-native-msg-${connectionId}`
  const fromPage = (_e: unknown, message: unknown): void => {
    try {
      conn.post(JSON.stringify(message))
    } catch (err) {
      log.warn('native-messaging: page message not JSON', { extensionId, err: String(err) })
    }
  }
  const onGone = (): void => disconnectLibraryPage(connectionId)
  const isPage = typeof sender.once === 'function' && typeof sender.off === 'function'
  const task = isPage ? undefined : sender.startTask?.()
  const conn = new HostConnection(
    application,
    extensionId,
    (message) => {
      if (!sender.isDestroyed()) sender.send(channel, message)
    },
    () => {
      ports.delete(connectionId)
      task?.end()
      if (isPage) sender.off?.('destroyed', onGone)
      if (sender.isDestroyed()) return
      sender.ipc.off(channel, fromPage)
      sender.send(`${channel}-disconnect`)
    },
  )
  ports.set(connectionId, {
    conn,
    partition,
    extensionId,
    versionId: isPage ? undefined : sender.versionId,
  })
  sender.ipc.on(channel, fromPage)
  if (isPage) sender.once?.('destroyed', onGone)
}

export function disconnectLibraryPage(connectionId: string): void {
  ports.get(connectionId)?.conn.close(null)
}

export function sendNativeForLibraryPage(
  partition: string,
  extensionId: string,
  application: string,
  message: unknown,
): Promise<unknown> {
  assertAllowed(partition, extensionId)
  return sendNativeOnce(extensionId, application, JSON.stringify(message))
}

function push(caller: ExtensionApiCaller, payload: Record<string, unknown>): void {
  if (caller.frame) {
    if (!caller.frame.isDestroyed()) caller.frame.send('vimperium-ext-frame-event', 'native-port', payload)
    return
  }
  if (sendToExtensionWorkers(caller.partition, caller.extensionId, 'native-port', payload) === 0) {
    log.warn('native-messaging: port event reached no worker', { extensionId: caller.extensionId, type: payload.type })
  }
}

function connect(caller: ExtensionApiCaller, portId: string, application: string): void {
  assertAllowed(caller.partition, caller.extensionId)
  if (ports.has(portId)) throw new Error('Port id in use.')
  // While a native port is open Chrome keeps the worker alive; without it Bitwarden's worker
  // could stop mid Windows Hello prompt.
  const task = caller.sw?.worker.startTask?.()
  const conn = new HostConnection(
    application,
    caller.extensionId,
    (message) => push(caller, { portId, type: 'message', message }),
    (error) => {
      ports.delete(portId)
      task?.end()
      push(caller, { portId, type: 'disconnect', error })
    },
  )
  ports.set(portId, {
    conn,
    partition: caller.partition,
    extensionId: caller.extensionId,
    versionId: caller.sw?.versionId,
    frame: caller.frame,
  })
  caller.frame?.once('destroyed', () => conn.close(null))
}

function ownPort(caller: ExtensionApiCaller, portId: unknown): Port | undefined {
  const port = typeof portId === 'string' ? ports.get(portId) : undefined
  if (!port || port.extensionId !== caller.extensionId || port.partition !== caller.partition) return undefined
  return port
}

export function registerNativeMessaging(): void {
  configureNativeHosts({ ownDir: path.join(app.getPath('userData'), 'NativeMessagingHosts'), log })
  registerExtensionApiHandler('native', (caller, payload) => {
    const { op, args } = (payload ?? {}) as { op?: unknown; args?: unknown }
    const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>
    switch (op) {
      case 'connect':
        return connect(caller, String(a.portId), String(a.application))
      case 'post': {
        // A port main no longer has is dead: tell the caller, whose shim then fires onDisconnect.
        // Without this a lost disconnect event left Bitwarden posting into nothing.
        const port = ownPort(caller, a.portId)
        if (!port || typeof a.json !== 'string' || !port.conn.post(a.json)) throw new Error('Native host has exited.')
        return
      }
      case 'disconnect':
        ownPort(caller, a.portId)?.conn.close(null)
        return
      case 'send':
        assertAllowed(caller.partition, caller.extensionId)
        return sendNativeOnce(caller.extensionId, String(a.application), String(a.json))
      default:
        throw new Error(`runtime native op ${String(op)} is not supported`)
    }
  })

  onWorkerStopped((partition, versionId) => {
    for (const port of [...ports.values()]) {
      if (port.partition === partition && port.versionId === versionId) port.conn.close(null)
    }
  })
  onExtensionDeactivated((extensionId) => {
    for (const port of [...ports.values()]) if (port.extensionId === extensionId) port.conn.close(null)
  })
  app.on('will-quit', () => {
    for (const port of [...ports.values()]) port.conn.close(null, true)
  })
}
