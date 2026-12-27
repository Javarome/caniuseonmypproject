import { excludeFilter } from './filter'
import { extensionOf } from './scan'

/** Something that is probably not worth scanning, for the user to exclude or not */
export interface Suggestion {
  /** Lines to add to the exclusions */
  patterns: string[]
  /** Number of files (or packages) concerned */
  count: number
  reason: string
}

/** Node.js modules without equivalent in browsers, that bundlers do not replace either */
const NODE_ONLY = /^(node:)?(fs|fs\/promises|child_process|cluster|dgram|dns|http2|inspector|module|net|readline|repl|tls|v8|vm|worker_threads)$/
/** Quick check before parsing the imports of a file */
export const MAY_BE_NODE = /['"](node:[\w/]+|fs|fs\/promises|child_process|cluster|dgram|dns|http2|inspector|module|net|readline|repl|tls|v8|vm|worker_threads)['"]/

/**
 * Whether imports show code that does not run in browsers. A single require() is not enough: code meant for both
 * environments often has one behind a condition.
 */
export function isNodeOnly(imports: { specifier: string; via: string }[]): boolean {
  const modules = new Map<string, number>()
  for (const { specifier, via } of imports) {
    if (NODE_ONLY.test(specifier)) modules.set(specifier.replace(/^node:/, ''), Math.max(modules.get(specifier.replace(/^node:/, '')) ?? 0, via === 'import' ? 2 : 1))
  }
  return [...modules.values()].reduce((sum, n) => sum + n, 0) >= 2
}

/** Escapes the characters with a meaning in patterns, and roots the pattern */
const exactly = (path: string) => `/${path.replace(/[*?]/g, '?')}`

const SAVED_PAGE = /^(.*)_(files|fichiers)\//
const SIDE_FOLDER = /^((?:[^/]+\/)*?(?:docs?|examples?|samples?|demos?|fixtures?|__fixtures__|bench|benchmarks?|playground))\//i

/**
 * What the names of the files tell. `paths` are the files about to be scanned, `all` every known file of the project.
 */
export function suggestFromPaths(paths: string[], all: string[] = paths, gitignore = ''): Suggestion[] {
  const list: Suggestion[] = []
  let rest = paths
  const take = (patterns: string[], reason: string) => {
    const isExcluded = excludeFilter(patterns.join('\n'))
    const kept = rest.filter(p => !isExcluded(p))
    if (kept.length < rest.length) list.push({ patterns, count: rest.length - kept.length, reason })
    rest = kept
  }

  // "Page.html" saved by a browser with its "Page_files" folder
  const known = new Set(all)
  const suffixes = new Set<string>()
  for (const p of paths) {
    const m = p.match(SAVED_PAGE)
    if (m && ['.html', '.htm'].some(e => known.has(m[1] + e))) suffixes.add(m[2]!)
  }
  if (suffixes.size) take([...suffixes].map(s => `*_${s}/`), 'files of web pages saved from other sites')

  const ignored = gitignore
    .split('\n')
    .map(l => l.trim())
    .filter(l => l && !/^[#!]/.test(l) && !l.includes('node_modules') && rest.some(excludeFilter(l)))
  if (ignored.length) take(ignored, 'ignored by Git, so probably generated')

  const scripts = rest.filter(p => /^[cm]?js$/.test(extensionOf(p)))
  const compiled = scripts.filter(p => known.has(p.replace(/js$/, 'ts')) || known.has(p.replace(/js$/, 'tsx')))
  if (compiled.length >= 3 && compiled.length >= scripts.length * 0.8) take([...new Set(compiled.map(p => `*.${extensionOf(p)}`))], 'compiled from the TypeScript file next to them')

  const folders = new Map<string, number>()
  for (const p of rest) {
    const folder = p.match(SIDE_FOLDER)?.[1]
    if (folder) folders.set(folder, (folders.get(folder) ?? 0) + 1)
  }
  for (const [folder, count] of folders) if (count < paths.length / 2) take([`${exactly(folder)}/`], 'documentation, examples or test data, often not part of the site')
  return list
}

/** What the audit found: the project's files made for Node.js, by folder when most of it is (pages included, scanned or not) */
export function suggestNodeFiles(nodeFiles: string[], all: string[]): Suggestion[] {
  const reason = 'made for Node.js, as it imports modules that browsers do not have'
  const counts = new Map<string, { node: number; total: number }>()
  const node = new Set(nodeFiles)
  for (const p of all) {
    const parts = p.split('/').slice(0, -1)
    for (let i = 1; i <= parts.length; i++) {
      const folder = parts.slice(0, i).join('/')
      const c = counts.get(folder) ?? { node: 0, total: 0 }
      c.total++
      if (node.has(p)) c.node++
      counts.set(folder, c)
    }
  }
  const folders: string[] = []
  // Parents come first
  for (const [folder, c] of [...counts].sort((a, b) => a[0].length - b[0].length)) {
    if (c.node >= 2 && c.node >= c.total * 0.7 && !folders.some(f => folder.startsWith(`${f}/`))) folders.push(folder)
  }
  const list: Suggestion[] = folders.map(f => ({ patterns: [`${exactly(f)}/`], count: counts.get(f)!.total, reason: `mostly ${reason}` }))
  const files = nodeFiles.filter(p => !folders.some(f => p.startsWith(`${f}/`))).sort()
  if (files.length) list.push({ patterns: files.map(exactly), count: files.length, reason })
  return list
}

export function suggestPackages(names: string[]): Suggestion[] {
  return names.map(name => ({ patterns: [`node_modules/${name}/`], count: 1, reason: 'dependency made for Node.js' }))
}

/** Counts again the files that suggestions concern among those still to scan, and drops the useless ones */
export function recount(suggestions: Suggestion[], paths: string[]): Suggestion[] {
  return suggestions.flatMap(s => {
    if (s.patterns[0]!.startsWith('node_modules/')) return s
    const count = paths.filter(excludeFilter(s.patterns.join('\n'))).length
    return count ? { ...s, count } : []
  })
}

/** Suggestions that the current exclusions do not include yet */
export function remaining(suggestions: Suggestion[], exclude: string): Suggestion[] {
  const lines = new Set(exclude.split('\n').map(l => l.trim()))
  return suggestions.filter(s => s.patterns.some(p => !lines.has(p)))
}
