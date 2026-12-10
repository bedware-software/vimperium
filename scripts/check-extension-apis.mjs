// Dev scenario: extension APIs Claude in Chrome leans on behave as in Chrome.
// Run against a running `npm run dev` (CDP on 9230) with an extension that
// has the "tabGroups" and "declarativeNetRequest(WithHostAccess)"
// permissions installed (Claude in Chrome has both) and a web tab open:
//   node scripts/check-extension-apis.mjs
// Everything runs from that extension's service worker and is undone after:
//  - tab groups: chrome.tabs and chrome.tabGroups agree, and the anchor
//    sequence Claude runs (ungroup → group in own window → update →
//    tabs.query({ groupId })) yields exactly the anchored tab;
//  - declarativeNetRequest: a session modifyHeaders rule reaches the
//    worker's own fetch (checked against a local echo server);
//  - storage.managed: empty and read-only, as in Chrome without policy
//    (get() is {}, set() rejects), never an alias of local;
//  - offscreen: a runtime message from the extension's offscreen document
//    reaches the worker without sender.tab, as in Chrome.
// Exit code 1 on any mismatch.

import { createServer } from 'node:http'

const port = Number(process.env.CDP_PORT || 9230)
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()

async function evaluate(target, expression) {
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = reject
  })
  const reply = new Promise((resolve) => {
    ws.onmessage = (m) => {
      const d = JSON.parse(m.data)
      if (d.id === 1) resolve(d)
    }
  })
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }))
  const d = await reply
  ws.close()
  if (d.result?.exceptionDetails) throw new Error(d.result.exceptionDetails.exception?.description ?? 'evaluate failed')
  return d.result?.result?.value
}

let sw = null
for (const t of targets.filter((t) => t.type === 'service_worker' && t.url.startsWith('chrome-extension://'))) {
  const perms = await evaluate(t, 'chrome.runtime.getManifest().permissions || []').catch(() => [])
  const dnr = perms.includes('declarativeNetRequest') || perms.includes('declarativeNetRequestWithHostAccess')
  if (perms.includes('tabGroups') && dnr) {
    sw = t
    break
  }
}
if (!sw) {
  console.error('No extension service worker with the "tabGroups" and declarativeNetRequest permissions is running.')
  process.exit(2)
}
console.log('extension:', new URL(sw.url).host)

const problems = []

const groups = await evaluate(
  sw,
  `(async () => {
    const problems = []
    for (const g of await chrome.tabGroups.query({})) {
      const members = await chrome.tabs.query({ groupId: g.id })
      if (members.length === 0) problems.push('group ' + g.id + ' "' + g.title + '": tabs.query({ groupId }) is empty')
    }
    const tabs = await chrome.tabs.query({})
    const tab = tabs.find((t) => /^https?:/.test(t.url || ''))
    if (!tab) return { problems: [...problems, 'no web tab open'] }
    try { await chrome.tabs.ungroup([tab.id]) } catch {}
    const { windowId } = await chrome.tabs.get(tab.id)
    const groupId = await chrome.tabs.group({ tabIds: [tab.id], createProperties: { windowId } })
    await chrome.tabGroups.update(groupId, { title: 'check-extension-apis', color: chrome.tabGroups.Color.ORANGE, collapsed: false })
    const got = await chrome.tabs.get(tab.id)
    if (got.groupId !== groupId) problems.push('tabs.get: groupId ' + got.groupId + ', expected ' + groupId)
    const members = await chrome.tabs.query({ groupId })
    if (members.length !== 1 || members[0].id !== tab.id) {
      problems.push('tabs.query({ groupId }) gave ' + JSON.stringify(members.map((t) => t.id)) + ', expected [' + tab.id + ']')
    }
    const g = await chrome.tabGroups.get(groupId)
    if (g.title !== 'check-extension-apis' || g.color !== 'orange' || g.windowId !== windowId) {
      problems.push('tabGroups.get: ' + JSON.stringify(g))
    }
    await chrome.tabs.ungroup([tab.id])
    const after = await chrome.tabs.get(tab.id)
    if (after.groupId !== -1) problems.push('after ungroup: groupId ' + after.groupId)
    return { problems }
  })()`,
)
problems.push(...groups.problems.map((p) => 'tab groups: ' + p))

