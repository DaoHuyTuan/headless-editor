/**
 * URL scheme policy: one place for the checks a plugin makes before putting a URL from the document
 * (or a paste) into an `href` or `src`. Schemes are read the way browsers read them.
 */

const SCHEME_RE = /^([a-z][a-z0-9+.-]*):/i
/** The first segment of a URL: up to the first `/`, `\`, `?` or `#`. */
const FIRST_SEGMENT_RE = /^[^/\\?#]*/

/**
 * `url` as browsers read its scheme: leading and trailing C0 controls and spaces stripped, tabs and
 * newlines (CR, LF) removed anywhere.
 */
export function normalizeUrlScheme(url: string): string {
  // eslint-disable-next-line no-control-regex
  return url.replace(/^[\u0000- ]+|[\u0000- ]+$/g, '').replace(/[\t\n\r]/g, '')
}

/** The lowercased scheme of `url` (read after `normalizeUrlScheme`), or null for a URL without one (relative). */
export function urlScheme(url: string): string | null {
  return SCHEME_RE.exec(normalizeUrlScheme(url))?.[1]?.toLowerCase() ?? null
}

export interface SafeUrlOptions {
  /** The allowed schemes, without the colon (`['http', 'https']`); matched case-insensitively. */
  schemes: readonly string[]
  /** Whether URLs without a scheme (`/a`, `a.html`, `#x`, `?q`, `//host`) are allowed. Default true. */
  relative?: boolean
  /**
   * Allows a URL whose scheme is not in `schemes`: gets the normalized URL and its lowercased scheme
   * (e.g. only base64 `data:image/…`).
   */
  accept?: (normalized: string, scheme: string) => boolean
}

/**
 * `url`, unchanged, when the policy allows it, else null. The scheme is read the way browsers do
 * (`normalizeUrlScheme`), so `' JavaScript:'` and `'java\tscript:'` are `javascript:`. Null for:
 * a non-string or an empty URL (after normalizing); a scheme neither in `schemes` nor accepted by
 * `accept`; a URL without a scheme when `relative` is false; and a URL whose first segment holds a
 * `:` without a valid scheme before it (`java\0script:`, `&#106;avascript:`), which is no valid
 * relative URL either (RFC 3986 §4.2). Scheme-relative URLs (`//host`, `\\host`) count as relative.
 */
export function safeUrl(url: string, options: SafeUrlOptions): string | null {
  if (typeof url !== 'string') return null
  const normalized = normalizeUrlScheme(url)
  if (normalized === '') return null
  const scheme = SCHEME_RE.exec(normalized)?.[1]?.toLowerCase()
  if (scheme === undefined) {
    if (FIRST_SEGMENT_RE.exec(normalized)![0].includes(':')) return null
    return options.relative === false ? null : url
  }
  if (options.schemes.some((s) => s.toLowerCase() === scheme)) return url
  return options.accept?.(normalized, scheme) ? url : null
}
