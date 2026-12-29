import { extractQuery } from '../data/targets'
import type { AuditRecord } from '../data/types'
import { excludePackageFilter } from './filter'
import { LOCKFILES, parseLockfile } from './lockfiles'
import { POLYFILL_PACKAGES } from './mitigations'
import { DETECTION_VERSION, detectTooling, EXCLUDED_DIR } from './scan'
import { gitHubCommit, githubJson, NotFoundError, parseGitHubUrl, readGitHubFile, selectFiles } from './sources'

/** What changed in a repository since its audit */
export interface RepoChange {
  /** Latest commit */
  commit: string
  /** Commit it was compared with, when known */
  base?: string
  /** Commits since the audit, when known */
  commits?: number
  /** Files that may change the result of the audit, when known */
  files?: string[]
  /** Audited dependencies whose version changed */
  dependencies?: DependencyChange[]
}

export interface DependencyChange {
  name: string
  /** Versions, or ranges without lockfile */
  from: string
  /** Undefined if it was removed */
  to?: string
}

/** Reads a file of the repository before or after the changes */
type Reader = (path: string) => Promise<string | undefined>

interface Comparison {
  status: string
  total_commits: number
  files?: { filename: string; previous_filename?: string }[]
}

/** The comparison lists no more files than this */
const MAX_COMPARED = 300
/** The changed files that an audit would read, among those of a comparison */
export function auditedChanges(paths: string[], prefix = '', exclude?: string): string[] {
  const files = [...new Set(paths)].filter(p => p.startsWith(prefix)).map(path => ({ path, size: 0 }))
  const scanned = new Set(selectFiles({ label: '', files, read: async () => '' }, exclude).files.map(f => f.path))
  return files.map(f => f.path).filter(p => scanned.has(p))
}

const parse = (json: string | undefined) => {
  try {
    return JSON.parse(json ?? '{}')
  } catch {
    return {}
  }
}

/** The versions asked by a package.json */
const rangesOf = (json: string | undefined): Record<string, string> => {
  const m = parse(json)
  return { ...m.peerDependencies, ...m.devDependencies, ...m.optionalDependencies, ...m.dependencies }
}

/** What the audit takes from a configuration file, besides the versions of the dependencies */
function configOf(path: string, content: string | undefined): string {
  let query: string | undefined
  try {
    if (content && (path.endsWith('.browserslistrc') || parse(content).browserslist)) query = extractQuery(content)
  } catch {
    // No usable query
  }
  if (path.endsWith('.browserslistrc')) return query ?? ''
  return JSON.stringify([query, detectTooling(content), Object.keys(rangesOf(content)).filter(name => POLYFILL_PACKAGES[name]).sort()])
}

/** The changed configuration files that give other targets or build tools */
async function configChanges(paths: string[], prefix: string, audit: AuditRecord, before: Reader, after: Reader): Promise<string[]> {
  const read = paths.filter(p => p === `${prefix}package.json` || p === `${prefix}.browserslistrc` || p === audit.declaredQueryFile)
  const changed = await Promise.all(read.map(async p => configOf(p, await before(p)) !== configOf(p, await after(p))))
  return read.filter((_, i) => changed[i])
}

/** The audited dependencies whose version changed, among all those that the repository may have updated */
async function dependencyChanges(paths: string[], audit: AuditRecord, before: Reader, after: Reader, exclude?: string): Promise<DependencyChange[]> {
  const report = audit.dependencies
  const isExcluded = excludePackageFilter(exclude)
  const packages = report?.packages.filter(p => !isExcluded(p.name))
  if (!report || !packages?.length) return []
  const own = paths.filter(p => !EXCLUDED_DIR.test(p))
  const locks = LOCKFILES.flatMap(name => own.filter(p => p.split('/').pop() === name)).sort((a, b) => a.split('/').length - b.split('/').length)
  const audited = new Map<string, string[]>()
  for (const p of packages) audited.set(p.name, [...(audited.get(p.name) ?? []), p.version])

  if (report.lockfile && !locks.includes(report.lockfile)) return []
  const versionsIn = async (read: Reader, path: string) => {
    const content = await read(path)
    return content === undefined ? undefined : parseLockfile(path, content)?.versions()
  }
  // The project may have moved to another package manager
  for (const path of report.lockfile ? [report.lockfile, ...locks.filter(l => l !== report.lockfile)] : locks) {
    const now = await versionsIn(after, path)
    if (!now) continue
    const old = report.lockfile ? await versionsIn(before, report.lockfile) : undefined
    return [...audited].flatMap(([name, versions]) => {
      const current = now.get(name) ?? new Set<string>()
      const gone = versions.filter(v => !current.has(v))
      const added = [...current].filter(v => !(old?.get(name) ?? new Set(versions)).has(v))
      if (!gone.length && (!added.length || !old)) return []
      return [{ name, from: (gone.length ? gone : versions).join(', '), to: (added.length ? added : [...current]).join(', ') || undefined }]
    })
  }

  const direct = new Set(packages.filter(p => p.direct).map(p => p.name))
  const manifests = own.filter(p => /(^|\/)package\.json$/.test(p))
  const changes = await Promise.all(
    manifests.map(async path => {
      const [old, now] = [rangesOf(await before(path)), rangesOf(await after(path))]
      return [...direct].filter(name => old[name] && old[name] !== now[name]).map(name => ({ name, from: old[name]!, to: now[name] }))
    }),
  )
  return [...new Map(changes.flat().map(c => [c.name, c])).values()]
}

