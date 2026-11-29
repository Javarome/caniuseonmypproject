import type { FeatureData } from '../data/types'
import { esc } from '../util/html'

/** "Baseline 2023", "Baseline widely available", "Limited availability" for web-features */
export function baselineLabel(f: FeatureData): string | undefined {
  const b = f.baseline
  if (!b) return undefined
  if (b.status === 'high') return `Baseline widely available${b.highDate ? ` since ${b.highDate.slice(0, 4)}` : ''}`
  if (b.status === 'low') return `Baseline ${b.lowDate?.slice(0, 4) ?? ''} (newly available)`.replace('  ', ' ')
  return 'Limited availability'
}

/** Small tags telling where a feature's data comes from */
export function sourceTags(f: FeatureData): string {
  if (f.source !== 'web-features') return ''
  const b = f.baseline?.status
  const cls = b === 'high' ? 'l-y' : b === 'low' ? 'l-a' : 'l-u'
  return ` <span class="src-tag" title="Data from MDN browser-compat-data, via web-features">MDN</span> <span class="src-tag ${cls}" title="${esc(baselineLabel(f))}">${b === 'high' ? 'Baseline' : b === 'low' ? `Baseline ${esc(f.baseline?.lowDate?.slice(0, 4) ?? '')}` : 'Limited'}</span>`
}

/** Where to see the full support table of a feature */
export function fullTableLink(id: string, f: FeatureData): { url: string; label: string } {
  return f.source === 'web-features'
    ? { url: `https://webstatus.dev/features/${encodeURIComponent(id.replace(/^wf-/, ''))}`, label: 'webstatus.dev' }
    : { url: `https://caniuse.com/${encodeURIComponent(id)}`, label: 'caniuse.com' }
}
