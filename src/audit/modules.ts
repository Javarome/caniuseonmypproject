import type { Lang } from './rules'

/** Names imported from a module: '*' when everything (or an unknown part) of it is used */
export type Names = '*' | string[]

export interface ImportRef {
  specifier: string
  names: Names
  /** How the module is loaded, which selects its `exports` conditions */
  via: 'import' | 'require' | 'css'
}

export interface ModuleInfo {
  esm: boolean
  imports: ImportRef[]
  /** `export { local as exported } from 'specifier'` (local is '*' for a namespace) */
  reexports: { specifier: string; local: string; exported: string }[]
  /** `export * from 'specifier'` */
  stars: string[]
  /** Names exported by the module itself */
  exports: Set<string>
}

/** Parses "a, b as c, type D" into pairs of names, without types */
function parseNames(list: string): { from: string; to: string }[] {
  return list
    .split(',')
    .map(s => s.trim())
    .filter(s => s && !/^type\s+(?!as\b)/.test(s))
    .map(s => {
      const [from, to] = s.split(/\s+as\s+/)
      return { from: from!.trim(), to: (to ?? from!).trim() }
    })
}

/** Finds the imports and exports of a source file (with its comments already stripped) */
export function parseModule(code: string, lang: Lang): ModuleInfo {
  const info: ModuleInfo = { esm: false, imports: [], reexports: [], stars: [], exports: new Set() }
  if (lang !== 'js') {
    for (const m of code.matchAll(/@(?:import|use|forward)\s+(?:\([^)]*\)\s*)?(?:url\(\s*)?["']?([^"')\s;]+)/g)) {
      info.imports.push({ specifier: m[1]!, names: '*', via: 'css' })
    }
  }
  if (lang === 'css') return info

  for (const m of code.matchAll(/(?<![\w$.@])import\b\s*(type\s+(?!from\b|,))?([\w$*{}\s,]*?)\s*(?:\bfrom\s*|(?<=\})from\s*)?["']([^"'\n]+)["']/g)) {
    info.esm = true
    const clause = m[2]!.trim()
    if (m[1]) continue
    if (!clause || clause.includes('*')) {
      info.imports.push({ specifier: m[3]!, names: '*', via: 'import' })
      continue
    }
    const names = parseNames(clause.match(/\{([^}]*)\}/)?.[1] ?? '').map(n => n.from)
    if (/^[\w$]/.test(clause)) names.unshift('default')
    // `import { type A } from 'x'` and `import {} from 'x'` import nothing at runtime
    if (names.length) info.imports.push({ specifier: m[3]!, names, via: 'import' })
  }
  for (const m of code.matchAll(/(?<![\w$.])export\s*(type\s*)?(?:\*\s*(?:as\s+([\w$]+)\s*)?|\{([^}]*)\}\s*)from\s*["']([^"'\n]+)["']/g)) {
    info.esm = true
    if (m[1]) continue
    const specifier = m[4]!
    if (m[3] !== undefined) for (const n of parseNames(m[3])) info.reexports.push({ specifier, local: n.from, exported: n.to })
    else if (m[2]) info.reexports.push({ specifier, local: '*', exported: m[2] })
    else info.stars.push(specifier)
  }
  for (const m of code.matchAll(/(?<![\w$.])export\s*\{([^}]*)\}(?!\s*from\b)/g)) {
    info.esm = true
    for (const n of parseNames(m[1]!)) info.exports.add(n.to)
  }
  for (const m of code.matchAll(/(?<![\w$.])export\s+(?:async\s+)?(?:function\b\s*\*?|class\b|const\b|let\b|var\b|enum\b)\s*([\w$]+)/g)) {
    info.esm = true
    info.exports.add(m[1]!)
  }
  if (/(?<![\w$.])export\s+default\b/.test(code)) {
    info.esm = true
    info.exports.add('default')
  }
  for (const m of code.matchAll(/(?<![\w$.])(import|require)\s*\(\s*["'`]([^"'`\n$]+)["'`]\s*\)/g)) {
    info.imports.push({ specifier: m[2]!, names: '*', via: m[1] as 'import' | 'require' })
  }
  // Workers and worklets
  for (const m of code.matchAll(/new\s+URL\(\s*["']([^"'\n]+\.[cm]?[jt]s)["']\s*,\s*import\.meta\.url/g)) {
    info.imports.push({ specifier: /^\.{0,2}\//.test(m[1]!) ? m[1]! : `./${m[1]}`, names: '*', via: 'import' })
  }
  return info
}

/** npm package name and subpath from an import specifier ("@scope/pkg/sub" → "@scope/pkg", "sub") */
export function splitSpecifier(specifier: string): { name: string; subpath: string } | undefined {
  const m = specifier.replace(/[?].*$/, '').match(/^((?:@[\w.~-]+\/)?[\w~-][\w.~-]*)(?:\/(.*))?$/)
  return m ? { name: m[1]!, subpath: m[2] ?? '' } : undefined
}

/** The part of a package.json needed to resolve its modules */
export interface Manifest {
  name?: string
  version?: string
  main?: unknown
  module?: unknown
  browser?: unknown
  style?: unknown
  exports?: unknown
  imports?: unknown
  sideEffects?: unknown
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
}

/** Conditions of a production browser bundle */
const CONDITIONS: Record<ImportRef['via'], string[]> = {
  import: ['browser', 'import', 'module', 'svelte', 'production', 'default'],
  require: ['browser', 'require', 'module', 'production', 'default'],
  css: ['style', 'sass', 'browser', 'import', 'production', 'default'],
}

function pickCondition(target: unknown, conditions: string[]): string | undefined {
  if (typeof target === 'string') return target
  if (Array.isArray(target)) {
    for (const t of target) {
      const found = pickCondition(t, conditions)
      if (found) return found
    }
    return undefined
  }
  if (target && typeof target === 'object') {
    for (const [condition, t] of Object.entries(target)) {
      if (!conditions.includes(condition)) continue
      const found = pickCondition(t, conditions)
      if (found) return found
    }
  }
  return undefined
}

/** Resolves a key ("./sub", "#internal") in the `exports` or `imports` of a package.json */
export function resolveExports(map: unknown, key: string, conditions: string[]): string | undefined {
  const isSubpathMap = !!map && typeof map === 'object' && !Array.isArray(map) && Object.keys(map).some(k => /^[.#]/.test(k))
  if (!isSubpathMap) return key === '.' ? pickCondition(map, conditions) : undefined
  const entries = map as Record<string, unknown>
  if (key in entries) return pickCondition(entries[key], conditions)
  const patterns = Object.keys(entries)
    .filter(k => k.includes('*') || k.endsWith('/'))
    .sort((a, b) => b.split('*')[0]!.length - a.split('*')[0]!.length)
  for (const pattern of patterns) {
    const [before, after = ''] = pattern.split('*') as [string, string?]
    if (!key.startsWith(before) || !key.endsWith(after) || key.length < before.length + after.length) continue
    const matched = key.slice(before.length, key.length - after.length)
    const target = pickCondition(entries[pattern], conditions)
    if (target) return pattern.includes('*') ? target.replaceAll('*', matched) : target + matched
  }
  return undefined
}

/** Normalizes "a/./b/../c" to "a/c"; undefined when it leaves the package */
export function normalizePath(path: string): string | undefined {
  const out: string[] = []
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    if (part !== '..') out.push(part)
    else if (!out.pop()) return undefined
  }
  return out.join('/')
}

const JS_SUFFIXES = ['', '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '/index.js', '/index.mjs', '/index.cjs', '/index.ts']
const CSS_SUFFIXES = ['', '.css', '.scss', '.sass', '.less', '/index.css', '/index.scss', '/_index.scss']

function findFile(files: { has(path: string): boolean }, path: string, via: ImportRef['via']): string | undefined {
  const base = normalizePath(path)
  if (base === undefined) return undefined
  for (const suffix of via === 'css' ? CSS_SUFFIXES : JS_SUFFIXES) {
    const file = normalizePath(base + suffix)!
    if (files.has(file)) return file
    // Sass partials
    if (via === 'css' && suffix.startsWith('.')) {
      const partial = file.replace(/([^/]+)$/, '_$1')
      if (files.has(partial)) return partial
    }
  }
  return undefined
}

/** Applies the `browser` map of a package.json to a resolved file; false when the file is excluded from browsers */
function browserFile(manifest: Manifest, files: { has(path: string): boolean }, file: string): string | false {
  const map = manifest.browser
  if (!map || typeof map !== 'object') return file
  for (const [key, value] of Object.entries(map)) {
    if (!key.startsWith('.') || findFile(files, key, 'import') !== file) continue
    return value === false ? false : typeof value === 'string' ? (findFile(files, value, 'import') ?? file) : file
  }
  return file
}

/** File loaded by a browser bundle for a package's entry point or subpath */
export function resolveInPackage(manifest: Manifest, files: { has(path: string): boolean }, subpath: string, via: ImportRef['via']): string | undefined {
  let file: string | undefined
  if (manifest.exports !== undefined && manifest.exports !== null) {
    const key = subpath ? `./${subpath}` : '.'
    // Some packages only expose the other module format
    const target =
      resolveExports(manifest.exports, key, CONDITIONS[via]) ?? resolveExports(manifest.exports, key, [...CONDITIONS[via], 'import', 'require'])
    if (target) file = findFile(files, target, via)
    // Stylesheets are often imported although not exported
    else if (via === 'css' && subpath) file = findFile(files, subpath, via)
  } else if (subpath) {
    file = findFile(files, subpath, via)
  } else if (via !== 'css') {
    for (const field of [manifest.browser, manifest.module, manifest.main, 'index.js']) {
      if (typeof field !== 'string' || !field) continue
      file = findFile(files, field, via)
      if (file) break
    }
  }
  if (!file && !subpath && via === 'css') {
    for (const field of [manifest.style, manifest.main, 'index.css']) {
      if (typeof field === 'string' && /\.(css|s[ac]ss|less)$/.test(field)) file ??= findFile(files, field, via)
    }
  }
  return file ? browserFile(manifest, files, file) || undefined : undefined
}

/** File for a relative import between two files of a package */
export function resolveRelative(manifest: Manifest, files: { has(path: string): boolean }, from: string, specifier: string, via: ImportRef['via']): string | undefined {
  const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/')) : ''
  const file = findFile(files, `${dir}/${specifier.replace(/[?#].*$/, '')}`, via)
  return file ? browserFile(manifest, files, file) || undefined : undefined
}

/** Target of an internal import ("#internal"), relative to the package root or a package name */
export function resolveInternal(manifest: Manifest, specifier: string, via: ImportRef['via']): string | undefined {
  return resolveExports(manifest.imports, specifier, CONDITIONS[via])
}

/** Whether bundlers may drop the unused exports of a file (`sideEffects` of package.json) */
export function isPure(manifest: Manifest, file: string): boolean {
  const { sideEffects } = manifest
  if (sideEffects === false) return true
  if (!Array.isArray(sideEffects)) return false
  return !sideEffects.some(glob => {
    if (typeof glob !== 'string') return true
    const pattern = glob.replace(/^\.?\//, '')
    const source = pattern
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*\/|\*\*|\*/g, m => (m === '**/' ? '(?:.*/)?' : m === '**' ? '.*' : '[^/]*'))
    return new RegExp(`^${pattern.includes('/') ? '' : '(?:.*/)?'}${source}$`).test(file)
  })
}
