// Text patches to electron-chrome-extensions' files. scripts/patch-lib.mjs applies them to
// node_modules before every build: in a packaged app the library sits in app.asar, which can't
// be written at runtime (chrome.privacy and the permission check silently stayed unpatched).
// index.ts and patch-lib-deps.ts apply them again at startup for a dev node_modules.
// No imports: scripts/patch-lib.mjs loads this file through Node's type stripping. .mts so Node knows it is ESM:
// package.json has no "type", and "type": "module" there would change how main is bundled.

export const PRELOAD_PATCH_MARKER = '// __VIMPERIUM_PRELOAD_PATCH_V7__'
export const LIB_PATCH_MARKER = '// __VIMPERIUM_LIB_PATCH_V2__'
const OLD_PRELOAD_MARKER = /^\/\/ __(VIMPERIUM|NEWBRO)_PRELOAD_PATCH_V[1-6]__\n/
const OLD_LIB_MARKER = /^\/\/ __(VIMPERIUM|NEWBRO)_LIB_PATCH_V1__\n/

// chrome.storage.managed as Chrome has it without enterprise policy: empty and read-only. The
// library (and our polyfills) aliased it to local, so extensions reading policy from it (Claude
// in Chrome) saw their own local data. One JS expression, embedded in the library preload and in
// manager.ts's polyfills; the preload's frame shim has a TS twin (extension-shim.ts), keep in step.
export const MANAGED_STORAGE_AREA_JS = `(function () {
  var READ_ONLY = "This is a read-only store.";
  function read(value) {
    return function () {
      var cb = arguments[arguments.length - 1];
      var v = value();
      if (typeof cb === "function") { Promise.resolve().then(function () { cb(v); }); return; }
      return Promise.resolve(v);
    };
  }
  function deny() {
    var cb = arguments[arguments.length - 1];
    if (typeof cb === "function") { Promise.resolve().then(function () { cb(); }); return; }
    return Promise.reject(new Error(READ_ONLY));
  }
  var listeners = [];
  return {
    get: read(function () { return {}; }),
    getKeys: read(function () { return []; }),
    getBytesInUse: read(function () { return 0; }),
    set: deny, remove: deny, clear: deny,
    onChanged: {
      addListener: function (f) { if (typeof f === "function") listeners.push(f); },
      removeListener: function (f) { var i = listeners.indexOf(f); if (i !== -1) listeners.splice(i, 1); },
      hasListener: function (f) { return listeners.indexOf(f) !== -1; },
      hasListeners: function () { return listeners.length > 0; }
    }
  };
})()`

/** `changed: false` when the file is patched already; `drift` lists the edits whose text wasn't found. */
export type PatchResult = { source: string; changed: boolean } | { drift: string[] }

// The library preload's chrome.privacy ChromeSetting is a stub whose get() never calls back
// (Bitwarden's settings hang on it); the patched class calls main's privacy.* handlers
// (chrome-extensions-bridge.ts).
const OLD_CHROME_SETTING = `      class ChromeSetting {
        constructor() {
          this.onChange = {
            addListener: () => {
            }
          };
        }
        set() {
        }
        get() {
        }
        clear() {
        }
      }`

const NEW_CHROME_SETTING = `      class ChromeSetting {
        constructor(name) {
          this.name = name;
          this.onChange = new ExtensionEvent("privacy." + name + ".onChange");
        }
        get(details, callback) {
          return invokeExtension2("privacy.get")(this.name, details || {}, ...(typeof callback === "function" ? [callback] : []));
        }
        set(details, callback) {
          return invokeExtension2("privacy.set")(this.name, details || {}, ...(typeof callback === "function" ? [callback] : []));
        }
        clear(details, callback) {
          return invokeExtension2("privacy.clear")(this.name, details || {}, ...(typeof callback === "function" ? [callback] : []));
        }
      }`

function patchPreloadChromeSetting(source: string): string | null {
  let out = source
  if (out.includes(OLD_CHROME_SETTING)) out = out.replace(OLD_CHROME_SETTING, NEW_CHROME_SETTING)
  else if (!out.includes('this.onChange = new ExtensionEvent("privacy."')) return null
  // Each setting learns its own name: `passwordSavingEnabled: new ChromeSetting()`.
  return out.replace(/(\w+): new ChromeSetting\(\)/g, '$1: new ChromeSetting("$1")')
}

