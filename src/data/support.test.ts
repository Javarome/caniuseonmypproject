import { describe, expect, it } from 'vitest'
import { testDb } from '../test-db'
import { byMissingShare, featureSupport, parseFlags, rawFlagsAt, supportedSince, type FeatureSupport } from './support'
import { extractQuery, formatVersions, groupTargets, resolveQuery } from './targets'
import { searchFeatures } from './search'
import type { CaniuseDb } from './types'

const db: CaniuseDb = testDb()

describe('parseFlags', () => {
  it('reads level, prefix and notes', () => {
    expect(parseFlags('a x #1 #3')).toMatchObject({ level: 'a', prefix: true, notes: ['1', '3'] })
    expect(parseFlags('y')).toMatchObject({ level: 'y', prefix: false })
  })
  it('treats polyfill-only and disabled-by-default as unsupported', () => {
    expect(parseFlags('p')).toMatchObject({ level: 'n', polyfill: true })
    expect(parseFlags('n d #2')).toMatchObject({ level: 'n', disabled: true })
    expect(parseFlags('y d')).toMatchObject({ level: 'n', disabled: true })
  })
})

describe('rawFlagsAt', () => {
  const runs: [number, string][] = [[0, 'n'], [3, 'a x'], [5, 'y']]
  it('finds the run covering an index', () => {
    expect(rawFlagsAt(runs, 0)).toBe('n')
    expect(rawFlagsAt(runs, 4)).toBe('a x')
    expect(rawFlagsAt(runs, 99)).toBe('y')
    expect(rawFlagsAt(runs, -1)).toBe('u')
  })
})

describe('featureSupport', () => {
  it('flexbox is supported by modern browsers', () => {
    const { targets } = resolveQuery('last 2 chrome versions, last 2 firefox versions, last 2 safari versions')
    const s = featureSupport(db, 'flexbox', targets)
    expect(s.verdict).toBe('supported')
    expect(s.failing).toBe(0)
  })
  it('flexbox is not supported by IE 9', () => {
    const s = featureSupport(db, 'flexbox', [{ agent: 'ie', version: '9' }, { agent: 'chrome', version: '120' }])
    expect(s.verdict).toBe('unsupported')
    expect(s.failing).toBe(1)
    expect(s.agents.find(a => a.agent === 'ie')!.level).toBe('n')
  })
  it('measures how much of the targets is not supported', () => {
    const s = featureSupport(db, 'flexbox', [{ agent: 'ie', version: '9' }, { agent: 'chrome', version: '120' }])
    const ie9 = db.agents.ie!.usage[db.agents.ie!.versions.indexOf('9')]!
    expect(s.unsupportedUsage).toBe(ie9)
    expect(s.partialCount).toBe(0)
  })
  it('reports partial support', () => {
    const s = featureSupport(db, 'flexbox', [{ agent: 'ie', version: '11' }])
    expect(s.verdict).toBe('partial')
  })
  it('does not count prefixed versions as both supported and partial', () => {
    const s = featureSupport(db, 'css-line-clamp', [{ agent: 'chrome', version: '120' }])
    expect(s.partialUsage).toBe(s.targetedUsage)
    expect(s.supportedUsage).toBe(0)
  })
  it('computes since versions', () => {
    expect(supportedSince(db.agents.chrome!, db.features.flexbox!.stats.chrome)).toBe('29')
  })
})

describe('byMissingShare', () => {
  const s = (changes: Partial<FeatureSupport>): FeatureSupport => ({
    id: 'x', verdict: 'unsupported', agents: [], targetedUsage: 80, supportedUsage: 0,
    failing: 1, unsupportedUsage: 0, partialCount: 0, partialUsage: 0, ...changes,
  })
  it('puts the smallest gaps (as shown in badges) first and features without gaps last', () => {
    const sorted = [
      s({ id: 'ok', verdict: 'supported', failing: 0 }),
      s({ id: 'big', unsupportedUsage: 40 }),
      s({ id: 'small', unsupportedUsage: 1 }),
      s({ id: 'partial', verdict: 'partial', failing: 0, partialCount: 2, partialUsage: 10 }),
      s({ id: 'unmeasured', unsupportedUsage: 0, failing: 3 }),
    ].sort(byMissingShare)
    expect(sorted.map(x => x.id)).toEqual(['unmeasured', 'small', 'partial', 'big', 'ok'])
  })
  it('breaks ties by number of versions concerned', () => {
    const sorted = [s({ id: 'three', failing: 3 }), s({ id: 'one', failing: 1 })].sort(byMissingShare)
    expect(sorted.map(x => x.id)).toEqual(['one', 'three'])
  })
})

