// Proxy bypass lists, shared by main (what Chromium gets) and Settings (what is saved).

/** Drops `<-loopback>` from a Chromium bypass list. That token does the opposite of what it reads
 *  like: it removes Chromium's built-in bypass and sends localhost / 127.0.0.1 through the proxy.
 *  Loopback must stay direct here: the SW shim's RPC server (sw-rpc-server.ts) lives on 127.0.0.1,
 *  and a filtering proxy in front of a local dev server breaks it. */
export function withoutLoopbackOverride(rules: string | undefined | null): string {
  return String(rules ?? '')
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter((s) => s && s.toLowerCase() !== '<-loopback>')
    .join(';')
}
