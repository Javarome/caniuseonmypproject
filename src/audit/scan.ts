import type { DynamicRule } from './bcd-rules'
import type { DependenciesReport } from './dependencies'
import { API_IDENTIFIERS, API_MEMBERS, checkText, GRACEFUL_API, GRACEFUL_CSS, guardPatterns, memberGuardPatterns, POLYFILL_PACKAGES, polyfillServiceFeatures } from './mitigations'
import { LANG_BY_EXTENSION, PREPROCESSED_CSS, RULES, type Lang, type Member, type Rule, type RuleKind } from './rules'

export interface Occurrence {
  file: string
  line: number
  snippet: string
  /** Standard API recognized there, when known */
  api?: string
  /** Dependency ("name@version") containing the file, undefined for the project's own code */
  package?: string
  /** Link to the file, for dependencies */
  url?: string
}

/** How the code copes with the feature where it is not supported */
export interface Mitigation {
  type: 'polyfill' | 'guard' | 'graceful' | 'manual' | 'accepted'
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
  /** How the code copes with the feature, when all the code using it does */
  mitigations?: Mitigation[]
  /** Dependencies ("name@version") using the feature */
  packages?: string[]
  /** Only dependencies use the feature, not the project's own code */
  onlyInPackages?: boolean
}

export interface Tooling {
  /** Build tools that transpile JS syntax down to the targets */
  transpilers: string[]
  /** Tools adding CSS vendor prefixes */
  prefixers: string[]
  /** Polyfill libraries */
  polyfills: string[]
  /** Transpilers that also process the code of dependencies */
  dependencyTranspilers?: string[]
}

export interface ScanResult {
  filesScanned: number
  findings: Finding[]
  /** Browserslist query declared in the scanned sources, if any */
  declaredQuery?: string
  declaredQueryFile?: string
  tooling: Tooling
  /** Audit of the runtime dependencies, unless disabled */
  dependencies?: DependenciesReport
}

/** Lines kept by file (cached scans were made with it) */
const MAX_LINES = 5
/** Occurrences kept by feature while scanning */
const MAX_OCCURRENCES = 100
const MAX_SNIPPET = 160

export const EXCLUDED_DIR = /(^|\/)(node_modules|bower_components|dist|build|out|coverage|vendor|\.git|\.next|\.nuxt|\.svelte-kit|\.output|\.cache|__tests__|__mocks__|mocks|tests?|testing|spec|e2e|cypress|playwright|scripts|\.storybook)\//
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

/**
 * The parts of a page that each kind of rule applies to, at the same positions: styles for CSS (so that `Math.round()` in a
 * script is not taken for a CSS value), everything but styles for scripts
 */
