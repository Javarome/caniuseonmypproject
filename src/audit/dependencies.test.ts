import { describe, expect, it } from 'vitest'
import type { PackageRecord, ScanCache } from './cache'
import { auditDependencies, type DependenciesInput } from './dependencies'
import { parseLockfile } from './lockfiles'
import { isPure, parseModule, resolveInPackage, type Manifest } from './modules'
import { CompiledRules, mergeFindings, Scanner } from './scan'
import { runAudit } from './sources'

type Registry = Record<string, { manifest: Manifest; files: Record<string, string> }>

/** Fake jsDelivr */
function registry(packages: Registry) {
  const requests: string[] = []
  const fetcher = async (url: string) => {
    requests.push(url)
    const listing = url.match(/packages\/npm\/(.+)\?structure=flat$/)
    if (listing) return JSON.stringify({ files: Object.entries(packages[listing[1]!]!.files).map(([name, c]) => ({ name: `/${name}`, size: c.length })) })
    const [, name, version, path] = decodeURIComponent(url).match(/\/npm\/((?:@[^/]+\/)?[^@/]+)@([^/]+)\/(.+)$/)!
    const id = packages[`${name}@${version}`] ? `${name}@${version}` : Object.keys(packages).find(k => k.startsWith(`${name}@`))
    const pkg = id ? packages[id] : undefined
    return path === 'package.json' ? pkg && JSON.stringify({ name, version: id!.slice(name!.length + 1), ...pkg.manifest }) : pkg?.files[path!]
  }
  return { fetcher, requests }
}

const rules = new CompiledRules()
const audit = (code: string, own: Manifest, packages: Registry, extra: Partial<DependenciesInput> = {}) =>
  auditDependencies({
    imports: parseModule(code, 'js').imports.map(i => ({ ...i, file: 'src/a.js' })),
    manifests: [{ dir: '', manifest: own }],
    packageFiles: async () => undefined,
    readLocal: async () => '',
    rules,
    dependencyNames: [],
    fetcher: registry(packages).fetcher,
    ...extra,
  })
const featuresOf = (r: Awaited<ReturnType<typeof audit>>) => r.findings.flatMap(p => p.findings.filter(f => f.kind !== 'syntax').map(f => f.feature))

describe('modules', () => {
  it('parses imports, minified or not, without types', () => {
    const { imports } = parseModule(
      `import a, { b as c, type T } from 'x'\nimport type { U } from 'types'\nimport { type V } from 'types2'\nimport 'side'\nimport{d}from"min";import*as n from"ns";const e=require('cjs'); import('dyn')`,
      'js',
    )
    expect(imports.map(i => [i.specifier, i.names])).toEqual([
      ['x', ['default', 'b']],
      ['side', '*'],
      ['min', ['d']],
      ['ns', '*'],
      ['cjs', '*'],
      ['dyn', '*'],
    ])
  })
  it('parses exports', () => {
    const m = parseModule(`export { a as b } from './a'; export * from './c'; export * as ns from './d'; export function f() {}\nconst x = 1; export { x as y }`, 'js')
    expect(m.reexports).toEqual([{ specifier: './a', local: 'a', exported: 'b' }, { specifier: './d', local: '*', exported: 'ns' }])
    expect(m.stars).toEqual(['./c'])
    expect([...m.exports].sort()).toEqual(['f', 'y'])
  })
  it('resolves browser entry points', () => {
    const files = new Set(['esm/index.js', 'cjs/index.js', 'browser.js', 'sub/a.js', 'dist/x.css'])
    const conditions = { exports: { '.': { types: './x.d.ts', node: './cjs/index.js', import: './esm/index.js', default: './cjs/index.js' }, './*': './sub/*.js' } }
    expect(resolveInPackage(conditions, files, '', 'import')).toBe('esm/index.js')
    expect(resolveInPackage(conditions, files, '', 'require')).toBe('cjs/index.js')
    expect(resolveInPackage(conditions, files, 'a', 'import')).toBe('sub/a.js')
    expect(resolveInPackage({ main: 'cjs/index', module: 'esm/index.js' }, files, '', 'import')).toBe('esm/index.js')
    expect(resolveInPackage({ main: 'cjs/index', browser: { './cjs/index.js': './browser.js' } }, files, '', 'import')).toBe('browser.js')
    expect(resolveInPackage({ style: 'dist/x.css' }, files, '', 'css')).toBe('dist/x.css')
  })
  it('reads sideEffects', () => {
    expect(isPure({ sideEffects: false }, 'a/b.js')).toBe(true)
    expect(isPure({}, 'a.js')).toBe(false)
    expect(isPure({ sideEffects: ['*.css', './src/setup.js'] }, 'src/a.js')).toBe(true)
    expect(isPure({ sideEffects: ['*.css', './src/setup.js'] }, 'src/setup.js')).toBe(false)
    expect(isPure({ sideEffects: ['*.css'] }, 'src/a.css')).toBe(false)
  })
})