/** MV3 action.setIcon with imageData (canvas icons, also from a service worker), chrome.privacy
 *  and an empty read-only chrome.storage.managed. */
export function patchPreloadSource(original: string): PatchResult {
  if (original.startsWith(PRELOAD_PATCH_MARKER)) return { source: original, changed: false }
  const source = original.replace(OLD_PRELOAD_MARKER, '')

  // Each patch is idempotent: if the find-string is present, replace it;
  // if it's gone but the replacement's `sentinel` is already present
  // (patch applied by an earlier version's write), treat it as done.
  // Only fail if neither is present (library source drifted).
  const applyPatch = (
    input: string,
    find: string,
    replace: string,
    sentinel: string,
  ): { out: string; ok: boolean } => {
    const idx = input.indexOf(find)
    if (idx >= 0) return { out: input.slice(0, idx) + replace + input.slice(idx + find.length), ok: true }
    if (input.includes(sentinel)) return { out: input, ok: true }
    return { out: input, ok: false }
  }

  // 1) Replace imageData2base64 with a SW-aware async version. OffscreenCanvas
  //    is available in MV3 service worker globals; document is not.
  const oldHelper =
`      function imageData2base64(imageData) {
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        canvas.width = imageData.width;
        canvas.height = imageData.height;
        ctx.putImageData(imageData, 0, 0);
        return canvas.toDataURL();
      }`
  const newHelper =
`      async function imageData2base64(imageData) {
        try {
          if (typeof document !== "undefined" && document.createElement) {
            const c = document.createElement("canvas");
            const cx = c.getContext("2d");
            if (!cx) return null;
            c.width = imageData.width;
            c.height = imageData.height;
            cx.putImageData(imageData, 0, 0);
            return c.toDataURL();
          }
          if (typeof OffscreenCanvas !== "undefined") {
            const oc = new OffscreenCanvas(imageData.width, imageData.height);
            const ox = oc.getContext("2d");
            if (!ox) return null;
            ox.putImageData(imageData, 0, 0);
            const blob = await oc.convertToBlob({ type: "image/png" });
            const buf = await blob.arrayBuffer();
            const bytes = new Uint8Array(buf);
            let bin = "";
            for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
            return "data:image/png;base64," + btoa(bin);
          }
          return null;
        } catch (e) { return null; }
      }`

  // 2) Replace the setIcon serialize block: drop the MV3 strip and await
  //    the now-async helper for both the single-ImageData and the size-keyed
  //    map cases. Using a for-loop instead of Array.reduce so we can await.
  const oldSetIcon =
`          setIcon: invokeExtension2("browserAction.setIcon", {
            serialize: (details) => {
              if (details.imageData) {
                if (manifest.manifest_version === 3) {
                  console.warn(
                    "action.setIcon with imageData is not yet supported by electron-chrome-extensions"
                  );
                  details.imageData = void 0;
                } else if (details.imageData instanceof ImageData) {
                  details.imageData = imageData2base64(details.imageData);
                } else {
                  details.imageData = Object.entries(details.imageData).reduce(
                    (obj, pair) => {
                      obj[pair[0]] = imageData2base64(pair[1]);
                      return obj;
                    },
                    {}
                  );
                }
              }
              return [details];
            }
          }),`
  const newSetIcon =
`          setIcon: invokeExtension2("browserAction.setIcon", {
            serialize: async (details) => {
              if (details.imageData) {
                if (typeof ImageData !== "undefined" && details.imageData instanceof ImageData) {
                  details.imageData = await imageData2base64(details.imageData);
                } else if (typeof details.imageData === "object") {
                  const out = {};
                  const entries = Object.entries(details.imageData);
                  for (const [k, v] of entries) {
                    out[k] = await imageData2base64(v);
                  }
                  details.imageData = out;
                }
              }
              return [details];
            }
          }),`

  // 3) invokeExtension was synchronous through serialize. Make it await so
  //    the async setIcon serialize lands before the IPC.
  const oldInvoke =
`      if (options.serialize) {
        args = options.serialize(...args);
      }`
  const newInvoke =
`      if (options.serialize) {
        args = await Promise.resolve(options.serialize(...args));
      }`

  // NOTE: content-script chrome.storage is NOT fixed here. The library's
  // preload doesn't inject into content-script isolated worlds (verified
  // empirically — no isolated-world injection logs there), so a storage
  // patch in this file can't reach content scripts. That fix lives in the
  // per-extension polyfill prepended to content_scripts (manager.ts
  // CS_STORAGE_POLYFILL_SOURCE) plus the SW-side port handler in
  // sw-shim.ts; chrome-extension:// frames are handled in extension-shim.ts.

  const r1 = applyPatch(source, oldHelper, newHelper, 'OffscreenCanvas')
  const r2 = applyPatch(r1.out, oldSetIcon, newSetIcon, 'const entries = Object.entries(details.imageData)')
  const r3 = applyPatch(r2.out, oldInvoke, newInvoke, 'await Promise.resolve(options.serialize')

  const r4 = patchPreloadChromeSetting(r3.out)
  const r5 = r4 === null ? { out: '', ok: false } : applyPatch(
    r4,
    '              managed: local,',
    `              managed: ${MANAGED_STORAGE_AREA_JS},`,
    '"This is a read-only store."',
  )
  const drift = [
    ...(r1.ok ? [] : ['imageData2base64']),
    ...(r2.ok ? [] : ['setIcon']),
    ...(r3.ok ? [] : ['invokeExtension serialize']),
    ...(r4 !== null ? [] : ['chrome.privacy ChromeSetting']),
    ...(r5.ok ? [] : ['storage.managed']),
  ]
  if (drift.length > 0 || r4 === null) return { drift }
  return { source: PRELOAD_PATCH_MARKER + '\n' + r5.out, changed: true }
}

