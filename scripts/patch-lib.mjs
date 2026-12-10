// Patches electron-chrome-extensions in node_modules before a build (see src/main/extensions/lib-patches.mts).
// A packaged app can't patch the library at runtime: it sits in app.asar, read-only.
import { readFileSync, writeFileSync } from 'node:fs'
import { patchLibIndexSource, patchPreloadSource } from '../src/main/extensions/lib-patches.mts'

const dir = 'node_modules/electron-chrome-extensions/dist'
const targets = [
  [`${dir}/chrome-extension-api.preload.js`, patchPreloadSource],
  [`${dir}/cjs/index.js`, patchLibIndexSource],
]
let failed = false
for (const [path, patch] of targets) {
  const result = patch(readFileSync(path, 'utf8'))
  if ('drift' in result) {
    console.error(`patch-lib: ${path} — text not found for: ${result.drift.join(', ')}`)
    failed = true
  } else if (result.changed) {
    writeFileSync(path, result.source)
    console.log(`patch-lib: patched ${path}`)
  }
}
if (failed) process.exit(1)
