import { LANG_BY_EXTENSION, PREPROCESSED_CSS, RULES, type Lang, type Rule, type RuleKind } from './rules'

export interface Occurrence {
  file: string
  line: number
  snippet: string
}

export interface Finding {
  feature: string
  kind: RuleKind
  /** Total number of matches */
  count: number
  /** First occurrences, as evidence */
  occurrences: Occurrence[]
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

export class Scanner {
  private findings = new Map<string, Finding>()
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
  }

  get results(): Finding[] {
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
