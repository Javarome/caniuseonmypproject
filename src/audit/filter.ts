import { extensionOf } from './scan'

/** Files matched by a .gitignore-like pattern, itself or through a parent folder */
function patternToRegExp(pattern: string): RegExp {
  const folderOnly = pattern.endsWith('/')
  const body = pattern.replace(/\/+$/, '')
  // As in .gitignore, a pattern with a slash is relative to the root
  const anchored = body.includes('/')
  const source = body
    .replace(/^\//, '')
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\/|\*\*|\*|\?/g, m => ({ '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*' })[m] ?? '[^/]')
  return new RegExp(`^${anchored ? '' : '(?:.*/)?'}${source}${folderOnly ? '/' : '(?:/|$)'}`)
}

/**
 * Tells which files are excluded by patterns in the .gitignore syntax: one by line, the last matching one wins and "!"
 * includes files back (even in an excluded folder, unlike git).
 */
export function excludeFilter(patterns = ''): (path: string) => boolean {
  const rules = patterns
    .split('\n')
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('#') && !/^!?\/*$/.test(l))
    .map(l => ({ excluded: !l.startsWith('!'), regExp: patternToRegExp(l.replace(/^!/, '')) }))
    .reverse()
  return path => rules.find(r => r.regExp.test(path))?.excluded ?? false
}

/** Tells which dependencies are excluded, by the patterns about node_modules only (so that "time" is not a package) */
export function excludePackageFilter(patterns = ''): (name: string) => boolean {
  const isExcluded = excludeFilter(patterns.split('\n').filter(l => l.includes('node_modules')).join('\n'))
  return name => isExcluded(`node_modules/${name}/package.json`)
}

/** Styles and scripts first: when there are too many files, pages are the most repetitive ones */
export function codeFirst<T extends { path: string }>(files: T[]): T[] {
  const isPage = (f: T) => isPagePath(f.path)
  return [...files.filter(f => !isPage(f)), ...files.filter(isPage)]
}

export interface FileGroup {
  /** Pattern excluding the group */
  pattern: string
  count: number
}

/** Where the main code usually is */
const SOURCE_FOLDER = /^\/(src|source|sources|app|apps|lib|libs|packages|modules|components|client|frontend|web|js|ts|css|styles|scripts)\/$/i
const isPagePath = (path: string) => /^html?$/.test(extensionOf(path))

/**
 * The file types and root folders with the most files, to suggest what to exclude: pages, which are often repetitive,
 * but not the project's code. Over the limit, other folders of code are suggested too, as something has to go.
 */
export function largestGroups(paths: string[], overLimit = false, max = 4): FileGroup[] {
  const counts = new Map<string, number>()
  const pages = new Map<string, number>()
  for (const path of paths) {
    const patterns = [`*.${extensionOf(path)}`, ...(path.includes('/') ? [`/${path.split('/')[0]}/`] : [])]
    for (const p of patterns) {
      counts.set(p, (counts.get(p) ?? 0) + 1)
      if (isPagePath(path)) pages.set(p, (pages.get(p) ?? 0) + 1)
    }
  }
  return [...counts]
    .map(([pattern, count]) => ({ pattern, count }))
    .filter(g => g.count >= paths.length / 20 && !SOURCE_FOLDER.test(g.pattern))
    .filter(g => (pages.get(g.pattern) ?? 0) > g.count / 2 || (overLimit && g.pattern.startsWith('/')))
    .sort((a, b) => b.count - a.count)
    .slice(0, max)
}
