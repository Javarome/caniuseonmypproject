import { describe, expect, it } from 'vitest'
import { testDb } from '../test-db'
import { computeReality, workingQuery } from '../audit/reality'
import { resolveQuery } from './targets'
import { cssKeyOf, polyfillDirectory, solutionsFor } from './solutions'

const db = testDb()
const directory = polyfillDirectory({ 'es.array.find-last': {}, 'es.array.find-last-index': {}, 'web.structured-clone': {} }, [
  { id: 'all-property', docs: { mdn: 'https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/all' }, polyfills: [{ type: 'PostCSS Plugin', link: 'https://github.com/x/postcss-initial' }] },
])
const solve = (id: string) => solutionsFor(id, db.features[id]!, directory)

describe('solutions', () => {
  it('maps MDN pages to browser-compat-data keys', () => {
    expect(cssKeyOf('https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Selectors/:any-link')).toBe('css.selectors.any-link')
    expect(cssKeyOf('https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Values/color_value/color-mix')).toBe('css.types.color-mix')
    expect(cssKeyOf('https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Containment')).toBeUndefined()
  })
  it('merges the directories', () => {
    expect(solve('dialog').filter(s => s.type === 'polyfill').map(s => s.label)).toEqual(['dialog-polyfill'])
    expect(solve('wf-array-findlast')[0]).toMatchObject({ type: 'polyfill', source: 'core-js' })
    expect(solve('css-all')[0]).toMatchObject({ type: 'build', label: 'postcss-initial' })
    expect(solve('css-anchor-positioning').some(s => s.source === 'caniuse')).toBe(true)
  })
  it('compiles syntax, except what cannot be', () => {
    expect(solutionsFor('arrow-functions', db.features['arrow-functions']!, directory, 'syntax')[0]!.type).toBe('build')
    expect(solve('js-regexp-lookbehind').map(s => s.type)).toEqual(['alternative'])
  })
  it('never suggests polyfill.io', () => {
    for (const id of Object.keys(db.features)) for (const s of solve(id)) expect(s.url ?? '').not.toContain('polyfill.io')
  })
})

describe('where the code works', () => {
  it('builds a query resolving to working versions only', () => {
    const features = ['dialog', 'css-nesting', 'wf-array-findlast']
    const query = workingQuery(db, computeReality(db, features, []))
    expect(query).toContain('chrome >= 112')
    const { targets, error } = resolveQuery(query)
    expect(error).toBeUndefined()
    const reality = computeReality(db, features, targets)
    expect(targets.length).toBeGreaterThan(20)
    expect(reality.agents.flatMap(a => a.broken)).toEqual([])
  })
  it('leaves out browsers without data', () => {
    const reality = computeReality(db, ['wf-array-findlast'], [])
    expect(workingQuery(db, reality)).not.toContain('and_uc')
    expect(reality.unverifiedUsage).toBeGreaterThan(0)
  })
})
