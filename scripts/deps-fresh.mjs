// Exits 1 when node_modules doesn't match package-lock.json, so prod-iter runs `npm ci` first.
// prod-iter once built 1.1.348 on a stale Electron 41 while the lockfile said 45.
import { readFileSync } from 'node:fs'

const read = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8')).packages ?? {}
  } catch {
    return null
  }
}

const wanted = read('package-lock.json')
const installed = read('node_modules/.package-lock.json')
if (!wanted) process.exit(0)
if (!installed) {
  console.log('deps-fresh: node_modules is missing')
  process.exit(1)
}

const stale = []
for (const [path, entry] of Object.entries(wanted)) {
  if (path === '' || entry.link) continue
  const have = installed[path]
  // Optional deps for other platforms are never installed.
  if (!have) {
    if (!entry.optional) stale.push(`${path} missing`)
    continue
  }
  if (have.version !== entry.version) stale.push(`${path} ${have.version} -> ${entry.version}`)
}

if (stale.length) {
  console.log(`deps-fresh: ${stale.length} package(s) differ from package-lock.json, e.g.`)
  for (const line of stale.slice(0, 5)) console.log(`  ${line}`)
  process.exit(1)
}
