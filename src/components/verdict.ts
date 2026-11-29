import type { Level, Verdict } from '../data/support'
import { esc } from '../util/html'

export const VERDICT_LABEL: Record<Verdict, string> = {
  supported: 'Supported',
  partial: 'Partial',
  unsupported: 'Not supported',
  unknown: 'Unknown',
}

export const VERDICT_ICON: Record<Verdict, string> = {
  supported: '✓',
  partial: '◐',
  unsupported: '✗',
  unknown: '?',
}

export const LEVEL_LABEL: Record<Level, string> = {
  y: 'Supported',
  a: 'Partial support',
  n: 'Not supported',
  u: 'Support unknown',
}

export function verdictBadge(verdict: Verdict, extra = ''): string {
  return `<span class="badge v-${verdict}">${VERDICT_ICON[verdict]} ${esc(VERDICT_LABEL[verdict])}${extra ? ` <small>${esc(extra)}</small>` : ''}</span>`
}
