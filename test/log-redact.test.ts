// Guards vimperium.log against secrets: the scrubber in src/main/log-redact.ts and the log calls that
// used to pass extension payloads through. Run with `npm test` (Node strips the types itself).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { formatLogArgs, redactString } from '../src/main/log-redact.ts'

const SECRET = 'S3cr3t-Pw!x'
const root = fileURLToPath(new URL('..', import.meta.url))
const src = (p: string): string => readFileSync(root + p, 'utf8')

function clean(line: string): void {
  assert.ok(!line.includes(SECRET), `secret leaked: ${line.replaceAll(SECRET, '<SECRET>')}`)
  assert.ok(!line.includes('S3cr3t'), `part of the secret leaked: ${line}`)
}

test('extension message bodies lose their values, keep their shape', () => {
  const autofill = JSON.stringify({
    command: 'autofill_login',
    login: { username: 'me@example.com', password: SECRET },
    fields: [{ value: SECRET }],
  })
  const line = formatLogArgs(['extensions: runtime-event-onMessage', { extId: 'nngceck', info: { msg: autofill } }])
  clean(line)
  assert.ok(!line.includes('me@example.com'))
  assert.match(line, /autofill_login/)
  assert.match(line, /nngceck/)
})

test('sensitive object keys are redacted at any depth; booleans and plain fields stay', () => {
  const line = formatLogArgs(['x', {
    password: SECRET, token: SECRET, hadSecret: true,
    a: { b: [{ Authorization: `Bearer ${SECRET}` }, { cookie: `sid=${SECRET}` }] },
    status: 200, url: 'https://vault.example/api',
  }])
  clean(line)
  assert.match(line, /"hadSecret":true/)
  assert.match(line, /"status":200/)
  assert.match(line, /https:\/\/vault\.example\/api/)
})

test('free text: query strings, userinfo, auth headers, cookies, JWTs, form bodies', () => {
  const cases = [
    `https://ya.ru/search?text=${SECRET}`,
    `open https://site.test/login#token=${SECRET} now`,
    `https://user:${SECRET}@proxy.example:8080/`,
    `Authorization: Bearer ${SECRET}abcdef`,
    `Cookie: sid=${SECRET}; other=1`,
    `jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.S3cr3t-sig`,
    `username=me&password=${SECRET}&remember=1`,
    `password: ${SECRET}`,
    JSON.stringify({ msg: JSON.stringify({ password: SECRET }) }),
    JSON.stringify({ password: `a"b,${SECRET}}` }),
  ]
  for (const c of cases) clean(redactString(c))
  assert.equal(redactString('https://ya.ru/search?text=x'), 'https://ya.ru/search?[redacted]')
})

test('renderer lines and console mirror go through the scrubber', () => {
  const log = src('src/main/log.ts')
  assert.match(log, /renderer:[\s\S]*?redactString\(/)
  assert.match(log, /write\(\.\.\.args\.map\(\(a\) => redactValue\(a\)\)\)/)
  assert.ok(!/JSON\.stringify\(a\)/.test(log), 'log.ts formats args itself again, past the scrubber')
})

test('SW shim summarizes runtime messages by shape only', () => {
  const shim = src('src/main/extensions/sw-shim.ts')
  const m = shim.match(/function summarizeMsg\(m\) \{[\s\S]*?\n    \}/)
  assert.ok(m, 'summarizeMsg not found in sw-shim.ts')
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const summarizeMsg = new Function(`${m[0].replace(/\\\\/g, '\\')}; return summarizeMsg`)() as (x: unknown) => unknown
  const out = JSON.stringify([
    summarizeMsg({ command: 'bgFillForm', password: SECRET, nested: { value: SECRET } }),
    summarizeMsg(SECRET),
    summarizeMsg({ command: SECRET }),
  ])
  clean(out)
  assert.match(out, /bgFillForm/)
})

test('extension console mirror and userscript logs carry no text or code', () => {
  const index = src('src/main/index.ts')
  const call = index.match(/log\.\w+\('ext sw console',[^)]*\)/)
  assert.ok(call, "'ext sw console' log call not found")
  assert.ok(!/\bmsg\b(?!\.length)/.test(call[0]), `extension console text is logged again: ${call[0]}`)
  assert.ok(!/jsHead/.test(index))
  assert.ok(!/codePrefix/.test(src('src/main/extensions/userscripts.ts')))
  assert.ok(!/String\(response\.error\)\.slice/.test(src('src/main/extensions/sw-shim.ts')))
})
