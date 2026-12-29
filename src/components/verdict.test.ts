import { describe, expect, it } from 'vitest'
import type { FeatureSupport } from '../data/support'
import { supportBadge, supportFill } from './verdict'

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

describe('supportFill', () => {
  it('fills chips from supported to missing, with gaps of 1px at least', () => {
    expect(supportFill(support({}))).toBe('--fill: linear-gradient(to left, var(--n) calc(0px) calc(0px + max(1px, 1.25%)), var(--y-fill) calc(0px + max(1px, 1.25%)) calc(0px + max(1px, 1.25%) + 100%))')
    expect(supportFill(support({ unsupportedUsage: 0 }))).toContain('max(1px, 0.00%)')
    expect(supportFill(support({ supportedUsage: 0, unsupportedUsage: 40, partialCount: 1, partialUsage: 40 }))).toMatch(/--n-fill.*50.00%.*--a-fill.*50.00%/)
  })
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
  it('shows acknowledged gaps in another color', () => {
    const html = supportBadge(support({}), true)
    expect(html).toContain('Acknowledged for 1.3%')
    expect(html).toContain('var(--k)')
    expect(html).not.toContain('var(--n)')
    expect(supportBadge(support({ verdict: 'supported', failing: 0 }), true)).toContain('Supported')
  })
  it('handles partial support the same way', () => {
    expect(supportBadge(support({ verdict: 'partial', failing: 0, unsupportedUsage: 0, partialCount: 1, partialUsage: 0 }))).toContain('Partial for &lt;0.1%')
  })
})