describe('web-features', () => {
  it('adds MDN features missing from caniuse', () => {
    const f = db.features['wf-structured-clone']!
    expect(f.source).toBe('web-features')
    expect(f.compat).toContain('api.structuredClone')
    expect(db.features['wf-has']).toBeUndefined() // covered by caniuse's css-has
  })
  it('computes support from Baseline versions', () => {
    expect(featureSupport(db, 'wf-structured-clone', [{ agent: 'chrome', version: '98' }]).verdict).toBe('supported')
    expect(featureSupport(db, 'wf-structured-clone', [{ agent: 'chrome', version: '97' }]).verdict).toBe('unsupported')
    expect(featureSupport(db, 'wf-structured-clone', [{ agent: 'ios_saf', version: '15.4' }]).verdict).toBe('supported')
  })
  it('ignores browsers without data in the verdict', () => {
    const s = featureSupport(db, 'wf-structured-clone', [{ agent: 'chrome', version: '120' }, { agent: 'op_mini', version: 'all' }])
    expect(s.verdict).toBe('supported')
    expect(s.agents.find(a => a.agent === 'op_mini')!.level).toBe('u')
  })
  it('derives Chromium-based browsers from their engine version', async () => {
    const { addWebFeatures } = await import('./webfeatures')
    const base = testDb(false)
    const fresh = { ...base, features: { ...base.features }, sources: [] as string[] }
    addWebFeatures(fresh, { features: { x: { kind: 'feature', name: 'X', description: '', status: { baseline: 'low', support: { chrome: '100', chrome_android: '100' } } } } }, {
      opera: [{ version: '85', chrome: 99 }, { version: '86', chrome: 100 }],
    })
    expect(featureSupport(fresh, 'wf-x', [{ agent: 'opera', version: '86' }]).verdict).toBe('supported')
    expect(featureSupport(fresh, 'wf-x', [{ agent: 'opera', version: '85' }]).verdict).toBe('unsupported')
  })
})

describe('targets', () => {
  it('reports query errors', () => {
    expect(resolveQuery('foo bar baz').error).toBeTruthy()
  })
  it('groups and formats versions', () => {
    const groups = groupTargets(db, [{ agent: 'chrome', version: '120' }, { agent: 'chrome', version: '109' }, { agent: 'chrome', version: '121' }])
    expect(groups).toHaveLength(1)
    expect(formatVersions(db.agents.chrome!.versions, groups[0]!.versions)).toBe('109, 120–121')
  })
  it('extracts queries from package.json and .browserslistrc', () => {
    expect(extractQuery('{"browserslist": ["> 1%", "not dead"]}')).toBe('> 1%, not dead')
    expect(extractQuery('{"browserslist": {"production": ["> 1%"], "development": ["last 1 chrome version"]}}')).toBe('> 1%')
    expect(extractQuery('# comment\n> 1%\nlast 2 versions\n')).toBe('> 1%, last 2 versions')
    expect(extractQuery('[production]\n> 1%\n[development]\nlast 1 chrome version')).toBe('> 1%')
  })
})

describe('search', () => {
  it('ranks exact matches first', () => {
    expect(searchFeatures(db, 'flexbox')[0]).toBe('flexbox')
    expect(searchFeatures(db, 'container queries').length).toBeGreaterThan(0)
  })
})