function pageParts(code: string): { css: string; js: string } {
  let css = ''
  let js = ''
  let end = 0
  const blank = (s: string) => s.replace(/[^\n]/g, ' ')
  for (const m of code.matchAll(/(<style\b[^>]*>)([\s\S]*?)<\/style\s*>|(?<![\w-])style\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const before = code.slice(end, m.index)
    end = m.index + m[0].length
    css += blank(before)
    js += before
    if (m[1] !== undefined) {
      css += blank(m[1]) + m[2] + blank(m[0].slice(m[1].length + m[2]!.length))
      js += blank(m[0])
    } else {
      // An attribute is like a block of declarations
      const value = m[3] ?? m[4]!
      css += `${blank(m[0].slice(0, -value.length - 2))}{${value}}`
      js += m[0]
    }
  }
  return { css: css + blank(code.slice(end)), js: js + code.slice(end) }
}

interface CompiledRule extends Rule {
  global: RegExp
  /** Matches files that declare the global looked for, which is then something else */
  owned?: RegExp
}

/** Declaration or import of a name, unless it is an alias of the global */
function ownedPattern(name: string): RegExp {
  const id = name.replace(/\$/g, '\\$&')
  const notGlobal = '(?!\\s*(?::[^=]+)?=\\s*\\(?\\s*(?:window|self|globalThis|global|typeof)\\b)'
  return new RegExp(`\\b(?:class|function|var|let|const)\\s+${id}(?![\\w$])${notGlobal}|\\bimport\\b[^;'"()]*[{,\\s]${id}(?![\\w$])[^;'"()]*\\bfrom\\b`)
}

/** Whether code defines its own member of that name: a method, an accessor, or a function assigned to a property */
function definesMember(code: string, name: string): boolean {
  const id = name.replace(/\$/g, '\\$&')
  return new RegExp(
    `(?<![\\w$.])(?<!\\b(?:new|return|await|function)\\s+)${id}\\s*(?:<[^<>()]*>)?\\((?:[^()]|\\((?:[^()]|\\([^()]*\\))*\\))*\\)\\s*(?::[^{};=()]{1,80})?\\{` +
      `|(?<![\\w$])${id}["']?\\s*[:=]\\s*(?:async\\s+)?(?:function\\b|[\\w$]+\\s*=>|\\([^()]*\\)\\s*=>)` +
      `|\\bthis\\.${id}\\s*=(?!=)`,
  ).test(code)
}

/** Global constructors that a curated rule looks for */
const ownedGlobals = (r: Rule) => (r.kind === 'api' ? (API_IDENTIFIERS[r.feature] ?? []).filter(i => /^[A-Z]\w+$/.test(i)) : [])

const COMPILED: CompiledRule[] = RULES.map(r => {
  const owned = ownedGlobals(r).map(name => ownedPattern(name).source)
  return { ...r, global: new RegExp(r.pattern.source, r.pattern.flags.replace('g', '') + 'g'), owned: owned.length ? new RegExp(owned.join('|')) : undefined }
})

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
  member?: boolean
}

const guardsOf = (feature: string, idents: string[]): Guard[] =>
  idents.map(ident => ({ feature, needle: ident.split('.').pop()!, patterns: guardPatterns(ident) }))

/** Checks that an object has a member before using it */
const memberGuard = (feature: string, name: string, member = true): Guard => ({ feature, needle: name, member, patterns: memberGuardPatterns(name) })

const STATIC_GUARDS: Guard[] = [
  ...Object.entries(API_IDENTIFIERS).flatMap(([feature, idents]) => guardsOf(feature, idents)),
  ...Object.entries(API_MEMBERS).flatMap(([feature, names]) => names.map(name => memberGuard(feature, name, false))),
]

