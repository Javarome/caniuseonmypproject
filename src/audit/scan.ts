import type { DynamicRule } from './bcd-rules'
import { API_IDENTIFIERS, GRACEFUL_CSS, guardPatterns, POLYFILL_PACKAGES, polyfillServiceFeatures } from './mitigations'
import { LANG_BY_EXTENSION, PREPROCESSED_CSS, RULES, type Lang, type Rule, type RuleKind } from './rules'

export interface Occurrence {
  file: string
  line: number
  snippet: string
}

/** How the code copes with the feature where it is not supported */
export interface Mitigation {
  type: 'polyfill' | 'guard' | 'graceful' | 'manual'
  /** Package name, feature-detection snippet… */
  detail: string
  file?: string
  line?: number
}

export interface Finding {
  feature: string
  kind: RuleKind
  /** Total number of matches */
  count: number
  /** First occurrences, as evidence */
  occurrences: Occurrence[]
  mitigations?: Mitigation[]
}

export interface Tooling {
  /** Build tools that transpile JS syntax down to the targets */
  transpilers: string[]
  /** Tools adding CSS vendor prefixes */
  prefixers: string[]
  /** Polyfill libraries */
  polyfills: string[]
}

export interface ScanResult {
  filesScanned: number
  findings: Finding[]
  /** Browserslist query declared in the scanned sources, if any */
  declaredQuery?: string
  declaredQueryFile?: string
  tooling: Tooling
}

const MAX_OCCURRENCES = 5

const EXCLUDED_DIR = /(^|\/)(node_modules|bower_components|dist|build|out|coverage|vendor|\.git|\.next|\.nuxt|\.svelte-kit|\.output|\.cache|__tests__|__mocks__|tests?|spec|e2e|cypress|playwright|scripts|\.storybook)\//
const EXCLUDED_FILE = /\.(min|test|spec|stories|story|d)\.[a-z]+$|(^|\/)[\w.-]+\.config\.[cm]?[jt]s$/

export function extensionOf(path: string): string {
  const m = path.match(/\.([a-z0-9]+)$/i)
  return m ? m[1]!.toLowerCase() : ''
}

/** Whether a file is part of what ships to browsers and is worth scanning */
export function isScannable(path: string): boolean {
  return extensionOf(path) in LANG_BY_EXTENSION && !EXCLUDED_DIR.test(path) && !EXCLUDED_FILE.test(path)
}

