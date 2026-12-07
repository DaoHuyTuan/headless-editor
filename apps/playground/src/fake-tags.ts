import type { TagItem } from '@penline/tag'

export const TAGS: readonly TagItem[] = [
  { id: 't-bug', label: 'bug', color: 'red' },
  { id: 't-build', label: 'build', color: 'orange' },
  { id: 't-design', label: 'design', color: 'purple' },
  { id: 't-docs', label: 'docs', color: 'blue' },
  { id: 't-done', label: 'done', color: 'green' },
  { id: 't-idea', label: 'idea', color: '#0e7490' },
]

const DELAY_MS = 100

/** Labels created through "Create #…", in order (dev only; read by the e2e tests). */
export const createdTags: string[] = []

/** A stand-in for a tag search: the tags (known or created) whose label starts with `query`, after 100 ms. */
export function fetchTags(query: string): Promise<TagItem[]> {
  const q = query.toLowerCase()
  const all = [...TAGS, ...createdTags.map((label) => ({ label }))]
  return new Promise((resolve) => setTimeout(() => resolve(all.filter((t) => t.label.toLowerCase().startsWith(q))), DELAY_MS))
}

/** Remembers a created tag, so later searches offer it. */
export function onCreateTag(label: string): void {
  createdTags.push(label)
  if (import.meta.env.DEV) window.createdTags = createdTags
}