/** Words of a file, used to pre-filter generated rules ("color-mix" also yields "color" and "mix", and "onpaint" its event) */
function wordsOf(code: string): Set<string> {
  const words = new Set<string>()
  for (const w of code.match(/[A-Za-z_$][\w$-]*/g) ?? []) {
    words.add(w)
    if (/^on[a-z]{5,}$/.test(w)) words.add(w.slice(2))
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

/** Detection rules ready to run, shared by the scanners of the project and of its dependencies */
export class CompiledRules {
  /** Generated rules indexed by needle, and those without one */
  byNeedle = new Map<string, CompiledRule[]>()
  unfiltered: CompiledRule[] = []
  guardList: Guard[]
  cssPatterns: Map<string, RegExp[]>
  private hash?: string

  /** Identifies this set of rules */
  get id(): string {
    return (this.hash ??= fingerprint(this))
  }

  /** `extraRules`: rules generated from MDN data (see bcd-rules.ts) */
  constructor(extraRules: DynamicRule[] = []) {
    this.guardList = [...STATIC_GUARDS]
    this.cssPatterns = new Map(CSS_PATTERNS_BY_FEATURE)
    const guardedMembers = new Set<string>()
    for (const r of extraRules) {
      const compiled: CompiledRule = { ...r, global: toGlobal(r.pattern), owned: r.ownable ? ownedPattern(r.ownable) : undefined }
      if (r.needle) this.byNeedle.set(r.needle, [...(this.byNeedle.get(r.needle) ?? []), compiled])
      else this.unfiltered.push(compiled)
      if (r.idents) this.guardList.push(...guardsOf(r.feature, r.idents))
      const member = r.member && `${r.feature} ${r.member.name}`
      if (member && !guardedMembers.has(member)) {
        guardedMembers.add(member)
        this.guardList.push(memberGuard(r.feature, r.member!.name))
      }
      if (r.kind === 'css') this.cssPatterns.set(r.feature, [...(this.cssPatterns.get(r.feature) ?? []), r.pattern])
    }
  }
}

/**
 * Bump when files are scanned differently or when rules are fixed: cached scans are discarded, and the site proposes to
 * update the audits made before. Changes of MDN data alone do not need it.
 */
export const DETECTION_VERSION = 8

/** Fingerprint of the detection rules (FNV-1a), to tell whether a cached scan is still valid */
function fingerprint(rules: CompiledRules): string {
  let hash = 0x811c9dc5
  const add = (s: string) => {
    for (let i = 0; i < s.length; i++) hash = Math.imul(hash ^ s.charCodeAt(i), 0x01000193)
  }
  add(`${DETECTION_VERSION}`)
  for (const r of [...COMPILED, ...rules.unfiltered, ...[...rules.byNeedle.values()].flat()]) {
    add(`${r.feature} ${r.kind} ${r.lang} ${r.block ?? ''} ${r.pattern} ${r.all ?? ''} ${r.owned ?? ''} ${r.member ? JSON.stringify(r.member) : ''}\n`)
  }
  for (const g of rules.guardList) add(`${g.feature} ${g.needle} ${g.patterns}\n`)
  add(Object.keys(POLYFILL_PACKAGES).join())
  return (hash >>> 0).toString(36)
}

type At = [text: string, line: number, api?: string]

/** What a file needs and how it copes with it: only depends on its content and the rules, so it can be cached */
export interface FileScan {
  findings: { feature: string; kind: RuleKind; count: number; lines: At[]; /** Has occurrences that do not degrade gracefully */ hard: boolean }[]
  /** Uses of API members only known by their name: whether they count depends on the rest of the code */
  members: { feature: string; name: string; common: boolean; /** The file names the API */ context: boolean; count: number; lines: At[] }[]
  /** Names of API members that the file defines for itself */
  defines: string[]
  supports: At[]
  /** `member`: checks an API member, which tells nothing about the other parts of the feature */
  guards: { feature: string; member?: boolean; at: At }[]
  imports: { pkg: string; at: At }[]
  services: { features: string[]; at: At }[]
}

/** The start of a line, or what surrounds the match in long (minified) lines */
/**
 * Where the feature itself is in what a rule matched, which may start lines before: at the tag of an attribute,
 * or at the end of the previous CSS declaration.
 */
function startOfUse(m: RegExpExecArray | RegExpMatchArray): number {
  const text = m[0]
  const skipped = text.startsWith('<')
    ? text.search(/\s[^\s=]+(?:\s*=\s*["']?[^\s"']*)?$/) + 1
    : text.match(/^[\s;{}]+(?=\S)/)?.[0].length ?? 0
  return m.index! + skipped
}

function snippetAt(line: string, column: number): string {
  const text = line.trim()
  if (text.length <= MAX_SNIPPET) return text
  const from = Math.max(0, column - 40)
  return `${from ? '…' : ''}${line.slice(from, from + MAX_SNIPPET).trim()}`
}

/** Scans one source file; undefined if its type is not supported */
export function scanFile(rules: CompiledRules, path: string, content: string): FileScan | undefined {
  const ext = extensionOf(path)
  const lang = LANG_BY_EXTENSION[ext]
  if (!lang) return undefined
  const code = stripComments(content, lang)
  const parts = lang === 'html' ? pageParts(code) : undefined
  const codeFor = (kind: RuleKind) => (parts && kind === 'css' ? parts.css : parts && (kind === 'api' || kind === 'syntax') ? parts.js : code)
  const starts = lineStarts(code)
  const lines = content.split('\n')
  const findings = new Map<string, FileScan['findings'][number]>()
  const record = (rule: Rule, index: number) => {
    const line = lineAt(starts, index)
    let f = findings.get(rule.feature)
    if (!f) findings.set(rule.feature, (f = { feature: rule.feature, kind: rule.kind, count: 0, lines: [], hard: false }))
    if (f.kind === 'syntax' && rule.kind !== 'syntax') f.kind = rule.kind
    if (rule.kind === 'api' || rule.kind === 'syntax') f.hard = true
    f.count++
    if (f.lines.length < MAX_LINES && !f.lines.some(l => l[1] === line)) f.lines.push([snippetAt(lines[line - 1] ?? '', index - starts[line - 1]!), line, rule.api])
  }
  for (const rule of COMPILED) {
    if (!rule.lang.includes(lang)) continue
    if (rule.feature === 'css-nesting' && PREPROCESSED_CSS.has(ext)) continue
    const code = codeFor(rule.kind)
    if (rule.block) {
      for (const m of code.matchAll(/\{([^{}]*)\}/g)) {
        const block = m[1]!
        if (rule.pattern.test(block) && (rule.all ?? []).every(p => p.test(block))) record(rule, m.index! + 1 + startOfUse(rule.pattern.exec(block)!))
      }
      continue
    }
    if (rule.owned && rule.pattern.test(code) && rule.owned.test(code)) continue
    rule.global.lastIndex = 0
    for (const m of code.matchAll(rule.global)) record(rule, startOfUse(m))
  }
  const words = wordsOf(code)
  const candidates = [...rules.unfiltered]
  for (const w of words) {
    const found = rules.byNeedle.get(w)
    if (found) candidates.push(...found)
  }
  const members = new Map<string, FileScan['members'][number]>()
  const defined = new Map<string, boolean>()
  let lowerWords: string[] | undefined
  const recordMember = (rule: CompiledRule, { name, common, context }: Member) => {
    if (!defined.has(name)) defined.set(name, definesMember(code, name))
    rule.global.lastIndex = 0
    for (const m of code.matchAll(rule.global)) {
      const dot = m.index! + m[0].indexOf('.')
      // this.x() is a member of the code's own class, unless it extends an element
      if (/(?<![\w$.])this$/.test(code.slice(Math.max(0, dot - 6), dot)) && (!common || defined.get(name))) continue
      // A check is not a use
      if (/\btypeof\s+[\w$.]*$/.test(code.slice(Math.max(0, dot - 80), dot))) continue
      const key = `${rule.feature} ${name}`
      let f = members.get(key)
      if (!f) {
        lowerWords ??= [...words].map(w => w.toLowerCase())
        // Acronyms are uppercase: "XR" is for XRFrame, but not for "xray"
        const named = context.some(c => (c === c.toUpperCase() ? [...words].some(w => w.startsWith(c) && /^[A-Z][a-z]/.test(w.slice(c.length))) : lowerWords!.includes(c)))
        members.set(key, (f = { feature: rule.feature, name, common, context: named, count: 0, lines: [] }))
      }
      const line = lineAt(starts, m.index!)
      f.count++
      if (f.lines.length < MAX_LINES && !f.lines.some(l => l[1] === line)) f.lines.push([snippetAt(lines[line - 1] ?? '', m.index! - starts[line - 1]!), line, rule.api])
    }
  }
  for (const rule of candidates) {
    if (rule.member && rule.lang.includes(lang)) {
      recordMember(rule, rule.member)
      continue
    }
    const code = codeFor(rule.kind)
    if (!rule.lang.includes(lang) || !rule.pattern.test(code) || rule.owned?.test(code)) continue
    rule.global.lastIndex = 0
    for (const m of code.matchAll(rule.global)) record(rule, startOfUse(m))
  }
  return { findings: [...findings.values()], members: [...members.values()], defines: [...defined].filter(([, own]) => own).map(([name]) => name), ...scanMitigations(rules, lang, code, starts, words) }
}

/** Looks for a check around each occurrence of a name only, as trying patterns everywhere is slow in large files */
function findCheck(code: string, name: string, patterns: RegExp[]): { 0: string; index: number } | undefined {
  for (let i = code.indexOf(name); i >= 0; i = code.indexOf(name, i + name.length)) {
    if (/[\w$]/.test(code[i - 1] ?? '') || /[\w$]/.test(code[i + name.length] ?? '')) continue
    const from = Math.max(0, i - 120)
    const around = code.slice(from, i + name.length + 40)
    for (const p of patterns) {
      const m = p.exec(around)
      if (m) return { 0: m[0], index: i }
    }
  }
}

/** Feature detection, imports and polyfill scripts found in a file */
function scanMitigations(rules: CompiledRules, lang: Lang, code: string, starts: number[], words: Set<string>): Omit<FileScan, 'findings' | 'members' | 'defines'> {
  const found: Omit<FileScan, 'findings' | 'members' | 'defines'> = { supports: [], guards: [], imports: [], services: [] }
  const at = (text: string, index: number): At => [text.trim().slice(0, 120), lineAt(starts, index)]
  for (const m of code.matchAll(/@supports\s+([^{;]+)\{/g)) found.supports.push(at(m[1]!, m.index!))
  if (lang === 'css') return found
  // CSS.supports('display', 'grid') or CSS.supports('(display: grid)')
  for (const m of code.matchAll(/CSS\.supports\(\s*(['"`])([^'"`]+)\1\s*(?:,\s*(['"`])([^'"`]*)\3)?\s*\)/g)) {
    found.supports.push(at(m[4] !== undefined ? `${m[2]}: ${m[4]}` : m[2]!, m.index!))
  }
  const guarded = new Set<string>()
  for (const { feature, needle, patterns, member } of rules.guardList) {
    const key = `${feature} ${!!member}`
    if (guarded.has(key) || !words.has(needle)) continue
    const check = findCheck(code, needle, patterns)
    if (check) {
      guarded.add(key)
      found.guards.push({ feature, member, at: at(checkText(check[0]), check.index) })
    }
  }
  const imported = new Set<string>()
  for (const m of code.matchAll(/(?:\bimport\s+(?:[\w${}\s,*]+\s+from\s+)?|\brequire\(\s*|\bimport\(\s*)['"]([^'"]+)['"]/g)) {
    const pkg = packageName(m[1]!)
    if (!pkg || !POLYFILL_PACKAGES[pkg] || imported.has(pkg)) continue
    imported.add(pkg)
    found.imports.push({ pkg, at: at(m[0], m.index!) })
  }
  for (const m of code.matchAll(/<script[^>]+src\s*=\s*["']([^"']+)["']/g)) {
    const features = polyfillServiceFeatures(m[1]!)
    if (features) found.services.push({ features, at: at(m[1]!, m.index!) })
  }
  return found
}

export class Scanner {
  private rules: CompiledRules

  constructor(rules: CompiledRules | DynamicRule[] = []) {
    this.rules = rules instanceof CompiledRules ? rules : new CompiledRules(rules)
  }

  private findings = new Map<string, Finding>()
  /** Features with at least one occurrence that does not degrade gracefully */
  private notGraceful = new Set<string>()
  private members: (FileScan['members'][number] & { file: string })[] = []
  /** API member names that the scanned code defines for itself */
  readonly defines = new Set<string>()
  private supportsConditions: Located[] = []
  private guards = new Map<string, Located>()
  private memberGuards = new Map<string, Located>()
  /** Features found by something else than the name of a member */
  private direct?: Set<string>
  private imports = new Map<string, Located>()
  private services: { features: string[]; src: Located }[] = []
  filesScanned = 0

  /** Scans one source file and accumulates its findings */
  scan(path: string, content: string) {
    const scan = scanFile(this.rules, path, content)
    if (scan) this.add(path, scan)
  }

  /** Accumulates the scan of a file */
  add(file: string, scan: FileScan) {
    this.filesScanned++
    const located = ([text, line]: At): Located => ({ text, file, line })
    for (const found of scan.findings) this.record(file, found)
    this.members.push(...scan.members.map(m => ({ ...m, file })))
    for (const name of scan.defines) this.defines.add(name)
    this.supportsConditions.push(...scan.supports.map(located))
    for (const { feature, member, at } of scan.guards) {
      const guards = member ? this.memberGuards : this.guards
      if (!guards.has(feature)) guards.set(feature, located(at))
    }
    for (const { pkg, at } of scan.imports) if (!this.imports.has(pkg)) this.imports.set(pkg, located(at))
    for (const { features, at } of scan.services) this.services.push({ features, src: located(at) })
  }

  private record(file: string, { feature, kind, count, lines, hard }: FileScan['findings'][number]) {
    let f = this.findings.get(feature)
    if (!f) this.findings.set(feature, (f = { feature, kind, count: 0, occurrences: [] }))
    // A feature detected as both syntax and API/CSS is reported with the more significant kind
    if (f.kind === 'syntax') f.kind = kind
    if (hard) this.notGraceful.add(feature)
    f.count += count
    for (const [snippet, line, api] of lines) if (f.occurrences.length < MAX_OCCURRENCES) f.occurrences.push({ file, line, snippet, ...(api ? { api } : {}) })
  }

  /**
   * Counts the uses of API members that are not homonyms. The members of common objects do. Others do not when the code
   * (or that of `definedElsewhere`) defines the same name, or when nothing else tells that their API is used.
   */
  private resolveMembers(definedElsewhere: Set<string>) {
    const kept = this.members.filter(m => m.common || (!this.defines.has(m.name) && !definedElsewhere.has(m.name)))
    const names = new Map<string, Set<string>>()
    for (const m of kept) names.set(m.feature, (names.get(m.feature) ?? new Set()).add(m.name))
    const named = new Set(kept.filter(m => m.context).map(m => m.feature))
    // Events with a common name do not confirm each other: they come last, once the other uses are known
    const isEvent = (m: { name: string }) => m.name.endsWith(' event')
    for (const m of [...kept.filter(m => !isEvent(m)), ...kept.filter(isEvent)]) {
      // Names of 4 words or more, like transferFromImageBitmap, are precise enough alone
      const known = m.common || m.name.split(/(?=[A-Z][a-z])/).length > 3 || named.has(m.feature) || (!isEvent(m) && names.get(m.feature)!.size > 1) || this.findings.has(m.feature)
      if (known) this.record(m.file, { feature: m.feature, kind: 'api', count: m.count, lines: m.lines, hard: true })
    }
    this.members = []
  }

  /**
   * Findings with their mitigations; `dependencies` are the package.json dependency names,
   * `bundled` the polyfills imported by the project or its dependencies,
   * `definedElsewhere` the API member names that the rest of the audited code defines for itself
   */
  results(dependencies: string[] = [], bundled: string[] = [], definedElsewhere = new Set<string>()): Finding[] {
    this.direct ??= new Set(this.findings.keys())
    this.resolveMembers(definedElsewhere)
    const polyfills = new Map<string, Mitigation[]>()
    const addPolyfill = (feature: string, m: Mitigation) => polyfills.set(feature, [...(polyfills.get(feature) ?? []), m])
    for (const dep of dependencies) for (const f of POLYFILL_PACKAGES[dep] ?? []) addPolyfill(f, { type: 'polyfill', detail: dep, file: 'package.json' })
    for (const pkg of bundled) {
      if (dependencies.includes(pkg) || this.imports.has(pkg)) continue
      for (const f of POLYFILL_PACKAGES[pkg] ?? []) addPolyfill(f, { type: 'polyfill', detail: pkg })
    }
    for (const [pkg, loc] of this.imports) {
      if (dependencies.includes(pkg)) continue
      for (const f of POLYFILL_PACKAGES[pkg]!) addPolyfill(f, { type: 'polyfill', detail: pkg, file: loc.file, line: loc.line })
    }
    for (const { features, src } of this.services) for (const f of features) addPolyfill(f, { type: 'polyfill', detail: src.text, file: src.file, line: src.line })

    for (const f of this.findings.values()) {
      const mitigations: Mitigation[] = [...(polyfills.get(f.feature) ?? [])]
      const guard = this.guards.get(f.feature) ?? (this.direct.has(f.feature) ? undefined : this.memberGuards.get(f.feature))
      if (guard) mitigations.push({ type: 'guard', detail: guard.text, file: guard.file, line: guard.line })
      const cssPatterns = this.rules.cssPatterns.get(f.feature) ?? []
      const supports = this.supportsConditions.find(c => cssPatterns.some(p => p.test(c.text)))
      if (supports) mitigations.push({ type: 'guard', detail: `@supports ${supports.text}`, file: supports.file, line: supports.line })
      if (GRACEFUL_API.has(f.feature) || (GRACEFUL_CSS.has(f.feature) && !this.notGraceful.has(f.feature))) {
        mitigations.push({ type: 'graceful', detail: 'ignored by browsers that do not support it' })
      }
      f.mitigations = mitigations.length ? mitigations : undefined
    }
    return [...this.findings.values()].sort((a, b) => b.count - a.count)
  }
}

/** Findings in the code of a dependency */
export interface PackageFindings {
  /** "name@version" */
  id: string
  url(file: string, line: number): string
  findings: Finding[]
}

const MAX_MITIGATIONS = 4

/** The occurrences worth storing: every file (or dependency) first, then other lines of the same ones */
export function selectOccurrences(occurrences: Occurrence[], maxOwn = 20, maxPackages = 10): Occurrence[] {
  const pick = (list: Occurrence[], max: number) => {
    const seen = new Set<string>()
    const first = new Set(list.filter(o => {
      const key = o.package ?? o.file
      return !seen.has(key) && seen.add(key)
    }))
    const kept = new Set([...first, ...list.filter(o => !first.has(o))].slice(0, max))
    return list.filter(o => kept.has(o))
  }
  return [...pick(occurrences.filter(o => !o.package), maxOwn), ...pick(occurrences.filter(o => o.package), maxPackages)]
}

/** Adds the findings of dependencies to those of the project's own code */
export function mergeFindings(own: Finding[], packages: PackageFindings[]): Finding[] {
  const merged = new Map(own.map(f => [f.feature, { ...f }]))
  for (const { id, url, findings } of packages) {
    const inPackage = (file: string) => `${id}/${file}`
    for (const f of findings) {
      const occurrences = f.occurrences.map(o => ({ ...o, file: inPackage(o.file), package: id, url: url(o.file, o.line) }))
      // Declarations in package.json are the project's
      const mitigations = f.mitigations?.map(m => (m.file && m.line ? { ...m, file: inPackage(m.file) } : m))
      const existing = merged.get(f.feature)
      if (!existing) {
        merged.set(f.feature, { ...f, occurrences, mitigations, packages: [id], onlyInPackages: true })
        continue
      }
      if (existing.kind === 'syntax') existing.kind = f.kind
      existing.count += f.count
      existing.packages = [...(existing.packages ?? []), id]
      // One example by package, after those of the project
      existing.occurrences = [...existing.occurrences, ...occurrences.slice(0, 1)]
      // The feature is only handled if all the code using it handles it
      existing.mitigations = existing.mitigations && mitigations && [...existing.mitigations, ...mitigations]
    }
  }
  for (const f of merged.values()) {
    if (!f.packages || !f.mitigations) continue
    f.mitigations = [...new Map(f.mitigations.map(m => [JSON.stringify(m), m])).values()].slice(0, MAX_MITIGATIONS)
  }
  return [...merged.values()].sort((a, b) => b.count - a.count)
}

const TRANSPILERS = ['typescript', '@babel/core', 'babel-core', 'esbuild', '@swc/core', 'vite', 'webpack', 'rollup', 'parcel', 'next', 'nuxt', '@angular/core', 'react-scripts', '@sveltejs/kit', 'astro']
/** Those lowering the syntax of node_modules too by default (webpack, Rollup, Next.js… leave it as published) */
const DEPENDENCY_TRANSPILERS = ['vite', 'esbuild', 'nuxt', '@sveltejs/kit', 'astro', '@angular/core', 'react-scripts']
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
    tooling.dependencyTranspilers = DEPENDENCY_TRANSPILERS.filter(d => deps.has(d))
    tooling.prefixers = PREFIXERS.filter(d => deps.has(d))
    tooling.polyfills = POLYFILLS.filter(d => deps.has(d))
  } catch {
    // Invalid package.json: no tooling info
  }
  return tooling
}
