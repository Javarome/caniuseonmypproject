import { describe, expect, it } from 'vitest'
import type { FeatureSupport } from '../data/support'
import { supportBadge } from './verdict'

const support = (changes: Partial<FeatureSupport>): FeatureSupport => ({
  id: 'x',
  verdict: 'unsupported',
  agents: [],
  targetedUsage: 80,
  supportedUsage: 79,
  failing: 1,
  unsupportedUsage: 1,
  partialCount: 0,
  partialUsage: 0,
  ...changes,
})

describe('supportBadge', () => {
  it('tells the share of targeted users missing support', () => {
    expect(supportBadge(support({}))).toContain('Missing for 1.3%')
    expect(supportBadge(support({}))).toContain('1 version')
  })
  it('says "<0.1%", not "0%", for versions without measured usage', () => {
    const html = supportBadge(support({ unsupportedUsage: 0, failing: 2 }))
    expect(html).toContain('Missing for &lt;0.1%')
    expect(html).toContain('2 versions')
    expect(html).toContain('no measured usage')
  })
  it('handles partial support the same way', () => {
    expect(supportBadge(support({ verdict: 'partial', failing: 0, unsupportedUsage: 0, partialCount: 1, partialUsage: 0 }))).toContain('Partial for &lt;0.1%')
  })
})
