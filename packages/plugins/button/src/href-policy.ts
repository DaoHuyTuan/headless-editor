import { safeUrl } from '@penline/core'

const SCHEMES = ['https', 'http', 'mailto', 'tel'] as const

/**
 * `href` when it is safe to put in an `<a href>`, else null. Allowed: `https:`, `http:`, `mailto:`,
 * `tel:` and relative URLs (`/path`, `#anchor`, `?q`, `page.html`); everything else (`javascript:`,
 * `vbscript:`, `data:`, `file:`, ...) and the empty string are null. The scheme is read the way
 * browsers do (`safeUrl` from `@penline/core`).
 */
export function safeHref(href: string): string | null {
  return safeUrl(href, { schemes: SCHEMES })
}
