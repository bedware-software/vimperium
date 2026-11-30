// Text patch for the library preload's chrome.privacy: its ChromeSetting is
// a stub whose get() never calls back (Bitwarden's settings hang on it).
// The patched class calls main's privacy.* handlers (chrome-extensions-bridge.ts).
// Kept free of electron imports so it can be run on node_modules with tsx.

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

/** The patched source, or null when the library's text drifted. Idempotent. */
export function patchPreloadChromeSetting(source: string): string | null {
  let out = source
  if (out.includes(OLD_CHROME_SETTING)) out = out.replace(OLD_CHROME_SETTING, NEW_CHROME_SETTING)
  else if (!out.includes('this.onChange = new ExtensionEvent("privacy."')) return null
  // Each setting learns its own name: `passwordSavingEnabled: new ChromeSetting()`.
  return out.replace(/(\w+): new ChromeSetting\(\)/g, '$1: new ChromeSetting("$1")')
}
