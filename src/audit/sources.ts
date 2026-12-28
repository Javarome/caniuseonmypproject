import { extractQuery } from '../data/targets'
import type { DynamicRule } from './bcd-rules'
import { auditDependencies, implicitImports, type OwnImport, type OwnManifest } from './dependencies'
import { browserCache } from './cache'
import { codeFirst, excludeFilter, excludePackageFilter, largestGroups, type FileGroup } from './filter'
import { LOCKFILES, parseLockfile } from './lockfiles'
import { parseModule } from './modules'
import { isNodeOnly, MAY_BE_NODE, suggestFromPaths, suggestNodeFiles, suggestPackages, type Suggestion } from './suggest'
import { LANG_BY_EXTENSION } from './rules'
import { CompiledRules, detectTooling, EXCLUDED_DIR, extensionOf, isScannable, mergeFindings, Scanner, stripComments, type ScanResult } from './scan'

/** A set of files to audit, from GitHub or a local folder */
export interface AuditSource {
  /** Human-readable label (repository URL or folder name) */
  label: string
  /** Base URL to link a file at a line, if browsable */
  blobUrl?: string
  /** Commit the files come from */
  commit?: string
  files: { path: string; size: number }[]
  read(path: string): Promise<string>
  truncated?: boolean
  /** Content of the root .gitignore */
  gitignore?: string
  /** Files (and sizes) of a package installed in a folder, when they are not among the files above */
  packageFiles?(path: string): Promise<Map<string, number> | undefined>
}

export interface Progress {
  phase: string
  done?: number
  total?: number
}

const MAX_FILES = 2000
const MAX_SIZE = 400_000
const MAX_MANIFESTS = 100
const CONCURRENCY = 8

/** Parses github.com/owner/repo[/tree/ref[/path]] (or owner/repo) */
export function parseGitHubUrl(input: string): { owner: string; repo: string; ref?: string; path?: string } | undefined {
  const text = input.trim().replace(/\.git$/, '').replace(/\/$/, '')
  const m =
    text.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)(?:\/(?:tree|blob)\/([^/]+)(?:\/(.+))?)?$/) ??
    text.match(/^([\w.-]+)\/([\w.-]+)$/)
  if (!m) return undefined
  return { owner: m[1]!, repo: m[2]!, ref: m[3], path: m[4] }
}

export class NotFoundError extends Error {}

export async function githubJson(url: string) {
  const res = await fetch(url, { headers: { Accept: 'application/vnd.github+json' } })
  if (res.status === 403 || res.status === 429) {
    const reset = res.headers.get('x-ratelimit-reset')
    const when = reset ? ` Try again after ${new Date(Number(reset) * 1000).toLocaleTimeString()}.` : ''
    throw new Error(`GitHub API rate limit reached (60 requests/hour without sign-in).${when}`)
  }
  if (res.status === 422) throw new Error('Branch not found in this repository.')
  if (res.status === 409) throw new Error('This repository is empty.')
  if (res.status === 404) throw new NotFoundError('Repository not found (it must be public).')
  if (!res.ok) throw new Error(`GitHub API error ${res.status}`)
  return res.json()
}

/** The latest commit of a branch, or of the default one */
export async function gitHubCommit({ owner, repo, ref }: { owner: string; repo: string; ref?: string }): Promise<{ sha: string; tree: string; date: number }> {
  const { sha, commit } = await githubJson(`https://api.github.com/repos/${owner}/${repo}/commits/${encodeURIComponent(ref ?? 'HEAD')}`)
  return { sha, tree: commit.tree.sha, date: Date.parse(commit.committer.date) }
}

/** Content of a file at a commit; undefined if it does not exist */
export async function readGitHubFile({ owner, repo }: { owner: string; repo: string }, commit: string, path: string): Promise<string | undefined> {
  const res = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${commit}/${path.split('/').map(encodeURIComponent).join('/')}`)
  if (res.status === 404) return undefined
  if (!res.ok) throw new Error(`Could not read ${path} (${res.status})`)
  return res.text()
}

export async function gitHubSource(input: string): Promise<AuditSource> {
  const parsed = parseGitHubUrl(input)
  if (!parsed) throw new Error('Enter a GitHub repository URL, e.g. https://github.com/owner/repo')
  const { owner, repo } = parsed
  // Everything is read from one commit: files may be pushed during the audit, and links must keep pointing to the right lines
  const commit = await gitHubCommit(parsed)
  const tree = await githubJson(`https://api.github.com/repos/${owner}/${repo}/git/trees/${commit.tree}?recursive=1`)
  const prefix = parsed.path ? `${parsed.path.replace(/\/$/, '')}/` : ''
  const files = (tree.tree as { path: string; type: string; size?: number }[])
    .filter(e => e.type === 'blob' && e.path.startsWith(prefix))
    .map(e => ({ path: e.path, size: e.size ?? 0 }))
  return {
    label: `github.com/${owner}/${repo}${parsed.ref ? `/tree/${parsed.ref}` : ''}${parsed.path ? `/${parsed.path}` : ''}`,
    blobUrl: `https://github.com/${owner}/${repo}/blob/${commit.sha}/`,
    commit: commit.sha,
    files,
    truncated: tree.truncated,
    async read(path) {
      const content = await readGitHubFile(parsed, commit.sha, path)
      if (content === undefined) throw new Error(`Could not read ${path} (404)`)
      return content
    },
  }
}