// TabsAPI.query ignores currentWindow / lastFocusedWindow, so { active: true, currentWindow: true }
// returned the active tab of every window. Bitwarden fills only if the first of them is the tab
// the click came from, and silently didn't. From a worker both mean the last focused window.
const OLD_QUERY_HEAD = `  query(event, info = {}) {
    const isSet = (value) => typeof value !== "undefined";`
const NEW_QUERY_HEAD = `  query(event, info = {}) {
    const isSet = (value) => typeof value !== "undefined";
    const inCurrent = info.currentWindow ?? info.lastFocusedWindow;
    if (inCurrent === true && !isSet(info.windowId)) info = { ...info, windowId: _TabsAPI.WINDOW_ID_CURRENT };`
const OLD_QUERY_TAIL = `    return filteredTabs;
  }
  reload(event, arg1, arg2) {`
const NEW_QUERY_TAIL = `    if (inCurrent === false) return filteredTabs.filter((tab) => tab.windowId !== this.ctx.store.lastFocusedWindowId);
    return filteredTabs;
  }
  reload(event, arg1, arg2) {`

/** PermissionsAPI.request throws for a permission or origin the manifest doesn't declare, but
 *  patchManifest strips some from optional_permissions (Browsec's Health Check, Bitwarden's
 *  'privacy'). The store grants every request anyway, so the throws go. Plus TabsAPI.query above. */
export function patchLibIndexSource(original: string): PatchResult {
  if (original.startsWith(LIB_PATCH_MARKER)) return { source: original, changed: false }
  let source = original.replace(OLD_LIB_MARKER, '')
  source = source
    .replace('throw new Error("Permissions request includes undeclared permission");', '/* permission allow-list disabled by Vimperium */')
    .replace('throw new Error("Permissions request includes undeclared origin");', '/* origin allow-list disabled by Vimperium */')
  const drift: string[] = []
  if (!source.includes('/* permission allow-list disabled by Vimperium */')) drift.push('PermissionsAPI.request throws')
  if (source.includes(OLD_QUERY_HEAD) && source.includes(OLD_QUERY_TAIL)) {
    source = source.replace(OLD_QUERY_HEAD, NEW_QUERY_HEAD).replace(OLD_QUERY_TAIL, NEW_QUERY_TAIL)
  } else {
    drift.push('TabsAPI.query currentWindow')
  }
  if (drift.length > 0) return { drift }
  return { source: LIB_PATCH_MARKER + '\n' + source, changed: true }
}