describe('target picker', async () => {
  const { picksFromTargets, editQuery, isContinuous, isSingleVersion, PLATFORMS } = await import('./picker')
  it('reads the oldest targeted version of each browser from any query', () => {
    const { targets } = resolveQuery('defaults')
    const picks = picksFromTargets(db, targets)
    expect(picks.has('chrome')).toBe(true)
    const chromeVersions = targets.filter(t => t.agent === 'chrome').map(t => Number(t.version))
    expect(Number(picks.get('chrome'))).toBe(Math.min(...chromeVersions))
  })
  it('builds a query that Browserslist resolves back to the same picks', () => {
    let query = ''
    query = editQuery(db, query, 'chrome', true, '109')
    query = editQuery(db, query, 'ios_saf', true, '15.2-15.3')
    query = editQuery(db, query, 'and_chr', true)
    query = editQuery(db, query, 'op_mini', true)
    expect(query).toBe('chrome >= 109, ios_saf >= 15.2, last 1 and_chr version, op_mini all')
    const { targets, error } = resolveQuery(query)
    expect(error).toBeUndefined()
    expect(picksFromTargets(db, targets).get('ios_saf')).toBe('15.2-15.3')
    expect(isContinuous(db, 'chrome', targets)).toBe(true)
  })
  it('tells when a query skips versions', () => {
    const { targets } = resolveQuery('chrome 109, chrome 120')
    expect(isContinuous(db, 'chrome', targets)).toBe(false)
  })
  it('knows browsers tracked with a single version', () => {
    expect(isSingleVersion(db, 'and_chr')).toBe(true)
    expect(isSingleVersion(db, 'chrome')).toBe(false)
    expect(PLATFORMS.flatMap(p => p.agents).filter(a => !db.agents[a])).toEqual([])
  })
})

describe('OS selection', async () => {
  const { toggleOs, isOsPicked, OPERATING_SYSTEMS } = await import('./picker')
  it('picks the browsers of an OS', () => {
    const picks = toggleOs(db, new Map(), 'macos', true)
    expect([...picks.keys()].sort()).toEqual(['chrome', 'edge', 'firefox', 'opera', 'safari'])
    expect(isOsPicked(db, picks, 'macos')).toBe(true)
    expect(isOsPicked(db, picks, 'windows')).toBe(false) // IE is missing
  })
  it('keeps browsers still needed by another picked OS', () => {
    let picks = toggleOs(db, new Map(), 'macos', true)
    picks = toggleOs(db, picks, 'windows', true)
    picks = toggleOs(db, picks, 'windows', false)
    expect([...picks.keys()].sort()).toEqual(['chrome', 'edge', 'firefox', 'opera', 'safari'])
    // Linux browsers are a subset of macOS ones: Linux shows as picked too, and keeps them
    expect(isOsPicked(db, picks, 'linux')).toBe(true)
    picks = toggleOs(db, picks, 'macos', false)
    expect([...picks.keys()].sort()).toEqual(['chrome', 'edge', 'firefox', 'opera'])
    picks = toggleOs(db, picks, 'linux', false)
    expect([...picks.keys()]).toEqual([])
  })
  it('only references known browsers', () => {
    expect(OPERATING_SYSTEMS.flatMap(o => o.agents).filter(a => !db.agents[a])).toEqual([])
  })
})

describe('editQuery', async () => {
  const { editQuery } = await import('./picker')
  const versionsOf = (query: string, agent: string) => resolveQuery(query).targets.filter(t => t.agent === agent).map(t => t.version)
  it('adds a browser without touching the rest of the query', () => {
    expect(editQuery(db, 'defaults', 'ie', true, '10')).toBe('defaults, ie >= 10')
  })
  it('removes a browser', () => {
    expect(editQuery(db, 'defaults', 'firefox', false)).toBe('defaults, not firefox > 0')
    expect(editQuery(db, 'defaults', 'op_mini', false)).toBe('defaults, not op_mini all')
  })
  it('raises or lowers a minimum version', () => {
    expect(editQuery(db, 'defaults', 'chrome', true, '120')).toBe('defaults, chrome >= 120, not chrome < 120')
    expect(editQuery(db, 'defaults', 'chrome', true, '100')).toBe('defaults, chrome >= 100')
    expect(Math.min(...versionsOf(editQuery(db, 'defaults', 'chrome', true, '120'), 'chrome').map(Number))).toBe(120)
  })
  it('rewrites previous clauses about the same browser', () => {
    expect(editQuery(db, 'defaults, chrome >= 120, not chrome < 120', 'chrome', true, '130')).toBe('defaults, chrome >= 130, not chrome < 130')
    expect(editQuery(db, 'defaults', 'chrome', true, '152')).toBe('defaults, not chrome < 152') // already all there
    expect(editQuery(db, 'defaults, not firefox > 0', 'firefox', true)).toBe('defaults')
    expect(editQuery(db, 'last 2 versions, iOS >= 26', 'ios_saf', true, '18.0')).toBe('last 2 versions, ios_saf >= 18.0')
  })
  it('fills an empty query', () => {
    expect(editQuery(db, '', 'chrome', true, '120')).toBe('chrome >= 120')
    expect(editQuery(db, '', 'and_chr', true)).toBe('last 1 and_chr version')
  })
})