/** Browsers refuse to read files picked with an <input> once they are modified */
export class ChangedError extends Error {
  constructor() {
    super('Some files changed since the folder was picked: pick it again.')
  }
}

/** Files picked with <input type="file" webkitdirectory> */
export function localSource(fileList: FileList): AuditSource {
  const byPath = new Map<string, File>()
  for (const file of Array.from(fileList)) {
    // Drop the picked folder name itself from paths
    const path = (file.webkitRelativePath || file.name).split('/').slice(1).join('/') || file.name
    byPath.set(path, file)
  }
  const first = fileList[0]
  return {
    label: first?.webkitRelativePath.split('/')[0] ?? 'local folder',
    files: [...byPath].map(([path, f]) => ({ path, size: f.size })),
    async read(path) {
      try {
        return await byPath.get(path)!.text()
      } catch {
        throw new ChangedError()
      }
    },
  }
}

/** The package.json / .browserslistrc closest to the root */
function rootConfig(files: { path: string }[], name: string): string | undefined {
  return files
    .map(f => f.path)
    .filter(p => p === name || p.endsWith(`/${name}`))
    .filter(p => !/(^|\/)node_modules\//.test(p))
    .sort((a, b) => a.split('/').length - b.split('/').length)[0]
}

function dependencyNames(packageJson: string | undefined): string[] {
  try {
    const pkg = JSON.parse(packageJson ?? '{}')
    return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
  } catch {
    return []
  }
}

/** The package.json files of the project and its workspaces */
async function ownManifests(source: AuditSource): Promise<OwnManifest[]> {
  const paths = source.files
    .map(f => f.path)
    .filter(p => /(^|\/)package\.json$/.test(p) && !EXCLUDED_DIR.test(p))
    .sort((a, b) => a.split('/').length - b.split('/').length)
    .slice(0, MAX_MANIFESTS)
  const manifests = await Promise.all(
    paths.map(async path => {
      try {
        return [{ dir: path.replace(/\/?package\.json$/, ''), manifest: JSON.parse(await source.read(path)) }]
      } catch {
        return []
      }
    }),
  )
  return manifests.flat()
}

export interface Selection {
  /** Files to scan */
  files: { path: string; size: number }[]
  /** Number of files over the limit */
  skipped: number
  /** Number of files left out by the project's patterns */
  excluded: number
  /** What to exclude first to scan less */
  largest: FileGroup[]
  /** What is probably not worth scanning */
  suggestions: Suggestion[]
}

/** Reads what the selection of files needs beyond their names */
export async function prepareSource(source: AuditSource): Promise<AuditSource> {
  if (source.files.some(f => f.path === '.gitignore')) source.gitignore = await source.read('.gitignore').catch(() => undefined)
  return source
}

/** Chooses the project's files to scan, without reading them */
export function selectFiles(source: AuditSource, exclude?: string): Selection {
  const isExcluded = excludeFilter(exclude)
  const scannable = source.files.filter(f => isScannable(f.path) && f.size <= MAX_SIZE)
  const candidates = codeFirst(scannable.filter(f => !isExcluded(f.path)))
  const files = candidates.slice(0, MAX_FILES)
  return {
    files,
    skipped: candidates.length - files.length,
    excluded: scannable.length - candidates.length,
    largest: largestGroups(candidates.map(f => f.path), candidates.length > MAX_FILES),
    suggestions: suggestFromPaths(candidates.map(f => f.path), source.files.map(f => f.path), source.gitignore),
  }
}

export interface AuditOptions {
  /** Also audit the code of the runtime dependencies */
  dependencies?: boolean
  /** Files of the project not to scan, in the .gitignore syntax */
  exclude?: string
}

export async function runAudit(
  source: AuditSource,
  onProgress: (p: Progress) => void,
  extraRules: DynamicRule[] = [],
  options: AuditOptions = {},
): Promise<ScanResult & { skipped: number; excluded: number; largest?: FileGroup[]; suggestions: Suggestion[] }> {
  onProgress({ phase: 'Reading project configuration' })
  const pkgPath = rootConfig(source.files, 'package.json')
  const rcPath = rootConfig(source.files, '.browserslistrc')
  const pkg = pkgPath ? await source.read(pkgPath).catch(() => undefined) : undefined
  let declaredQuery: string | undefined
  let declaredQueryFile: string | undefined
  if (rcPath) {
    try {
      declaredQuery = extractQuery(await source.read(rcPath))
      declaredQueryFile = rcPath
    } catch {
      // No usable query
    }
  }
  if (!declaredQuery && pkg) {
    try {
      if (JSON.parse(pkg).browserslist) {
        declaredQuery = extractQuery(pkg)
        declaredQueryFile = pkgPath
      }
    } catch {
      // No browserslist in package.json
    }
  }

  const { files: selected, skipped, excluded, largest } = selectFiles(source, options.exclude)
  const rules = new CompiledRules(extraRules)
  const scanner = new Scanner(rules)
  const imports: OwnImport[] = []
  const nodeFiles: string[] = []
  let done = 0
  let next = 0
  const worker = async () => {
    while (next < selected.length) {
      const file = selected[next++]!
      try {
        const content = await source.read(file.path)
        scanner.scan(file.path, content)
        const lang = LANG_BY_EXTENSION[extensionOf(file.path)]!
        const mayBeNode = lang === 'js' && MAY_BE_NODE.test(content)
        if (options.dependencies || mayBeNode) {
          const { imports: refs, reexports, stars } = parseModule(stripComments(content, lang), lang)
          if (mayBeNode && isNodeOnly(refs)) nodeFiles.push(file.path)
          for (const ref of refs) imports.push({ ...ref, file: file.path })
          for (const r of reexports) imports.push({ specifier: r.specifier, names: r.local === '*' ? '*' : [r.local], via: 'import', file: file.path })
          for (const specifier of stars) imports.push({ specifier, names: '*', via: 'import', file: file.path })
        }
      } catch (e) {
        if (e instanceof ChangedError) throw e
        console.warn(e)
      }
      onProgress({ phase: 'Scanning files', done: ++done, total: selected.length })
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  const dependencies = options.dependencies ? await scanDependencies(source, onProgress, rules, dependencyNames(pkg), [...imports, ...implicitImports(selected.map(f => f.path))], options.exclude) : undefined
  return {
    filesScanned: scanner.filesScanned,
    findings: mergeFindings(scanner.results(dependencyNames(pkg), dependencies?.polyfills, dependencies?.defines), dependencies?.findings ?? []),
    dependencies: dependencies?.report,
    declaredQuery,
    declaredQueryFile,
    tooling: detectTooling(pkg),
    skipped,
    excluded,
    largest: skipped ? largest : undefined,
    suggestions: [...suggestNodeFiles(nodeFiles, source.files.map(f => f.path).filter(isScannable)), ...suggestPackages(dependencies?.report.nodeOnly ?? [])],
  }
}

/** Finds the installed packages among the listed files */
function listedPackages(source: AuditSource) {
  const installed = source.files.filter(f => /(^|\/)node_modules\//.test(f.path))
  const paths = new Set(installed.map(f => f.path))
  return async (path: string) =>
    paths.has(`${path}/package.json`)
      ? new Map(installed.filter(f => f.path.startsWith(`${path}/`)).map(f => [f.path.slice(path.length + 1), f.size]))
      : undefined
}

async function scanDependencies(source: AuditSource, onProgress: (p: Progress) => void, rules: CompiledRules, dependencyNames: string[], imports: OwnImport[], exclude?: string) {
  onProgress({ phase: 'Resolving dependencies' })
  const read = async (path: string | undefined) => (path ? source.read(path).catch(() => undefined) : undefined)
  const lockPath = LOCKFILES.map(name => rootConfig(source.files, name)).find(Boolean)
  const lockContent = await read(lockPath)
  return auditDependencies({
    imports,
    manifests: await ownManifests(source),
    lockfile: lockPath && lockContent ? parseLockfile(lockPath, lockContent) : undefined,
    cache: await browserCache(),
    npmrc: await read(rootConfig(source.files, '.npmrc')),
    packageFiles: source.packageFiles ? path => source.packageFiles!(path) : listedPackages(source),
    readLocal: path => source.read(path),
    rules,
    dependencyNames,
    isExcluded: excludePackageFilter(exclude),
    onProgress: (packages, files) => onProgress({ phase: `Scanning dependencies: ${packages} package${packages > 1 ? 's' : ''}, ${files} files` }),
  })
}