describe('lockfiles', () => {
  it('reads npm lockfiles, with nested versions and aliases', () => {
    const lock = parseLockfile('package-lock.json', JSON.stringify({
      packages: {
        '': {},
        'node_modules/a': { version: '1.0.0' },
        'node_modules/b': { version: '2.0.0', name: 'real-b' },
        'node_modules/a/node_modules/b': { version: '1.5.0', resolved: 'https://npm.corp.example/b.tgz' },
      },
    }))!
    expect(lock.find('b', '^2', { path: '' })).toMatchObject({ name: 'real-b', version: '2.0.0', isPublic: true })
    expect(lock.find('b', '^1', { path: 'node_modules/a' })).toMatchObject({ version: '1.5.0', isPublic: false })
  })
  it('reads Yarn lockfiles', () => {
    const v1 = parseLockfile('yarn.lock', '# yarn lockfile v1\n\n\n"@s/a@^1.0.0", "@s/a@^1.1.0":\n  version "1.2.0"\n  resolved "https://registry.yarnpkg.com/x"\n\nb@^2:\n  version "2.1.0"\n')!
    expect(v1.find('@s/a', '^1.1.0', { path: '' })).toMatchObject({ version: '1.2.0', isPublic: true })
    expect(v1.find('b', '^2', { path: '' })!.version).toBe('2.1.0')
    const berry = parseLockfile('yarn.lock', '__metadata:\n  version: 8\n\n"a@npm:^1.0.0, a@npm:^1.1.0":\n  version: 1.3.0\n  resolution: "a@npm:1.3.0"\n')!
    expect(berry.find('a', '^1.1.0', { path: '' })!.version).toBe('1.3.0')
  })
  it('reads pnpm lockfiles', () => {
    const v9 = parseLockfile('pnpm-lock.yaml', `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      '@s/a':
        specifier: ^1.0.0
        version: 1.2.0(react@18.0.0)

packages:

  '@s/a@1.2.0':
    resolution: {integrity: sha512-x}

  b@3.0.0:
    resolution: {integrity: sha512-y}

snapshots:

  '@s/a@1.2.0(react@18.0.0)':
    dependencies:
      b: 3.0.0
`)!
    expect(v9.find('@s/a', '^1.0.0', { path: '' })!.version).toBe('1.2.0')
    expect(v9.find('b', '*', { id: '@s/a@1.2.0' })!.version).toBe('3.0.0')
    const v6 = parseLockfile('pnpm-lock.yaml', `dependencies:\n  a:\n    specifier: ^1\n    version: 1.0.0\n\npackages:\n\n  /a@1.0.0:\n    dependencies:\n      b: 2.0.0\n`)!
    expect(v6.find('b', '*', { id: 'a@1.0.0' })!.version).toBe('2.0.0')
  })
})