const managed = await evaluate(
  sw,
  `(async () => {
    const m = chrome.storage.managed
    if (!m) return { problems: ['chrome.storage.managed is missing'] }
    const problems = []
    if (m === chrome.storage.local) problems.push('is chrome.storage.local')
    const got = await m.get()
    if (JSON.stringify(got) !== '{}') problems.push('get() gave ' + JSON.stringify(Object.keys(got || {}).length) + ' keys, expected {}')
    const got2 = await m.get(null)
    if (JSON.stringify(got2) !== '{}') problems.push('get(null) is not {}')
    let rejected = false
    try { await m.set({ __vimperiumManagedCheck: 1 }) } catch { rejected = true }
    if (!rejected) problems.push('set() resolved, expected a rejection')
    const { __vimperiumManagedCheck } = await chrome.storage.local.get('__vimperiumManagedCheck')
    if (__vimperiumManagedCheck !== undefined) {
      problems.push('set() wrote into local')
      await chrome.storage.local.remove('__vimperiumManagedCheck')
    }
    return { problems }
  })()`,
)
problems.push(...managed.problems.map((p) => 'storage.managed: ' + p))

// Echo server: answers with the request headers it got.
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' })
  res.end(JSON.stringify(req.headers))
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const echo = `http://127.0.0.1:${server.address().port}/echo`
try {
  const dnr = await evaluate(
    sw,
    `(async () => {
      const id = 999001
      const d = chrome.declarativeNetRequest
      await d.updateSessionRules({ removeRuleIds: [id], addRules: [{
        id, priority: 1,
        action: { type: 'modifyHeaders', requestHeaders: [
          { header: 'x-vimperium-dnr-check', operation: 'set', value: 'yes' },
        ] },
        condition: { urlFilter: '|${echo}', resourceTypes: ['xmlhttprequest', 'other'] },
      }] })
      try {
        const withRule = await (await fetch('${echo}')).json()
        await d.updateSessionRules({ removeRuleIds: [id] })
        const without = await (await fetch('${echo}')).json()
        return { withRule: withRule['x-vimperium-dnr-check'] ?? null, without: without['x-vimperium-dnr-check'] ?? null }
      } finally {
        await d.updateSessionRules({ removeRuleIds: [id] })
      }
    })()`,
  )
  if (dnr.withRule !== 'yes') problems.push('declarativeNetRequest: modifyHeaders rule did not reach the worker fetch')
  if (dnr.without !== null) problems.push('declarativeNetRequest: header stayed after the rule was removed')
} finally {
  server.close()
}

// Claude keeps its offscreen document open from start-up; none open → skipped.
const offscreen = targets.find((t) => t.type === 'page' && t.url.startsWith(`chrome-extension://${new URL(sw.url).host}/`) && /offscreen/i.test(t.url))
if (!offscreen) {
  console.log('offscreen: skipped, the extension has no offscreen document open')
} else {
  await evaluate(
    sw,
    `(() => {
      globalThis.__checkOffscreenSender = new Promise((resolve) => {
        const listener = (m, sender) => {
          if (!m || m.__checkOffscreenSender !== true) return
          chrome.runtime.onMessage.removeListener(listener)
          resolve({ url: sender.url, hasTab: 'tab' in sender })
        }
        chrome.runtime.onMessage.addListener(listener)
        setTimeout(() => { chrome.runtime.onMessage.removeListener(listener); resolve(null) }, 3000)
      })
      return true
    })()`,
  )
  await evaluate(offscreen, `chrome.runtime.sendMessage({ __checkOffscreenSender: true }).catch(() => {}), true`)
  const got = await evaluate(sw, 'globalThis.__checkOffscreenSender')
  if (!got) problems.push('offscreen: the worker got no message from ' + offscreen.url)
  else if (got.hasTab) problems.push('offscreen: message from ' + got.url + ' arrived with sender.tab; Chrome sends none')
}

console.log(problems.length ? problems.join('\n') : 'ok')
process.exit(problems.length > 0 ? 1 : 0)
