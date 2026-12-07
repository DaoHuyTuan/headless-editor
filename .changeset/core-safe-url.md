---
'@penline/core': minor
'@penline/link': patch
'@penline/image': patch
'@penline/button': patch
---

`safeUrl(url, { schemes, relative?, accept? })`, `urlScheme(url)` and `normalizeUrlScheme(url)` in `@penline/core`: one URL scheme policy read the way browsers read schemes. The link and button `safeHref` and the image `safeSrc` use it instead of their own copies; a URL whose first segment holds a `:` without a valid scheme before it (`java\0script:x`) is now refused instead of being taken as relative.
