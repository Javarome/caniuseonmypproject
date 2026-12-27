import { installPaths, isPublicRegistry, parseAlias, type Lockfile, type Requester } from './lockfiles'
import { POLYFILL_PACKAGES } from './mitigations'
import {
  isPure,
  parseModule,
  resolveInPackage,
  resolveInternal,
  resolveRelative,
  splitSpecifier,
  type ImportRef,
  type Manifest,
  type Names,
} from './modules'
import { isNodeOnly, MAY_BE_NODE } from './suggest'
import { LANG_BY_EXTENSION } from './rules'
import type { CachedModule, PackageRecord, ScanCache } from './cache'
import { CompiledRules, extensionOf, Scanner, scanFile, stripComments, type FileScan, type PackageFindings } from './scan'

/**
 * Audits the code of the dependencies that ends up in browsers.
 *
 * Starting from the packages imported by the project's sources, follows the module graph the way a production browser
 * bundler does (`exports` conditions, `browser` field, `sideEffects` tree shaking), and scans only the files reached.
 * Packages are read from the local node_modules when available, otherwise from the jsDelivr copy of the npm registry,
 * in the version of the lockfile.
 */

export interface AuditedPackage {
  name: string
  version: string
  /** Imported by the project's own code, not only by other dependencies */
  direct: boolean
  /** Packages (name@version) importing it, unless the project does (absent for older audits) */
  usedBy?: string[]
  /** Number of files scanned */
  files: number
}

export interface DependenciesReport {
  packages: AuditedPackage[]
  /** Packages that are imported but whose code could not be audited */
  unresolved: { name: string; reason: string }[]
  /** Runtime dependencies declared in package.json but not imported by the scanned sources */
  notImported: string[]
  /** Lockfile giving the exact versions, if any */
  lockfile?: string
  /** Packages that look made for Node.js, unless only such packages import them */
  nodeOnly?: string[]
  /** The file count limit was reached */
  truncated?: boolean
}

/** A package.json of the project (or of one of its workspaces) */
export interface OwnManifest {
  dir: string
  manifest: Manifest
}

/** An import found in the project's sources */
export interface OwnImport extends ImportRef {
  file: string
}

/** Fetches a URL as text; undefined when it does not exist */
export type Fetcher = (url: string) => Promise<string | undefined>

export interface DependenciesInput {
  imports: OwnImport[]
  manifests: OwnManifest[]
  lockfile?: Lockfile
  /** Files (and sizes) of a package installed at a path such as "node_modules/x" */
  packageFiles(path: string): Promise<Map<string, number> | undefined>
  readLocal(path: string): Promise<string>
  /** Content of .npmrc, telling which packages come from a private registry */
  npmrc?: string
  rules: CompiledRules
  /** Dependency names of package.json, for polyfills */
  dependencyNames: string[]
  /** Packages left out by the user, with what only they import */
  isExcluded?(name: string): boolean
  fetcher?: Fetcher
  /** Scans of published packages from previous audits */
  cache?: ScanCache
  onProgress?(packages: number, files: number): void
}

interface Installed {
  id: string
  name: string
  version: string
  manifest: Manifest
  /** Paths with their size */
  files: Map<string, number>
  /** Install path, when known */
  path?: string
  read(file: string): Promise<string | undefined>
  /** Cache entry of a published package (local files may have been patched) */
  record?: PackageRecord
  /** The record has new content to store */
  changed?: boolean
}

interface Scanned {
  pkg: Installed
  scanner: Scanner
  files: Set<string>
}

const CDN = 'https://cdn.jsdelivr.net/npm'
const API = 'https://data.jsdelivr.com/v1/packages/npm'
const MAX_FILES = 3000
const MAX_SIZE = 3_000_000
const CONCURRENCY = 12
/** Cache entries are touched once a day at most */
const REFRESH = 24 * 3600 * 1000
/** Test tools and servers, which never reach browsers even when a scanned file imports them */
const NOT_FOR_BROWSERS = /^(vitest|jest|mocha|chai|sinon|msw|cypress|playwright|storybook|jsdom|happy-dom|enzyme|karma|jasmine|ava|supertest|nock|express|koa|fastify|hapi|body-parser|cors|pino-http|morgan|helmet|nodemailer)$|^@(vitest|jest|testing-library|playwright|storybook|cypress|mswjs|faker-js|nestjs|fastify|koa|hapi)\//
/** Bundlers replace the import statements between packages */
const BUNDLED_AWAY = new Set(['es6-module'])
const VALID_NAME = /^(@[\w.~-]+\/)?[\w.~-]+$/

