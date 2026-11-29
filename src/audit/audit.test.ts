import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { CaniuseDb } from '../data/types'
import { computeReality, compareTargets } from './reality'
import { RULES } from './rules'
import { detectTooling, isScannable, Scanner, stripComments } from './scan'
import { parseGitHubUrl } from './sources'

const db: CaniuseDb = JSON.parse(readFileSync(new URL('../../public/data/caniuse.json', import.meta.url), 'utf8'))

const scan = (files: Record<string, string>, deps: string[] = []) => {
  const s = new Scanner()
  for (const [path, content] of Object.entries(files)) s.scan(path, content)
  return Object.fromEntries(s.results(deps).map(f => [f.feature, f]))
}

describe('rules', () => {
  it('only reference existing caniuse features', () => {
    expect(RULES.map(r => r.feature).filter(id => !db.features[id])).toEqual([])
  })
})

describe('scanner', () => {
  it('detects CSS features with their location', () => {
    const found = scan({
      'src/a.css': '.a {\n  display: grid;\n}\n.b:has(> img) { container-type: inline-size; }\n.c { display: flex; gap: 1rem }',
    })
    expect(found['css-grid']!.occurrences[0]).toMatchObject({ file: 'src/a.css', line: 2 })
    expect(found['css-has']).toBeTruthy()
    expect(found['css-container-queries']).toBeTruthy()
    expect(found['flexbox-gap']).toBeTruthy()
  })
  it('does not confuse grid-template-columns with multi-column layout', () => {
    expect(scan({ 'a.css': '.a { grid-template-columns: 1fr 1fr }' })['multicolumn']).toBeUndefined()
    expect(scan({ 'a.css': '.a { columns: 2 }' })['multicolumn']).toBeTruthy()
  })
  it('does not report flex gap when gap is in a grid block', () => {
    const found = scan({ 'a.css': '.a { display: grid; gap: 1rem } .b { display: flex }' })
    expect(found['flexbox-gap']).toBeUndefined()
  })
  it('ignores comments', () => {
    const found = scan({ 'a.css': '/* display: grid */ .a { color: red }', 'b.js': '// new ResizeObserver()\nconst url = "http://x"' })
    expect(found['css-grid']).toBeUndefined()
    expect(found['resizeobserver']).toBeUndefined()
  })
  it('keeps URLs while stripping JS comments', () => {
    expect(stripComments('fetch("http://a.b/c") // call', 'js')).toContain('http://a.b/c')
  })
  it('detects JS APIs and syntax', () => {
    const found = scan({ 'src/x.ts': 'const o = new IntersectionObserver(cb)\nexport async function f() { await fetch(u) }' })
    expect(found['intersectionobserver']!.kind).toBe('api')
    expect(found['fetch']).toBeTruthy()
    expect(found['async-functions']!.kind).toBe('syntax')
  })
  it('does not report nesting in preprocessed styles', () => {
    expect(scan({ 'a.scss': '.a {\n  &:hover { color: red }\n}' })['css-nesting']).toBeUndefined()
    expect(scan({ 'a.css': '.a {\n  &:hover { color: red }\n}' })['css-nesting']).toBeTruthy()
  })
  it('selects shipped source files only', () => {
    expect(isScannable('src/app.ts')).toBe(true)
    expect(isScannable('node_modules/x/index.js')).toBe(false)
    expect(isScannable('src/app.test.ts')).toBe(false)
    expect(isScannable('vite.config.ts')).toBe(false)
    expect(isScannable('dist/app.min.js')).toBe(false)
    expect(isScannable('README.md')).toBe(false)
  })
  it('detects tooling', () => {
    const t = detectTooling(JSON.stringify({ devDependencies: { vite: '1', autoprefixer: '1' }, dependencies: { 'core-js': '3' } }))
    expect(t).toEqual({ transpilers: ['vite'], prefixers: ['autoprefixer'], polyfills: ['core-js'] })
  })
})

