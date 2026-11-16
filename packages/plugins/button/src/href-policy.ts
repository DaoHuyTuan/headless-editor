const SCHEME_RE = /^([a-z][a-z0-9+.-]*):/i

/**
 * `href` when it is safe to put in an `<a href>`, else null. Allowed: `https:`, `http:`, `mailto:`,
 * `tel:` and relative URLs (`/path`, `#anchor`, `?q`, `page.html`); everything else (`javascript:`,
 * `vbscript:`, `data:`, `file:`, ...) and the empty string are null. The scheme is read the way
 * browsers do: after stripping leading/trailing C0 controls and spaces and removing tabs and newlines
 * anywhere.
 */
export function safeHref(href: string): string | null {
  // eslint-disable-next-line no-control-regex
  const url = href.replace(/^[\u0000- ]+|[\u0000- ]+$/g, '').replace(/[\t\n\r]/g, '')
  if (url === '') return null
  const scheme = SCHEME_RE.exec(url)?.[1]?.toLowerCase()
  if (scheme === undefined) return href
  return scheme === 'https' || scheme === 'http' || scheme === 'mailto' || scheme === 'tel' ? href : null
}
