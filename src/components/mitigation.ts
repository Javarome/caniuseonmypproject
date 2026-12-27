import type { Mitigation } from '../audit/scan'

export const MITIGATION_LABEL: Record<Mitigation['type'], string> = {
  polyfill: 'polyfill',
  guard: 'feature detection',
  graceful: 'degrades gracefully',
  manual: 'handled',
  accepted: 'accepted',
}

/** One-line description of how the code copes with a feature */
export function describeMitigations(mitigations: Mitigation[]): string {
  return mitigations
    .map(m => {
      const where = m.file ? ` (${m.file}${m.line ? `:${m.line}` : ''})` : ''
      switch (m.type) {
        case 'polyfill':
          return `polyfilled by ${m.detail}${where}`
        case 'guard':
          return `feature-detected with ${m.detail}${where}`
        case 'graceful':
          return 'ignored by browsers without support, the page still works'
        case 'manual':
          return 'marked as handled by the code'
        case 'accepted':
          return 'does not work there, which you accepted'
      }
    })
    .join('; ')
}
