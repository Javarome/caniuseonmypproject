import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { featureSupport, parseFlags, rawFlagsAt, supportedSince } from './support'
import { extractQuery, formatVersions, groupTargets, resolveQuery } from './targets'
import { searchFeatures } from './search'
import type { CaniuseDb } from './types'

const db: CaniuseDb = JSON.parse(readFileSync(new URL('../../public/data/caniuse.json', import.meta.url), 'utf8'))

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
  it('reports partial support', () => {
    const s = featureSupport(db, 'flexbox', [{ agent: 'ie', version: '11' }])
    expect(s.verdict).toBe('partial')
  })
  it('computes since versions', () => {
    expect(supportedSince(db.agents.chrome!, db.features.flexbox!.stats.chrome)).toBe('29')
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
