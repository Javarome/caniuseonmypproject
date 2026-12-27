import type { Occurrence } from '../audit/scan'
import { store } from '../state/store'
import { esc } from '../util/html'

/** What the audit found about a feature, unless it is only in the inventory because the user added it */
export function findingOf(id: string) {
  const origin = store.origin(id)
  return origin && origin !== 'manual' ? store.project.audit?.findings.find(f => f.feature === id) : undefined
}

/** "file:line", linked to the code when it is online */
export function occurrenceLink({ file, line, package: pkg, url }: Occurrence): string {
  const loc = `${file}:${line}`
  const base = store.project.audit?.blobUrl
  const href = pkg ? url : base && `${base}${file.split('/').map(encodeURIComponent).join('/')}#L${line}`
  return href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(loc)}</a>` : `<code>${esc(loc)}</code>`
}

/** Where a feature was first found, and how many other occurrences its page tells about */
export function whereFound(id: string, finding = findingOf(id)): string {
  const first = finding?.occurrences[0]
  if (!first) return ''
  const more = finding.count - 1
  return `${occurrenceLink(first)}${more > 0 ? ` <a class="muted" href="#/feature/${esc(id)}/code" title="See where">+${more.toLocaleString()} more</a>` : ''}`
}

/** Plain text version, for tooltips */
export function whereFoundText(id: string): string {
  const finding = findingOf(id)
  const first = finding?.occurrences[0]
  return first ? `Found in ${first.file}:${first.line}${finding.count > 1 ? ` and ${(finding.count - 1).toLocaleString()} more` : ''}` : ''
}