describe('dependencies audit', () => {
  it('follows transitive dependencies in their locked version', async () => {
    const lockfile = parseLockfile('package-lock.json', JSON.stringify({ packages: { 'node_modules/a': { version: '1.0.0' }, 'node_modules/b': { version: '2.0.0' } } }))
    const r = await audit("import { x } from 'a'", { dependencies: { a: '^1', unused: '1' } }, {
      'a@1.0.0': { manifest: { main: 'i.js', dependencies: { b: '*' } }, files: { 'i.js': "const b = require('b'); const fs = require('fs')" } },
      'b@2.0.0': { manifest: { main: 'i.js' }, files: { 'i.js': 'new ResizeObserver(f)', 'unused.js': 'new IntersectionObserver(f)' } },
      'b@3.0.0': { manifest: { main: 'i.js' }, files: { 'i.js': '' } },
    }, { lockfile })
    expect(r.report.packages).toEqual([{ name: 'a', version: '1.0.0', direct: true, files: 1 }, { name: 'b', version: '2.0.0', direct: false, usedBy: ['a@1.0.0'], files: 1 }])
    expect(featuresOf(r)).toEqual(['resizeobserver'])
    expect(r.report.notImported).toEqual(['unused'])
    expect(r.report.unresolved).toEqual([])
  })
  it('only scans what the imported names need when the package has no side effects', async () => {
    const files = {
      'i.js': "export { a } from './a.js'\nexport * from './b.js'\nexport * from './c.js'",
      'a.js': 'export const a = () => new IntersectionObserver(f)',
      'b.js': 'export const b = () => new ResizeObserver(f)',
      'c.js': 'export const c = () => new MutationObserver(f)',
    }
    const lib = (sideEffects?: boolean) => ({ 'lib@1.0.0': { manifest: { module: 'i.js', sideEffects }, files } })
    const own = { dependencies: { lib: '1.0.0' } }
    expect(featuresOf(await audit("import { a } from 'lib'", own, lib(false)))).toEqual(['intersectionobserver'])
    expect(featuresOf(await audit("import { b } from 'lib'", own, lib(false)))).toEqual(['resizeobserver'])
    expect(featuresOf(await audit("import * as l from 'lib'", own, lib(false))).sort()).toContain('mutationobserver')
    expect(featuresOf(await audit("import { a } from 'lib'", own, lib()))).toContain('resizeobserver')
  })
  it('ignores development builds', async () => {
    const r = await audit("import r from 'r'", { dependencies: { r: '1.0.0' } }, {
      'r@1.0.0': {
        manifest: { main: 'i.js' },
        files: {
          'i.js': "if (process.env.NODE_ENV === 'production') { module.exports = require('./cjs/r.production.js') } else { module.exports = require('./cjs/r.development.js') }",
          'cjs/r.production.js': 'fetch(u)',
          'cjs/r.development.js': 'new ResizeObserver(f)',
        },
      },
    })
    expect(featuresOf(r)).toEqual(['fetch'])
  })
  it('never looks up private packages', async () => {
    const { fetcher, requests } = registry({})
    const r = await audit("import '@corp/a'; import 'g'; import '@/alias'", { dependencies: { '@corp/a': '1.0.0', g: 'github:x/g' } }, {}, { fetcher, npmrc: '@corp:registry=https://npm.corp.example/' })
    expect(requests).toEqual([])
    expect(r.report.unresolved.map(u => u.name)).toEqual(['@corp/a', 'g'])
  })
  it('leaves test tools and servers out', async () => {
    const r = await audit("import { render } from '@testing-library/react'; import 'vitest'; import 'express'", { dependencies: { express: '4' }, devDependencies: { '@testing-library/react': '1', vitest: '1' } }, {})
    expect(r.report).toMatchObject({ packages: [], unresolved: [] })
  })
  it('leaves excluded packages out', async () => {
    const own = { dependencies: { a: '1.0.0' } }
    const r = await audit("import 'a'", own, { 'a@1.0.0': { manifest: { main: 'i.js', dependencies: { b: '1' } }, files: { 'i.js': "require('b'); fetch(u)" } } }, { isExcluded: n => n === 'b' })
    expect(r.report).toMatchObject({ packages: [{ name: 'a' }], unresolved: [] })
  })
  it('reports packages that cannot be downloaded', async () => {
    const r = await audit("import 'nope'", { dependencies: { nope: '1.0.0' } }, {})
    expect(r.report.unresolved[0]!.reason).toContain('not found')
  })
  it('takes polyfills as such instead of scanning them', async () => {
    const r = await audit("import 'a'", { dependencies: { a: '1.0.0' } }, {
      'a@1.0.0': { manifest: { main: 'i.js', dependencies: { 'intersection-observer': '*' } }, files: { 'i.js': "require('intersection-observer')\nnew IntersectionObserver(f)" } },
    })
    expect(r.polyfills).toEqual(['intersection-observer'])
    expect(r.findings[0]!.findings[0]!.mitigations![0]!.type).toBe('polyfill')
  })
  it('reuses cached scans until the rules change', async () => {
    const db = new Map<string, PackageRecord>()
    const cache: ScanCache = { get: async id => db.get(id), put: async rs => rs.forEach(r => db.set(r.id, r)) }
    const packages: Registry = { 'a@1.0.0': { manifest: { main: 'i.js' }, files: { 'i.js': 'new ResizeObserver(f)' } } }
    const run = async (r = rules) => {
      const { fetcher, requests } = registry(packages)
      const result = await audit("import 'a'", { dependencies: { a: '1.0.0' } }, packages, { cache, fetcher, rules: r })
      return { features: featuresOf(result), requests: requests.length }
    }
    expect(await run()).toEqual({ features: ['resizeobserver'], requests: 3 })
    expect(await run()).toEqual({ features: ['resizeobserver'], requests: 0 })
    const newRules = new CompiledRules([{ feature: 'x', kind: 'api', lang: ['js'], pattern: /Resize/ }])
    expect(await run(newRules)).toEqual({ features: ['resizeobserver', 'x'], requests: 1 })
  })
  it('audits a local folder with its node_modules', async () => {
    const files: Record<string, string> = {
      'package.json': '{"dependencies":{"a":"1"}}',
      'src/i.ts': "import a from 'a'\nfetch(u)",
      'node_modules/a/package.json': '{"name":"a","version":"1.0.0","main":"i.js","dependencies":{"b":"1"}}',
      'node_modules/a/i.js': "require('b'); fetch(u)",
      'node_modules/a/node_modules/b/package.json': '{"name":"b","version":"1.0.0"}',
      'node_modules/a/node_modules/b/index.js': 'new ResizeObserver(f)',
    }
    const source = { label: 'x', files: Object.entries(files).map(([path, c]) => ({ path, size: c.length })), read: async (p: string) => files[p]! }
    const r = await runAudit(source, () => {}, [], { dependencies: true })
    const found = Object.fromEntries(r.findings.map(f => [f.feature, f]))
    expect(found['resizeobserver']).toMatchObject({ onlyInPackages: true, packages: ['b@1.0.0'] })
    expect(found['resizeobserver']!.occurrences[0]).toMatchObject({ file: 'b@1.0.0/index.js', line: 1, package: 'b@1.0.0' })
    expect(found['fetch']).toMatchObject({ count: 2, packages: ['a@1.0.0'] })
    expect(found['fetch']!.onlyInPackages).toBeUndefined()
    expect((await runAudit(source, () => {})).dependencies).toBeUndefined()
  })
})