/** Files kept in the browser cache are not requested again */
const fetchText: Fetcher = async url => {
  const res = await fetch(url)
  if (res.status === 404 || res.status === 400 || res.status === 403) return undefined
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.text()
}

function limiter(max: number) {
  let running = 0
  const waiting: (() => void)[] = []
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (running >= max) await new Promise<void>(resolve => waiting.push(resolve))
    else running++
    try {
      return await task()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else running--
    }
  }
}

/** Tells the packages that must not be looked up on the public registry */
function privatePackages(npmrc = ''): (name: string) => boolean {
  const scopes = new Set<string>()
  let all = false
  for (const m of npmrc.matchAll(/^\s*(?:(@[\w.~-]+):)?registry\s*=\s*["']?(\S+?)["']?\s*$/gm)) {
    if (isPublicRegistry(m[2]!)) continue
    if (m[1]) scopes.add(m[1])
    else all = true
  }
  return name => all || scopes.has(name.split('/')[0]!)
}

const allDependencies = (m: Manifest): Record<string, string> => ({
  ...m.peerDependencies,
  ...m.devDependencies,
  ...m.optionalDependencies,
  ...m.dependencies,
})

/** URL to browse a file of a published package at a line */
const viewUrl = (pkg: Installed) => (file: string, line: number) => `https://app.unpkg.com/${pkg.id}/files/${file}#L${line}`

/** Development builds loaded with `if (process.env.NODE_ENV === 'production') … else …` */
const isDevelopmentBuild = (i: ImportRef) => i.via === 'require' && /(^|[./-])(development|dev)([./-]|$)/.test(i.specifier)

class Walker {
  private limit = limiter(CONCURRENCY)
  private fetcher: Fetcher
  private isPrivate: (name: string) => boolean
  private ownNames: Set<string>
  private installed = new Map<string, Promise<Installed | undefined>>()
  private contents = new Map<string, Promise<CachedModule | undefined>>()
  private visited = new Set<string>()
  private fileCount = 0
  private remote = new Map<string, Installed>()
  scanned = new Map<string, Scanned>()
  unresolved = new Map<string, string>()
  direct = new Set<string>()
  /** Ids of the packages importing each package, by id */
  usedBy = new Map<string, Set<string>>()
  imported = new Set<string>()
  /** Polyfill packages reached: they implement features rather than needing them */
  polyfills = new Set<string>()
  truncated = false
  /** Imports of undeclared modules by package, which may be Node.js ones */
  private builtins = new Map<string, ImportRef[]>()
  /** Packages importing each package ("" for the project) */
  private importers = new Map<string, Set<string>>()

  private importedBy(name: string, importer: string) {
    this.importers.set(name, (this.importers.get(name) ?? new Set()).add(importer))
  }

  nodeOnly(): string[] {
    const found = new Set([...this.builtins].filter(([, refs]) => isNodeOnly(refs)).map(([name]) => name))
    return [...found].filter(name => [...(this.importers.get(name) ?? [''])].some(i => !found.has(i))).sort()
  }

  constructor(private input: DependenciesInput) {
    this.fetcher = input.fetcher ?? fetchText
    this.isPrivate = privatePackages(input.npmrc)
    this.ownNames = new Set(input.manifests.flatMap(m => m.manifest.name ?? []))
  }

  async walk() {
    await Promise.all(this.input.imports.map(i => this.followOwn(i)))
  }

  private async followOwn(ref: OwnImport) {
    const target = splitSpecifier(ref.specifier.replace(/^~/, ''))
    if (!target || this.ownNames.has(target.name) || NOT_FOR_BROWSERS.test(target.name)) return
    // Closest package.json first; anything undeclared is a path alias, a Node.js module…
    const owners = this.input.manifests.filter(m => !m.dir || ref.file.startsWith(`${m.dir}/`)).sort((a, b) => b.dir.length - a.dir.length)
    const owner = owners.find(m => target.name in allDependencies(m.manifest))
    if (!owner) return
    this.imported.add(target.name)
    this.importedBy(target.name, '')
    const pkg = await this.install(target.name, allDependencies(owner.manifest)[target.name], { path: owner.dir })
    if (!pkg) return
    this.direct.add(pkg.id)
    await this.enter(pkg, target.subpath, ref.names, ref.via)
  }

  /** Finds the version of a package used by a requester, and its files */
  private async install(name: string, range: string | undefined, from: Requester): Promise<Installed | undefined> {
    const fail = (reason: string) => {
      this.unresolved.set(name, reason)
      return undefined
    }
    if (this.input.isExcluded?.(name)) return undefined
    if (POLYFILL_PACKAGES[name]) {
      this.polyfills.add(name)
      return undefined
    }
    if (from.path !== undefined) {
      for (const path of installPaths(from.path, name)) {
        const pkg = await this.once(path, () => this.installLocal(name, path))
        if (pkg) return pkg
      }
    }
    const locked = this.input.lockfile?.find(name, range, from)
    if (this.isPrivate(name) || (locked && !locked.isPublic)) return fail('from a private registry')
    if (!locked && range && /^(git|github|gitlab|bitbucket|https?|file|link|portal|workspace|catalog|patch)[:+]|^[\w-]+\/[\w.-]+(#.*)?$/.test(range)) {
      return fail(`not from the npm registry (${range})`)
    }
    const target = locked ? { name: locked.name, range: locked.version } : parseAlias(name, range || '*')
    if (!VALID_NAME.test(target.name)) return fail('invalid package name')
    try {
      const pkg = await this.once(`${target.name}@${target.range}`, () => this.installRemote(target.name, target.range, locked?.path))
      return pkg ?? fail(`not found on npm (${target.name}@${target.range})`)
    } catch (e) {
      return fail(`could not be downloaded (${e instanceof Error ? e.message : e})`)
    }
  }

  private once(key: string, load: () => Promise<Installed | undefined>) {
    let pkg = this.installed.get(key)
    if (!pkg) this.installed.set(key, (pkg = load()))
    return pkg
  }

  private async installLocal(name: string, path: string): Promise<Installed | undefined> {
    const files = await this.input.packageFiles(path)
    if (!files) return undefined
    const manifest = JSON.parse(await this.input.readLocal(`${path}/package.json`)) as Manifest
    const version = manifest.version ?? '0.0.0'
    const realName = manifest.name ?? name
    return { id: `${realName}@${version}`, name: realName, version, manifest, files, path, read: file => this.input.readLocal(`${path}/${file}`) }
  }

  private async installRemote(name: string, range: string, path?: string): Promise<Installed | undefined> {
    // An exact version may be known already
    let record = await this.cached(`${name}@${range}`)
    if (!record) {
      const json = await this.limit(() => this.fetcher(`${CDN}/${name}@${encodeURIComponent(range)}/package.json`))
      if (!json) return undefined
      const manifest = JSON.parse(json) as Manifest
      const id = `${name}@${manifest.version}`
      if (id !== `${name}@${range}`) record = await this.cached(id)
      if (!record) {
        const listing = await this.limit(() => this.fetcher(`${API}/${id}?structure=flat`))
        if (!listing) return undefined
        const files = new Map((JSON.parse(listing).files as { name: string; size: number }[]).map(f => [f.name.replace(/^\//, ''), f.size]))
        record = { id, rules: this.input.rules.id, manifest, files, modules: new Map(), used: 0 }
      }
    }
    const { id, manifest, files } = record
    // Several ranges may lead to the same version
    const existing = this.remote.get(id)
    if (existing) return existing
    const read = (file: string) => this.limit(() => this.fetcher(`${CDN}/${id}/${file.split('/').map(encodeURIComponent).join('/')}`))
    const pkg: Installed = { id, name, version: manifest.version!, manifest, files, path, read, record }
    this.remote.set(id, pkg)
    return pkg
  }

  private async cached(id: string): Promise<PackageRecord | undefined> {
    const record = await this.input.cache?.get(id).catch(() => undefined)
    if (record && record.rules !== this.input.rules.id) return { ...record, rules: this.input.rules.id, modules: new Map() }
    return record
  }

  /** Stores the new scans, and refreshes the date of those used */
  async save() {
    const now = Date.now()
    const records = [...this.remote.values()].filter(p => p.changed || now - p.record!.used > REFRESH).map(p => ({ ...p.record!, used: now }))
    if (records.length) await this.input.cache?.put(records).catch(e => console.warn('Could not cache the dependency scans', e))
  }

  private async enter(pkg: Installed, subpath: string, names: Names, via: ImportRef['via']) {
    let file = resolveInPackage(pkg.manifest, pkg.files, subpath, via)
    // Folders with their own package.json ("pkg/sub/package.json")
    if (!file && subpath && !pkg.manifest.exports && pkg.files.has(`${subpath}/package.json`)) {
      const nested = JSON.parse((await pkg.read(`${subpath}/package.json`)) ?? '{}') as Manifest
      const entry = [nested.browser, nested.module, nested.main].find(f => typeof f === 'string')
      if (entry) file = resolveRelative(pkg.manifest, pkg.files, `${subpath}/package.json`, `./${entry}`, via)
    }
    if (file) await this.visit(pkg, file, names)
  }

  /** Reads and parses a file once */
  private load(pkg: Installed, file: string): Promise<CachedModule | undefined> {
    const key = `${pkg.id}/${file}`
    let module = this.contents.get(key)
    if (!module) {
      module = (async () => {
        const lang = LANG_BY_EXTENSION[extensionOf(file)]
        if (!lang || /\.d\.[cm]?ts$/.test(file) || (pkg.files.get(file) ?? 0) > MAX_SIZE) return undefined
        if (this.fileCount >= MAX_FILES) {
          this.truncated = true
          return undefined
        }
        this.fileCount++
        const cached = pkg.record?.modules.get(file)
        if (cached) return cached
        try {
          const content = await pkg.read(file)
          if (content === undefined) return undefined
          const info = parseModule(stripComments(content, lang), lang)
          if (content.includes('NODE_ENV')) info.imports = info.imports.filter(i => !isDevelopmentBuild(i))
          const loaded: CachedModule = { info, scan: scanFile(this.input.rules, file, content)! }
          pkg.record?.modules.set(file, loaded)
          pkg.changed = true
          return loaded
        } catch (e) {
          this.unresolved.set(pkg.name, `some files could not be read (${e instanceof Error ? e.message : e})`)
          return undefined
        }
      })()
      this.contents.set(key, module)
    }
    return module
  }

  private scan(pkg: Installed, file: string, scan: FileScan) {
    let s = this.scanned.get(pkg.id)
    if (!s) this.scanned.set(pkg.id, (s = { pkg, scanner: new Scanner(this.input.rules), files: new Set() }))
    if (s.files.has(file)) return
    s.files.add(file)
    s.scanner.add(file, scan)
    this.input.onProgress?.(this.scanned.size, this.fileCount)
  }

  /** `probing`: the names come from an `export *`, so the file may not have them */
  private async visit(pkg: Installed, file: string, names: Names, probing = false): Promise<void> {
    const key = `${pkg.id}/${file}`
    if (this.visited.has(key)) return
    const loaded = await this.load(pkg, file)
    if (!loaded || this.visited.has(key)) return
    const { info, scan } = loaded
    const next: Promise<void>[] = []

    if (names === '*' || !info.esm || !isPure(pkg.manifest, file)) {
      this.visited.add(key)
      this.scan(pkg, file, scan)
      for (const i of info.imports) next.push(this.follow(pkg, file, i))
      for (const r of info.reexports) next.push(this.follow(pkg, file, { specifier: r.specifier, names: r.local === '*' ? '*' : [r.local], via: 'import' }))
      for (const s of info.stars) next.push(this.follow(pkg, file, { specifier: s, names: '*', via: 'import' }))
      await Promise.all(next)
      return
    }

    // Tree shaking: only follow what provides the imported names
    const missing: string[] = []
    let usesOwnCode = false
    for (const name of names) {
      const nameKey = `${key}#${name}${probing ? '?' : ''}`
      if (this.visited.has(nameKey)) continue
      this.visited.add(nameKey)
      const reexports = info.reexports.filter(r => r.exported === name)
      if (reexports.length) {
        for (const r of reexports) next.push(this.follow(pkg, file, { specifier: r.specifier, names: r.local === '*' ? '*' : [r.local], via: 'import' }))
      } else if (info.exports.has(name)) usesOwnCode = true
      else if (name !== 'default' && info.stars.length) missing.push(name)
      else if (!probing) usesOwnCode = true
    }
    if (missing.length) for (const s of info.stars) next.push(this.follow(pkg, file, { specifier: s, names: missing, via: 'import' }, true))
    if (usesOwnCode && !this.visited.has(`${key}#`)) {
      this.visited.add(`${key}#`)
      this.scan(pkg, file, scan)
      for (const i of info.imports) next.push(this.follow(pkg, file, i))
    }
    await Promise.all(next)
  }

  private async follow(pkg: Installed, file: string, ref: ImportRef, probing = false): Promise<void> {
    let specifier = ref.specifier
    if (specifier.startsWith('#')) {
      const target = resolveInternal(pkg.manifest, specifier, ref.via)
      if (!target) return
      if (target.startsWith('./')) {
        const resolved = resolveRelative(pkg.manifest, pkg.files, '', target, ref.via)
        return resolved ? this.visit(pkg, resolved, ref.names, probing) : undefined
      }
      specifier = target
    }
    const isRelative = specifier.startsWith('.')
    if (isRelative || (ref.via === 'css' && !specifier.startsWith('~'))) {
      const resolved = resolveRelative(pkg.manifest, pkg.files, file, specifier, ref.via)
      if (resolved) return this.visit(pkg, resolved, ref.names, probing)
      if (isRelative) return
    }
    const { browser } = pkg.manifest
    if (browser && typeof browser === 'object') {
      const mapped = (browser as Record<string, unknown>)[specifier]
      if (mapped === false) return
      if (typeof mapped === 'string') {
        if (mapped.startsWith('.')) {
          const resolved = resolveRelative(pkg.manifest, pkg.files, '', mapped, ref.via)
          return resolved ? this.visit(pkg, resolved, ref.names, probing) : undefined
        }
        specifier = mapped
      }
    }
    if (ref.via !== 'css' && MAY_BE_NODE.test(`'${specifier}'`)) this.builtins.set(pkg.name, [...(this.builtins.get(pkg.name) ?? []), { ...ref, specifier }])
    const target = splitSpecifier(specifier.replace(/^~/, ''))
    if (!target || this.ownNames.has(target.name)) return
    if (target.name === pkg.name) return this.enter(pkg, target.subpath, ref.names, ref.via)
    const { dependencies, optionalDependencies, peerDependencies } = pkg.manifest
    let range = dependencies?.[target.name] ?? optionalDependencies?.[target.name]
    let from: Requester = { path: pkg.path, id: pkg.id }
    if (range === undefined) {
      // Neither declared nor a peer: Node.js module or optional integration
      if (peerDependencies?.[target.name] === undefined) return
      // A peer is provided by the project, and optional peers may be missing
      const owner = this.input.manifests.find(m => target.name in allDependencies(m.manifest))
      if (owner) {
        range = allDependencies(owner.manifest)[target.name]
        from = { path: owner.dir }
      } else {
        const found = this.input.lockfile?.find(target.name, peerDependencies[target.name], from)
        if (!found) return
        range = peerDependencies[target.name]
      }
    }
    this.importedBy(target.name, pkg.name)
    const dep = await this.install(target.name, range, from)
    if (!dep) return
    if (dep.id !== pkg.id) this.usedBy.set(dep.id, (this.usedBy.get(dep.id) ?? new Set()).add(pkg.id))
    await this.enter(dep, target.subpath, ref.names, ref.via)
  }
}

/** Runtime modules that compilers import in the compiled files, although the sources do not mention them */
export function implicitImports(files: string[]): OwnImport[] {
  const implicit: OwnImport[] = []
  const add = (test: RegExp, specifiers: string[]) => {
    const file = files.find(f => test.test(f))
    if (file) for (const specifier of specifiers) implicit.push({ specifier, names: '*', via: 'import', file })
  }
  add(/\.[jt]sx$/, ['react/jsx-runtime', 'preact/jsx-runtime', 'solid-js/web'])
  add(/\.vue$/, ['vue'])
  add(/\.svelte$/, ['svelte/internal/client', 'svelte/internal'])
  return implicit
}

export async function auditDependencies(
  input: DependenciesInput,
): Promise<{ report: DependenciesReport; findings: PackageFindings[]; polyfills: string[]; defines: Set<string> }> {
  const walker = new Walker(input)
  await walker.walk()
  await walker.save()
  const scanned = [...walker.scanned.values()].sort((a, b) => a.pkg.id.localeCompare(b.pkg.id))
  const polyfills = [...walker.polyfills]
  // Objects often come from another package: renderer.getSize() is the one of three
  const defines = new Set(scanned.flatMap(({ scanner }) => [...scanner.defines]))
  const ownNames = new Set(input.manifests.map(m => m.manifest.name))
  const declared = new Set(input.manifests.flatMap(m => Object.keys(m.manifest.dependencies ?? {})))
  return {
    report: {
      packages: scanned.map(({ pkg, files }) => {
        const direct = walker.direct.has(pkg.id)
        return { name: pkg.name, version: pkg.version, direct, usedBy: direct ? undefined : [...(walker.usedBy.get(pkg.id) ?? [])].sort(), files: files.size }
      }),
      unresolved: [...walker.unresolved].map(([name, reason]) => ({ name, reason })).sort((a, b) => a.name.localeCompare(b.name)),
      notImported: [...declared].filter(n => !walker.imported.has(n) && !ownNames.has(n) && !n.startsWith('@types/')).sort(),
      lockfile: input.lockfile?.file,
      nodeOnly: walker.nodeOnly(),
      truncated: walker.truncated || undefined,
    },
    findings: scanned.map(({ pkg, scanner }) => ({ id: pkg.id, url: viewUrl(pkg), findings: scanner.results(input.dependencyNames, polyfills, defines).filter(f => !BUNDLED_AWAY.has(f.feature)) })),
    polyfills,
    defines,
  }
}
