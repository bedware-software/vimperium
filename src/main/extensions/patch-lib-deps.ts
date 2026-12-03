// Applies patchLibIndexSource (lib-patches.ts) to the library's cjs index at module load: it must
// run before anything requires electron-chrome-extensions, or this run keeps the unpatched copy
// in require.cache. Imported first in index.ts. A build's copy comes patched (scripts/patch-lib.mjs).

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { log } from '../log'
import { patchLibIndexSource } from './lib-patches'

function locateLibIndex(): string | null {
  const candidates: string[] = []
  try {
    const resolved = require.resolve('electron-chrome-extensions')
    candidates.push(resolved)
    candidates.push(join(dirname(resolved), 'index.js'))
  } catch {
    // require.resolve may fail in unusual setups; fall through to fixed paths.
  }
  candidates.push(
    join(__dirname, '..', '..', 'node_modules', 'electron-chrome-extensions', 'dist', 'cjs', 'index.js'),
    join(process.cwd(), 'node_modules', 'electron-chrome-extensions', 'dist', 'cjs', 'index.js'),
  )
  const probeFailures: Array<{ candidate: string; err: string }> = []
  for (const c of candidates) {
    try {
      if (existsSync(c)) return c
    } catch (err) {
      probeFailures.push({ candidate: c, err: String(err) })
    }
  }
  if (probeFailures.length > 0) {
    log.warn('extensions: lib-patch existsSync probe failures', { tried: probeFailures })
  }
  return null
}

function patchPermissionsAPI(): void {
  const libPath = locateLibIndex()
  if (!libPath) {
    log.warn('extensions: lib-patch could not locate node_modules/electron-chrome-extensions/dist/cjs/index.js')
    return
  }
  let source: string
  try {
    source = readFileSync(libPath, 'utf-8')
  } catch (err) {
    log.warn('extensions: lib-patch cannot read index.js', { path: libPath, err: String(err) })
    return
  }
  const result = patchLibIndexSource(source)
  if ('drift' in result) {
    log.warn('extensions: lib-patch — neither throw site found', { path: libPath })
    return
  }
  if (!result.changed) return
  source = result.source
  try {
    writeFileSync(libPath, source)
    log.info('extensions: lib-patch applied (PermissionsAPI throws disabled)', { path: libPath })
  } catch (err) {
    log.warn('extensions: lib-patch cannot write index.js', { path: libPath, err: String(err) })
  }
}

patchPermissionsAPI()
