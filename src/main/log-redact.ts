// Scrubs every argument log.ts writes, so vimperium.log never holds passwords, tokens, cookies,
// form values or query strings. Pure (no electron import): log-redact.test.ts runs it under plain node.
// Callers should still log shapes, not payloads — this is the net under them, not a licence.

const WORDS =
  'password|passwd|passphrase|pwd|secret|token|authorization|auth|cookie|credential|api[-_]?key|access[-_]?key|' +
  'private[-_]?key|totp|cvv|cvc|card[-_]?number|ssn|username|login|email|value|fields|cipher|vault'

const SENSITIVE_KEY = new RegExp(WORDS, 'i')
// `"password":"x"`, also JSON-in-a-string (`\"password\":\"x\"`); the string value runs to the
// quote that a delimiter follows, so a value holding an escaped quote is still taken whole.
const JSON_PAIR = new RegExp(
  `(\\\\*"[\\w-]*(?:${WORDS})[\\w-]*\\\\*"\\s*:\\s*)(\\\\*"[\\s\\S]*?\\\\*"(?=\\s*[,}\\]]|$)|\\[[^\\]]*\\]|\\{[^}]*\\}|[^,}\\]\\s]+)`,
  'gi',
)
const FORM_PAIR = new RegExp(`\\b([\\w-]*(?:${WORDS})[\\w-]*)=([^&\\s;,"\\\\]+)`, 'gi')
const COLON_PAIR = new RegExp(`\\b(${WORDS})(\\s*:\\s+)([^\\s,;"\\\\]+)`, 'gi')
const COOKIE_HEADER = /\b((?:set-)?cookie\s*:\s*)[^\n"\\]+/gi
const AUTH_SCHEME = /\b(Bearer|Basic|Digest|Token)\s+[A-Za-z0-9._~+/=-]{6,}/g
const JWT = /\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*/g
const URL_RE = /\b([a-z][a-z0-9+.-]*:\/\/)([^\s"'<>\\]+)/gi

function redactUrl(_m: string, scheme: string, rest: string): string {
  const authEnd = rest.search(/[/?#]/)
  let authority = authEnd === -1 ? rest : rest.slice(0, authEnd)
  let tail = authEnd === -1 ? '' : rest.slice(authEnd)
  const at = authority.lastIndexOf('@')
  if (at !== -1) authority = '[redacted]@' + authority.slice(at + 1)
  const cut = tail.search(/[?#]/)
  if (cut !== -1) tail = tail.slice(0, cut) + tail[cut] + '[redacted]'
  return scheme + authority + tail
}

export function redactString(s: string): string {
  return s
    .replace(URL_RE, redactUrl)
    .replace(JWT, '[redacted]')
    .replace(AUTH_SCHEME, '$1 [redacted]')
    .replace(COOKIE_HEADER, '$1[redacted]')
    .replace(JSON_PAIR, '$1"[redacted]"')
    .replace(FORM_PAIR, '$1=[redacted]')
    .replace(COLON_PAIR, '$1$2[redacted]')
}

function sizeOf(v: unknown): number {
  if (typeof v === 'string') return v.length
  try {
    return JSON.stringify(v)?.length ?? 0
  } catch {
    return 0
  }
}

export function redactValue(v: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (typeof v === 'string') return redactString(v)
  if (v === null || typeof v !== 'object') return v
  if (v instanceof Error) return redactString(String(v))
  if (seen.has(v)) return '[circular]'
  if (depth > 8) return '[deep]'
  seen.add(v)
  if (Array.isArray(v)) return v.map((x) => redactValue(x, depth + 1, seen))
  const out: Record<string, unknown> = {}
  for (const [k, x] of Object.entries(v)) {
    // Booleans and null say only whether something is there; keep them for debugging.
    out[k] = SENSITIVE_KEY.test(k) && x !== null && x !== undefined && typeof x !== 'boolean'
      ? `[redacted ${sizeOf(x)}]`
      : redactValue(x, depth + 1, seen)
  }
  return out
}

export function formatLogArgs(args: unknown[]): string {
  return args
    .map((a) => {
      const r = redactValue(a)
      return typeof r === 'string' ? r : typeof r === 'undefined' ? 'undefined' : JSON.stringify(r)
    })
    .join(' ')
}
