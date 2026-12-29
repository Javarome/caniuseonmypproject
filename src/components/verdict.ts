import type { FeatureSupport, Level } from '../data/support'
import type { Status } from '../state/store'
import { esc, percent } from '../util/html'

export const VERDICT_LABEL: Record<Status, string> = {
  supported: 'Supported',
  acknowledged: 'Acknowledged',
  partial: 'Partial',
  unsupported: 'Not supported',
  unknown: 'Unknown',
}

export const VERDICT_ICON: Record<Status, string> = {
  supported: '✓',
  acknowledged: '☑',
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

/** Class and label of a support level; gaps that the user acknowledged are not shown as problems */
export function levelDisplay(level: Level, acknowledged: boolean): { css: string; label: string } {
  return acknowledged && (level === 'n' || level === 'a') ? { css: 'l-k', label: 'Acknowledged' } : { css: `l-${level}`, label: LEVEL_LABEL[level] }
}

export function verdictBadge(verdict: Status, extra = ''): string {
  return `<span class="badge v-${verdict}">${VERDICT_ICON[verdict]} ${esc(VERDICT_LABEL[verdict])}${extra ? ` <small>${esc(extra)}</small>` : ''}</span>`
}

/**
 * Style filling a chip like a gauge of the targeted users: supported in green, then unknown in gray,
 * partial in orange and unsupported in red, or both in dark green once acknowledged. Any gap is at least 1px wide.
 */
export function supportFill(s: FeatureSupport, acknowledged = false): string {
  const share = (usage: number) => `${(s.targetedUsage ? (usage / s.targetedUsage) * 100 : 0).toFixed(2)}%`
  const unknown = s.targetedUsage - s.supportedUsage - s.partialUsage - s.unsupportedUsage
  // Thin gaps need a vivid color to be seen, larger ones a soft color to read the text over them
  const color = (gap: 'n' | 'a', usage: number) => {
    const level = acknowledged ? 'k' : gap
    return usage < s.targetedUsage * 0.03 ? `var(--${level})` : `var(--${level}-fill)`
  }
  // From the right
  const parts: [color: string, width: string][] = []
  if (s.failing) parts.push([color('n', s.unsupportedUsage), `max(1px, ${share(s.unsupportedUsage)})`])
  if (s.partialCount) parts.push([color('a', s.partialUsage), `max(1px, ${share(s.partialUsage)})`])
  if (unknown > 1e-6) parts.push(['var(--u-soft)', share(unknown)])
  parts.push(['var(--y-fill)', '100%'])
  let from = '0px'
  const stops = parts.map(([color, width]) => {
    const to = `${from} + ${width}`
    const stop = `${color} calc(${from}) calc(${to})`
    from = to
    return stop
  })
  return `--fill: linear-gradient(to left, ${stops.join(', ')})`
}

/** Shares of the targeted users by level of support, as text */
export function supportShares(s: FeatureSupport, acknowledged = false): string {
  const share = (usage: number) => (usage > 0 ? percent(usage, s.targetedUsage) : '<0.1%')
  return [
    `Supported for ${percent(s.supportedUsage, s.targetedUsage)}`,
    s.partialCount ? `partial for ${share(s.partialUsage)}` : '',
    s.failing ? `missing for ${share(s.unsupportedUsage)}` : '',
  ].filter(Boolean).join(', ') + ` of the targeted users${acknowledged ? ', which you acknowledged' : ''}`
}

/**
 * Badge of a feature's support for a project, telling how much of the targets is concerned:
 * "Missing for 0.3% · 1 version" rather than a plain "Not supported"
 */
export function supportBadge(s: FeatureSupport, acknowledged = false): string {
  const versions = (n: number) => `${n} version${n > 1 ? 's' : ''}`
  // caniuse gives marginal versions no usage at all: "0%" would read as "not missing", so say "<0.1%"
  const shareOf = (usage: number) => (usage > 0 ? percent(usage, s.targetedUsage) : '<0.1%')
  const unmeasured = (usage: number) => (usage > 0 ? '' : ' (no measured usage)')
  const note = acknowledged ? ', which you acknowledged' : ''
  if (s.verdict === 'unsupported') {
    const share = shareOf(s.unsupportedUsage)
    const title = `Not supported by ${versions(s.failing)} of the targets, used by ${share} of the targeted users${unmeasured(s.unsupportedUsage)}${note}`
    return `<span class="badge fill" style="${supportFill(s, acknowledged)}" title="${esc(title)}">${acknowledged ? 'Acknowledged' : 'Missing'} for ${esc(share)} <small>· ${esc(versions(s.failing))}</small></span>`
  }
  if (s.verdict === 'partial') {
    const share = shareOf(s.partialUsage)
    const title = `Partial or prefixed support in ${versions(s.partialCount)} of the targets, used by ${share} of the targeted users${unmeasured(s.partialUsage)}${note}`
    return `<span class="badge fill" style="${supportFill(s, acknowledged)}" title="${esc(title)}">${acknowledged ? 'Acknowledged' : 'Partial'} for ${esc(share)} <small>· ${esc(versions(s.partialCount))}</small></span>`
  }
  return verdictBadge(s.verdict)
}