describe('merging findings', () => {
  const scan = (code: string) => {
    const s = new Scanner(rules)
    s.scan('a.js', code)
    return s.results()
  }
  const guarded = "if ('ResizeObserver' in window) new ResizeObserver(f)"
  it('considers a feature handled only if all the code using it handles it', () => {
    const merge = (own: string, dep: string) => mergeFindings(scan(own), [{ id: 'd@1', url: () => '', findings: scan(dep) }])[0]!
    expect(merge(guarded, guarded).mitigations).toHaveLength(2)
    expect(merge(guarded, 'new ResizeObserver(f)').mitigations).toBeUndefined()
    expect(merge('new ResizeObserver(f)', guarded).mitigations).toBeUndefined()
  })
  it("does not take a library's own class for the browser API", () => {
    expect(scan("import { MutationObserver } from './mutations'\nnew MutationObserver(c)")).toEqual([expect.objectContaining({ feature: 'es6-module' })])
    expect(scan('const MutationObserver = window.MutationObserver\nnew MutationObserver(c)').map(f => f.feature)).toContain('mutationobserver')
  })
})

describe('locked versions', () => {
  const versions = (file: string, content: string) => Object.fromEntries([...parseLockfile(file, content)!.versions()].map(([n, v]) => [n, [...v]]))
  it('lists all the versions of each package', () => {
    const npm = { packages: { '': { version: '0.1.0' }, 'packages/x': { version: '1.0.0' }, 'node_modules/@a/b': { version: '1.0.0' }, 'node_modules/c/node_modules/@a/b': { version: '2.0.0' }, 'node_modules/alias': { name: 'real', version: '3.0.0' } } }
    expect(versions('package-lock.json', JSON.stringify(npm))).toEqual({ '@a/b': ['1.0.0', '2.0.0'], real: ['3.0.0'] })
    expect(versions('yarn.lock', '"@a/b@^1.0.0", "@a/b@^1.1.0":\n  version "1.2.0"\n\nal@npm:real@^3.0.0:\n  version "3.0.0"\n')).toEqual({ '@a/b': ['1.2.0'], real: ['3.0.0'] })
    const pnpm = "lockfileVersion: '9.0'\npackages:\n  '@a/b@1.0.0':\n    resolution: {integrity: x}\n  c@2.0.0:\n    resolution: {integrity: x}\nsnapshots:\n  c@2.0.0(d@1.0.0):\n    dependencies:\n      d: 1.0.0\n"
    expect(versions('pnpm-lock.yaml', pnpm)).toEqual({ '@a/b': ['1.0.0'], c: ['2.0.0'] })
    expect(versions('pnpm-lock.yaml', 'packages:\n  /@a/b/1.0.0_x@1.0.0:\n    dev: false\n')).toEqual({ '@a/b': ['1.0.0'] })
  })
})