describe('mitigations', () => {
  it('detects polyfills from dependencies and imports', () => {
    const found = scan({ 'src/a.ts': "import 'intersection-observer'\nnew IntersectionObserver(cb)\nfetch(u)" }, ['whatwg-fetch'])
    expect(found['intersectionobserver']!.mitigations).toEqual([{ type: 'polyfill', detail: 'intersection-observer', file: 'src/a.ts', line: 1 }])
    expect(found['fetch']!.mitigations![0]).toMatchObject({ type: 'polyfill', detail: 'whatwg-fetch' })
  })
  it('detects polyfill services', () => {
    const found = scan({ 'index.html': '<script src="https://cdnjs.cloudflare.com/polyfill/v3/polyfill.min.js?features=ResizeObserver"></script><script>new ResizeObserver(f)</script>' })
    expect(found['resizeobserver']!.mitigations![0]!.type).toBe('polyfill')
  })
  it('detects JS feature detection', () => {
    for (const code of [
      "if ('IntersectionObserver' in window) new IntersectionObserver(cb)",
      "if (typeof IntersectionObserver !== 'undefined') new IntersectionObserver(cb)",
      'if (window.IntersectionObserver) { new IntersectionObserver(cb) }',
    ]) {
      expect(scan({ 'a.js': code })['intersectionobserver']!.mitigations?.[0]?.type, code).toBe('guard')
    }
    expect(scan({ 'a.js': 'navigator.share?.({ url })' })['web-share']!.mitigations?.[0]?.type).toBe('guard')
    expect(scan({ 'a.js': 'new IntersectionObserver(cb)' })['intersectionobserver']!.mitigations).toBeUndefined()
  })
  it('detects @supports and CSS.supports guards', () => {
    expect(scan({ 'a.css': '@supports selector(:has(a)) { .a:has(img) { color: red } }' })['css-has']!.mitigations?.[0]?.type).toBe('guard')
    expect(scan({ 'a.css': '.a { display: grid }', 'b.js': "if (CSS.supports('display', 'grid')) {}" })['css-grid']!.mitigations?.[0]?.type).toBe('guard')
    expect(scan({ 'a.css': '@supports (display: flex) { .a:has(img) { color: red } }' })['css-has']!.mitigations).toBeUndefined()
  })
  it('knows CSS features that degrade gracefully', () => {
    expect(scan({ 'a.css': 'html { scrollbar-color: red blue }' })['css-scrollbar']!.mitigations?.[0]?.type).toBe('graceful')
    expect(scan({ 'a.js': 'document.startViewTransition(f)' })['view-transitions']!.mitigations).toBeUndefined()
  })
})

describe('github urls', () => {
  it('parses repository URLs', () => {
    expect(parseGitHubUrl('https://github.com/a/b')).toMatchObject({ owner: 'a', repo: 'b' })
    expect(parseGitHubUrl('github.com/a/b.git')).toMatchObject({ owner: 'a', repo: 'b' })
    expect(parseGitHubUrl('a/b')).toMatchObject({ owner: 'a', repo: 'b' })
    expect(parseGitHubUrl('https://github.com/a/b/tree/dev/packages/web')).toMatchObject({ ref: 'dev', path: 'packages/web' })
    expect(parseGitHubUrl('not a url')).toBeUndefined()
  })
})

describe('reality', () => {
  it('finds targeted versions broken by a feature', () => {
    const r = computeReality(db, ['css-has'], [{ agent: 'firefox', version: '115' }, { agent: 'chrome', version: '120' }])
    const ff = r.agents.find(a => a.agent === 'firefox')!
    expect(ff.broken.map(v => v.version)).toEqual(['115'])
    expect(ff.broken[0]!.missing).toEqual(['css-has'])
    expect(r.agents.find(a => a.agent === 'chrome')!.broken).toEqual([])
    expect(ff.worksFrom).toBe('121')
    expect(r.declaredWorkingUsage).toBeLessThan(r.declaredUsage)
  })
  it('counts partial support as working, not as full support', () => {
    const r = computeReality(db, ['flexbox'], [{ agent: 'ie', version: '11' }])
    expect(r.agents.find(a => a.agent === 'ie')!.degraded).toHaveLength(1)
    expect(r.declaredWorkingUsage).toBe(r.declaredUsage)
    expect(r.declaredFullUsage).toBe(0)
  })
  it('does not count mitigated features as breaking', () => {
    const r = computeReality(db, ['css-has'], [{ agent: 'firefox', version: '115' }], false, new Set(['css-has']))
    const ff = r.agents.find(a => a.agent === 'firefox')!
    expect(ff.broken).toEqual([])
    expect(ff.degraded[0]!.mitigated).toEqual(['css-has'])
    expect(r.declaredWorkingUsage).toBe(r.declaredUsage)
  })
  it('works everywhere with no features', () => {
    const r = computeReality(db, [], [{ agent: 'chrome', version: '120' }])
    expect(r.declaredWorkingUsage).toBe(r.declaredUsage)
  })
  it('compares target sets', () => {
    const d = compareTargets([{ agent: 'ie', version: '11' }, { agent: 'chrome', version: '1' }], [{ agent: 'chrome', version: '1' }])
    expect(d).toEqual({ onlyA: [{ agent: 'ie', version: '11' }], onlyB: [] })
  })
})
