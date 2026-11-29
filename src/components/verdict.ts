import type { FeatureSupport, Level, Verdict } from '../data/support'
import { esc, percent } from '../util/html'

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

/**
 * Badge of a feature's support for a project, telling how much of the targets is concerned:
 * "✗ Missing for 0.3% · 1 version" rather than a plain "Not supported"
 */
export function supportBadge(s: FeatureSupport): string {
  const versions = (n: number) => `${n} version${n > 1 ? 's' : ''}`
  // caniuse gives marginal versions no usage at all: "0%" would read as "not missing", so say "<0.1%"
  const shareOf = (usage: number) => (usage > 0 ? percent(usage, s.targetedUsage) : '<0.1%')
  const unmeasured = (usage: number) => (usage > 0 ? '' : ' (no measured usage)')
  if (s.verdict === 'unsupported') {
    const share = shareOf(s.unsupportedUsage)
    const title = `Not supported by ${versions(s.failing)} of the targets, used by ${share} of the targeted users${unmeasured(s.unsupportedUsage)}`
    return `<span class="badge v-unsupported" title="${esc(title)}">${VERDICT_ICON.unsupported} Missing for ${esc(share)} <small>· ${esc(versions(s.failing))}</small></span>`
  }
  if (s.verdict === 'partial') {
    const share = shareOf(s.partialUsage)
    const title = `Partial or prefixed support in ${versions(s.partialCount)} of the targets, used by ${share} of the targeted users${unmeasured(s.partialUsage)}`
    return `<span class="badge v-partial" title="${esc(title)}">${VERDICT_ICON.partial} Partial for ${esc(share)} <small>· ${esc(versions(s.partialCount))}</small></span>`
  }
  return verdictBadge(s.verdict)
}
