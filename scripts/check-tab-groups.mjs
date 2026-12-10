// Dev scenario: chrome.tabs and chrome.tabGroups must agree, as in Chrome.
// Run against a running `npm run dev` (CDP on 9230) with any extension that
// has the "tabGroups" permission installed and a normal web tab open:
//   node scripts/check-tab-groups.mjs
// It calls the APIs from that extension's service worker, the way Claude in
// Chrome anchors its panel tab (ungroup → group in own window → update →
// tabs.query({ groupId }) must return exactly that tab), then ungroups the
// tab again. Exit code 1 on any mismatch.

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
  if (perms.includes('tabGroups')) {
    sw = t
    break
  }
}
if (!sw) {
  console.error('No extension service worker with the "tabGroups" permission is running.')
  process.exit(2)
}
console.log('extension:', new URL(sw.url).host)

const result = await evaluate(
  sw,
  `(async () => {
    const problems = []
    // 1. Every non-empty group has its tabs in tabs.query({ groupId }).
    for (const g of await chrome.tabGroups.query({})) {
      const members = await chrome.tabs.query({ groupId: g.id })
      if (members.length === 0) problems.push('group ' + g.id + ' "' + g.title + '": tabs.query({ groupId }) is empty')
    }
    // 2. The anchor sequence on a web tab.
    const tabs = await chrome.tabs.query({})
    const tab = tabs.find((t) => /^https?:/.test(t.url || ''))
    if (!tab) return { problems, skipped: 'no web tab open' }
    try { await chrome.tabs.ungroup([tab.id]) } catch {}
    const { windowId } = await chrome.tabs.get(tab.id)
    const groupId = await chrome.tabs.group({ tabIds: [tab.id], createProperties: { windowId } })
    await chrome.tabGroups.update(groupId, { title: 'check-tab-groups', color: chrome.tabGroups.Color.ORANGE, collapsed: false })
    const got = await chrome.tabs.get(tab.id)
    if (got.groupId !== groupId) problems.push('tabs.get: groupId ' + got.groupId + ', expected ' + groupId)
    const members = await chrome.tabs.query({ groupId })
    if (members.length !== 1 || members[0].id !== tab.id) {
      problems.push('tabs.query({ groupId }) gave ' + JSON.stringify(members.map((t) => t.id)) + ', expected [' + tab.id + ']')
    }
    const g = await chrome.tabGroups.get(groupId)
    if (g.title !== 'check-tab-groups' || g.color !== 'orange' || g.windowId !== windowId) {
      problems.push('tabGroups.get: ' + JSON.stringify(g))
    }
    await chrome.tabs.ungroup([tab.id])
    const after = await chrome.tabs.get(tab.id)
    if (after.groupId !== -1) problems.push('after ungroup: groupId ' + after.groupId)
    return { problems, tabId: tab.id, groupId }
  })()`,
)

console.log(JSON.stringify(result, null, 1))
process.exit(result.problems.length > 0 ? 1 : 0)
