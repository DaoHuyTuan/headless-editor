import { describe, expect, it } from 'vitest'
import { normalizeUrlScheme, safeUrl, urlScheme } from '../src/index'

const DATA_IMAGE_RE = /^data:image\/(png|jpeg|gif|webp|avif);base64,/i
const href = (url: string) => safeUrl(url, { schemes: ['http', 'https', 'mailto', 'tel'] })
const src = (url: string) =>
  safeUrl(url, { schemes: ['http', 'https', 'blob'], accept: (normalized, scheme) => scheme === 'data' && DATA_IMAGE_RE.test(normalized) })

describe('normalizeUrlScheme', () => {
  it('strips leading/trailing C0 controls and spaces, and removes tabs and newlines anywhere', () => {
    expect(normalizeUrlScheme(' \u0001java\tscr\nipt:x\r\u001f ')).toBe('javascript:x')
    expect(normalizeUrlScheme('a b')).toBe('a b')
  })
})

describe('urlScheme', () => {
  it.each([
    ['https://x', 'https'],
    ['HTTPS://x', 'https'],
    [' JavaScript:x', 'javascript'],
    ['java\nscript:x', 'javascript'],
    ['web+app:x', 'web+app'],
    ['/a', null],
    ['a.html', null],
    ['//host/a', null],
    ['./a?x=1:2', null],
    ['1abc:x', null],
    ['', null],
  ])('%j → %j', (url, scheme) => {
    expect(urlScheme(url)).toBe(scheme)
  })
})

describe('safeUrl: an href policy (http, https, mailto, tel)', () => {
  it.each([
    ['https://a.com', true],
    ['http://a.com/x?y#z', true],
    ['HTTPS://a.com', true],
    ['mailto:a@b.c', true],
    ['tel:+123', true],
    ['/relative/path', true],
    ['page.html', true],
    ['#anchor', true],
    ['?q=1', true],
    ['//host/a', true],
    ['\\\\host\\a', true],
    ['javascript:alert(1)', false],
    ['JaVaScRiPt:alert(1)', false],
    [' JavaScript:alert(1)', false],
    [' \tjava\nscript:alert(1)', false],
    ['java\u0000script:alert(1)', false],
    ['\u0001javascript:alert(1)', false],
    ['data:text/html,<b>x</b>', false],
    ['vbscript:x', false],
    ['VBSCRIPT:x', false],
    ['file:///etc/passwd', false],
    ['', false],
    ['   ', false],
  ])('%j → %s', (url, ok) => {
    expect(href(url) !== null).toBe(ok)
  })

  it('returns the url unchanged when allowed', () => {
    expect(href(' https://a.com ')).toBe(' https://a.com ')
  })

  it('reads a character reference literally: `&#106;avascript:` is the relative path `&` with a fragment', () => {
    // Attribute values are set through the DOM and escaped by getHTML (`&amp;`), never decoded.
    expect(urlScheme('&#106;avascript:alert(1)')).toBeNull()
    expect(href('&#106;avascript:alert(1)')).toBe('&#106;avascript:alert(1)')
    // Without the `#`, the colon sits in the first segment with no valid scheme before it.
    expect(href('&106;avascript:alert(1)')).toBeNull()
  })
})

describe('safeUrl: an image src policy (http, https, blob, base64 data:image)', () => {
  it.each([
    ['https://x/a.png', true],
    ['http://x/a.png', true],
    ['HTTPS://x/a.png', true],
    ['blob:https://x/123', true],
    ['data:image/png;base64,AAAA', true],
    ['DATA:image/jpeg;base64,AAAA', true],
    ['data:image/gif;base64,AAAA', true],
    ['data:image/webp;base64,AAAA', true],
    ['data:image/avif;base64,AAAA', true],
    ['/img/a.png', true],
    ['img/a.png', true],
    ['./a.png?x=1:2', true],
    ['javascript:alert(1)', false],
    ['JavaScript:alert(1)', false],
    [' javascript:alert(1)', false],
    ['java\tscript:alert(1)', false],
    ['data:text/html;base64,AAAA', false],
    ['data:image/svg+xml;base64,AAAA', false],
    ['data:image/png,AAAA', false],
    ['vbscript:msgbox(1)', false],
    ['file:///etc/passwd', false],
    ['', false],
  ])('%j → %s', (url, ok) => {
    expect(src(url) !== null).toBe(ok)
  })

  it('accept gets the normalized url and the lowercased scheme', () => {
    const seen: [string, string][] = []
    safeUrl(' Data:x\n', { schemes: [], accept: (n, s) => (seen.push([n, s]), false) })
    expect(seen).toEqual([['Data:x', 'data']])
  })
})

describe('safeUrl options', () => {
  it('relative: false refuses URLs without a scheme', () => {
    expect(safeUrl('/a', { schemes: ['https'], relative: false })).toBeNull()
    expect(safeUrl('//host', { schemes: ['https'], relative: false })).toBeNull()
    expect(safeUrl('https://a', { schemes: ['https'], relative: false })).toBe('https://a')
  })

  it('schemes are matched case-insensitively', () => {
    expect(safeUrl('HTTPS://a', { schemes: ['HTTPS'] })).toBe('HTTPS://a')
    expect(safeUrl('https://a', { schemes: ['Https'] })).toBe('https://a')
  })

  it('a non-string is null', () => {
    expect(safeUrl(undefined as unknown as string, { schemes: ['https'] })).toBeNull()
  })
})
