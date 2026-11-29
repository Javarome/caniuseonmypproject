import type { CaniuseDb } from './types'

/** Feature ids matching a free-text search, best matches first */
export function searchFeatures(db: CaniuseDb, text: string): string[] {
  const ids = Object.keys(db.features)
  const terms = text.toLowerCase().trim().split(/\s+/).filter(Boolean)
  if (!terms.length) return ids.sort((a, b) => db.features[a]!.title.localeCompare(db.features[b]!.title))
  const scored: [string, number][] = []
  for (const id of ids) {
    const f = db.features[id]!
    const title = f.title.toLowerCase()
    const haystack = `${id} ${title} ${f.keywords} ${f.categories.join(' ')}`.toLowerCase()
    const description = f.description.toLowerCase()
    let score = 0
    let all = true
    for (const t of terms) {
      if (id === t) score += 100
      if (title.startsWith(t)) score += 20
      if (title.includes(t)) score += 10
      else if (haystack.includes(t)) score += 5
      else if (description.includes(t)) score += 1
      else {
        all = false
        break
      }
    }
    if (all) scored.push([id, score])
  }
  return scored
    .sort((a, b) => b[1] - a[1] || db.features[a[0]]!.title.localeCompare(db.features[b[0]]!.title))
    .map(([id]) => id)
}
