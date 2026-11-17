import { safeUrl, urlScheme } from '@penline/core'

const SCHEMES = ['https', 'http', 'blob'] as const
const DATA_IMAGE_RE = /^data:image\/(png|jpeg|gif|webp|avif);base64,/i

/**
 * `src` when it is safe to put in an `<img src>`, else null. Allowed: `https:`, `http:`, `blob:`,
 * base64 `data:image/(png|jpeg|gif|webp|avif)` and relative URLs; everything else (`javascript:`,
 * `vbscript:`, `data:text/html`, `file:`, …) is null. The scheme is read the way browsers do
 * (`safeUrl` from `@penline/core`).
 */
export function safeSrc(src: string): string | null {
  return safeUrl(src, { schemes: SCHEMES, accept: (url, scheme) => scheme === 'data' && DATA_IMAGE_RE.test(url) })
}

/** Whether `src` is a `blob:` URL, its scheme read like `safeSrc` reads it. */
export function isBlobSrc(src: string): boolean {
  return urlScheme(src) === 'blob'
}