/** Paths that differ between two commits, whatever their number and history */
async function treeChanges(api: string, from: string, to: string): Promise<string[]> {
  const [before, after] = await Promise.all(
    [from, to].map(async commit => {
      const { tree } = (await githubJson(`${api}/git/trees/${commit}?recursive=1`)) as { tree: { path: string; type: string; sha: string }[] }
      return new Map(tree.filter(e => e.type === 'blob').map(e => [e.path, e.sha]))
    }),
  )
  return [...new Set([...before!.keys(), ...after!.keys()])].filter(path => before!.get(path) !== after!.get(path))
}

/** Whether the detection was improved since an audit, which may then report false positives or miss features */
export const isDetectionOutdated = (audit: Pick<AuditRecord, 'detection'>): boolean => (audit.detection ?? 0) < DETECTION_VERSION

/**
 * Tells whether the audit of a repository would be different now: scanned files, targets, build tools or versions of the
 * audited dependencies changed. Any other change is ignored.
 * 1 API request, 2 if there are new commits, and up to 5 for older audits or large changes.
 */
export async function checkRepo(audit: AuditRecord, exclude?: string): Promise<RepoChange | undefined> {
  const repo = parseGitHubUrl(audit.source)
  if (!repo) return undefined
  const api = `https://api.github.com/repos/${repo.owner}/${repo.repo}`
  const latest = await gitHubCommit(repo)
  let audited = audit.commit
  if (!audited) {
    // Audits made before commits were recorded: take the latest one at that time
    if (latest.date <= audit.date) return undefined
    const query = new URLSearchParams({ sha: latest.sha, until: new Date(audit.date).toISOString(), per_page: '1' })
    audited = ((await githubJson(`${api}/commits?${query}`)) as { sha: string }[])[0]?.sha
    if (!audited) return { commit: latest.sha }
  }
  if (latest.sha === audited) return undefined
  try {
    const diff: Comparison = await githubJson(`${api}/compare/${audited}...${latest.sha}`)
    const ahead = diff.status === 'ahead'
    const paths =
      ahead && diff.files && diff.files.length < MAX_COMPARED
        ? diff.files.flatMap(f => [f.filename, ...(f.previous_filename ? [f.previous_filename] : [])])
        : await treeChanges(api, audited, latest.sha)
    const prefix = repo.path ? `${repo.path.replace(/\/$/, '')}/` : ''
    const inside = [...new Set(paths)].filter(p => p.startsWith(prefix))
    const at = (commit: string): Reader => {
      const contents = new Map<string, Promise<string | undefined>>()
      return path => {
        if (!contents.has(path)) contents.set(path, readGitHubFile(repo, commit, path))
        return contents.get(path)!
      }
    }
    const [before, after] = [at(audited), at(latest.sha)]
    const [config, dependencies] = await Promise.all([configChanges(inside, prefix, audit, before, after), dependencyChanges(inside, audit, before, after, exclude)])
    const files = [...auditedChanges(inside, prefix, exclude), ...config]
    if (!files.length && !dependencies.length) return undefined
    return { commit: latest.sha, base: audited, commits: ahead ? diff.total_commits : undefined, files, dependencies }
  } catch (e) {
    // The audited commit was removed from GitHub: what changed cannot be told
    if (e instanceof NotFoundError) return { commit: latest.sha }
    throw e
  }
}