/** Replaces comments by spaces, keeping line breaks so line numbers stay right */
export function stripComments(content: string, lang: Lang): string {
  const blank = (s: string) => s.replace(/[^\n]/g, ' ')
  let out = content.replace(/\/\*[\s\S]*?\*\//g, blank)
  if (lang === 'js' || lang === 'css') out = out.replace(/(^|[^:"'`\\/])\/\/[^\n]*/g, (m, before: string) => before + blank(m.slice(before.length)))
  if (lang === 'html') out = out.replace(/<!--[\s\S]*?-->/g, blank)
  return out
}

interface CompiledRule extends Rule {
  global: RegExp
}

const COMPILED: CompiledRule[] = RULES.map(r => ({ ...r, global: new RegExp(r.pattern.source, r.pattern.flags.replace('g', '') + 'g') }))

function lineStarts(content: string): number[] {
  const starts = [0]
  for (let i = 0; i < content.length; i++) if (content.charCodeAt(i) === 10) starts.push(i + 1)
  return starts
}

function lineAt(starts: number[], index: number): number {
  let lo = 0
  let hi = starts.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (starts[mid]! <= index) lo = mid
    else hi = mid - 1
  }
  return lo + 1
}

interface Located {
  text: string
  file: string
  line: number
}

/** Feature-detection patterns of a global name, with the word that must appear in the file for them to match */
interface Guard {
  feature: string
  needle: string
  patterns: RegExp[]
}

const guardsOf = (feature: string, idents: string[]): Guard[] =>
  idents.map(ident => ({ feature, needle: ident.split('.').pop()!, patterns: guardPatterns(ident).map(r => new RegExp(r.source, 'g')) }))

const STATIC_GUARDS: Guard[] = Object.entries(API_IDENTIFIERS).flatMap(([feature, idents]) => guardsOf(feature, idents))

/** Words of a file, used to pre-filter generated rules ("color-mix" also yields "color" and "mix") */
function wordsOf(code: string): Set<string> {
  const words = new Set<string>()
  for (const w of code.match(/[A-Za-z_$][\w$-]*/g) ?? []) {
    words.add(w)
    if (w.includes('-')) for (const part of w.split('-')) words.add(part)
  }
  return words
}

const toGlobal = (r: RegExp) => new RegExp(r.source, r.flags.replace('g', '') + 'g')

const CSS_PATTERNS_BY_FEATURE = new Map<string, RegExp[]>()
for (const r of RULES) {
  if (r.kind !== 'css' || r.block) continue
  CSS_PATTERNS_BY_FEATURE.set(r.feature, [...(CSS_PATTERNS_BY_FEATURE.get(r.feature) ?? []), r.pattern])
}

/** npm package name from an import specifier ("@scope/pkg/sub" → "@scope/pkg") */
function packageName(specifier: string): string | undefined {
  if (/^[./]|^[a-z]+:/i.test(specifier)) return undefined
  const parts = specifier.split('/')
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
}

export class Scanner {
  /** Generated rules indexed by needle, and those without one */
  private byNeedle = new Map<string, CompiledRule[]>()
  private unfiltered: CompiledRule[] = []
  private guardList: Guard[]
  private cssPatterns: Map<string, RegExp[]>

  /** `extraRules`: rules generated from MDN data (see bcd-rules.ts) */
  constructor(extraRules: DynamicRule[] = []) {
    this.guardList = [...STATIC_GUARDS]
    this.cssPatterns = new Map(CSS_PATTERNS_BY_FEATURE)
    for (const r of extraRules) {
      const compiled: CompiledRule = { ...r, global: toGlobal(r.pattern) }
      if (r.needle) this.byNeedle.set(r.needle, [...(this.byNeedle.get(r.needle) ?? []), compiled])
      else this.unfiltered.push(compiled)
      if (r.idents) this.guardList.push(...guardsOf(r.feature, r.idents))
      if (r.kind === 'css') this.cssPatterns.set(r.feature, [...(this.cssPatterns.get(r.feature) ?? []), r.pattern])
    }
  }

  private findings = new Map<string, Finding>()
  /** Features with at least one occurrence that does not degrade gracefully */
  private notGraceful = new Set<string>()
  private supportsConditions: Located[] = []
  private guards = new Map<string, Located>()
  private imports = new Map<string, Located>()
  private services: { features: string[]; src: Located }[] = []
  filesScanned = 0

  /** Scans one source file and accumulates its findings */
  scan(path: string, content: string) {
    const ext = extensionOf(path)
    const lang = LANG_BY_EXTENSION[ext]
    if (!lang) return
    this.filesScanned++
    const code = stripComments(content, lang)
    const starts = lineStarts(code)
    const lines = content.split('\n')
    const record = (rule: Rule, index: number) => {
      const line = lineAt(starts, index)
      let f = this.findings.get(rule.feature)
      if (!f) this.findings.set(rule.feature, (f = { feature: rule.feature, kind: rule.kind, count: 0, occurrences: [] }))
      // A feature detected as both syntax and API/CSS is reported with the more significant kind
      if (f.kind === 'syntax' && rule.kind !== 'syntax') f.kind = rule.kind
      if (rule.kind === 'api' || rule.kind === 'syntax') this.notGraceful.add(rule.feature)
      f.count++
      if (f.occurrences.length < MAX_OCCURRENCES && !f.occurrences.some(o => o.file === path && o.line === line)) {
        f.occurrences.push({ file: path, line, snippet: (lines[line - 1] ?? '').trim().slice(0, 160) })
      }
    }
    for (const rule of COMPILED) {
      if (!rule.lang.includes(lang)) continue
      if (rule.feature === 'css-nesting' && PREPROCESSED_CSS.has(ext)) continue
      if (rule.block) {
        for (const m of code.matchAll(/\{([^{}]*)\}/g)) {
          const block = m[1]!
          if (rule.pattern.test(block) && (rule.all ?? []).every(p => p.test(block))) record(rule, m.index!)
        }
        continue
      }
      rule.global.lastIndex = 0
      for (const m of code.matchAll(rule.global)) record(rule, m.index!)
    }
    const words = wordsOf(code)
    const candidates = [...this.unfiltered]
    for (const w of words) {
      const rules = this.byNeedle.get(w)
      if (rules) candidates.push(...rules)
    }
    for (const rule of candidates) {
      if (!rule.lang.includes(lang)) continue
      rule.global.lastIndex = 0
      for (const m of code.matchAll(rule.global)) record(rule, m.index!)
    }
    this.collectMitigations(path, lang, code, starts, words)
  }

  /** Records feature detection, imports and polyfill scripts found in a file */
  private collectMitigations(file: string, lang: Lang, code: string, starts: number[], words: Set<string>) {
    const at = (text: string, index: number): Located => ({ text: text.trim().slice(0, 120), file, line: lineAt(starts, index) })
    for (const m of code.matchAll(/@supports\s+([^{;]+)\{/g)) this.supportsConditions.push(at(m[1]!, m.index!))
    if (lang === 'css') return
    // CSS.supports('display', 'grid') or CSS.supports('(display: grid)')
    for (const m of code.matchAll(/CSS\.supports\(\s*(['"`])([^'"`]+)\1\s*(?:,\s*(['"`])([^'"`]*)\3)?\s*\)/g)) {
      this.supportsConditions.push(at(m[4] !== undefined ? `${m[2]}: ${m[4]}` : m[2]!, m.index!))
    }
    for (const { feature, needle, patterns } of this.guardList) {
      if (this.guards.has(feature) || !words.has(needle)) continue
      for (const p of patterns) {
        p.lastIndex = 0
        const m = p.exec(code)
        if (m) {
          this.guards.set(feature, at(m[0], m.index))
          break
        }
      }
    }
    for (const m of code.matchAll(/(?:\bimport\s+(?:[\w${}\s,*]+\s+from\s+)?|\brequire\(\s*|\bimport\(\s*)['"]([^'"]+)['"]/g)) {
      const pkg = packageName(m[1]!)
      if (pkg && POLYFILL_PACKAGES[pkg] && !this.imports.has(pkg)) this.imports.set(pkg, at(m[0], m.index!))
    }
    for (const m of code.matchAll(/<script[^>]+src\s*=\s*["']([^"']+)["']/g)) {
      const features = polyfillServiceFeatures(m[1]!)
      if (features) this.services.push({ features, src: at(m[1]!, m.index!) })
    }
  }

  /** Findings with their mitigations; `dependencies` are the package.json dependency names */
  results(dependencies: string[] = []): Finding[] {
    const polyfills = new Map<string, Mitigation[]>()
    const addPolyfill = (feature: string, m: Mitigation) => polyfills.set(feature, [...(polyfills.get(feature) ?? []), m])
    for (const dep of dependencies) for (const f of POLYFILL_PACKAGES[dep] ?? []) addPolyfill(f, { type: 'polyfill', detail: dep, file: 'package.json' })
    for (const [pkg, loc] of this.imports) {
      if (dependencies.includes(pkg)) continue
      for (const f of POLYFILL_PACKAGES[pkg]!) addPolyfill(f, { type: 'polyfill', detail: pkg, file: loc.file, line: loc.line })
    }
    for (const { features, src } of this.services) for (const f of features) addPolyfill(f, { type: 'polyfill', detail: src.text, file: src.file, line: src.line })

    for (const f of this.findings.values()) {
      const mitigations: Mitigation[] = [...(polyfills.get(f.feature) ?? [])]
      const guard = this.guards.get(f.feature)
      if (guard) mitigations.push({ type: 'guard', detail: guard.text, file: guard.file, line: guard.line })
      const cssPatterns = this.cssPatterns.get(f.feature) ?? []
      const supports = this.supportsConditions.find(c => cssPatterns.some(p => p.test(c.text)))
      if (supports) mitigations.push({ type: 'guard', detail: `@supports ${supports.text}`, file: supports.file, line: supports.line })
      if (GRACEFUL_CSS.has(f.feature) && !this.notGraceful.has(f.feature)) {
        mitigations.push({ type: 'graceful', detail: 'ignored by browsers that do not support it' })
      }
      f.mitigations = mitigations.length ? mitigations : undefined
    }
    return [...this.findings.values()].sort((a, b) => b.count - a.count)
  }
}

const TRANSPILERS = ['typescript', '@babel/core', 'babel-core', 'esbuild', '@swc/core', 'vite', 'webpack', 'rollup', 'parcel', 'next', 'nuxt', '@angular/core', 'react-scripts', '@sveltejs/kit', 'astro']
const PREFIXERS = ['autoprefixer', 'postcss-preset-env', 'lightningcss']
const POLYFILLS = ['core-js', '@babel/polyfill', 'whatwg-fetch', 'regenerator-runtime', '@vitejs/plugin-legacy', 'polyfill-library']

/** Detects build tooling from a package.json content */
export function detectTooling(packageJson: string | undefined): Tooling {
  const tooling: Tooling = { transpilers: [], prefixers: [], polyfills: [] }
  if (!packageJson) return tooling
  try {
    const pkg = JSON.parse(packageJson)
    const deps = new Set(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies }))
    tooling.transpilers = TRANSPILERS.filter(d => deps.has(d))
    tooling.prefixers = PREFIXERS.filter(d => deps.has(d))
    tooling.polyfills = POLYFILLS.filter(d => deps.has(d))
  } catch {
    // Invalid package.json: no tooling info
  }
  return tooling
}
