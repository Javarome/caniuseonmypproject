import type { AuditRecord } from '../data/types'
import { LOCKFILES } from './lockfiles'
import { gitHubCommit, githubJson, NotFoundError, parseGitHubUrl, selectFiles } from './sources'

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
}

interface Comparison {
  status: string
  total_commits: number
  files?: { filename: string; previous_filename?: string }[]
}

/** The comparison lists no more files than this */
const MAX_COMPARED = 300
/** Not scanned for features, but they tell the dependencies and the targets */
const CONFIG = new Set(['package.json', '.browserslistrc', ...LOCKFILES])

/** The changed files that an audit would read, among those of a comparison */
export function auditedChanges(paths: string[], prefix = '', exclude?: string): string[] {
  const files = [...new Set(paths)].filter(p => p.startsWith(prefix)).map(path => ({ path, size: 0 }))
  const scanned = new Set(selectFiles({ label: '', files, read: async () => '' }, exclude).files.map(f => f.path))
  return files.map(f => f.path).filter(p => scanned.has(p) || CONFIG.has(p.split('/').pop()!))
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

/**
 * Tells whether files that the audit reads changed in its repository since.
 * 1 request, 2 if there are new commits, and up to 5 for older audits or large changes.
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
    const files = auditedChanges(paths, repo.path ? `${repo.path.replace(/\/$/, '')}/` : '', exclude)
    return files.length ? { commit: latest.sha, base: audited, commits: ahead ? diff.total_commits : undefined, files } : undefined
  } catch (e) {
    // The audited commit was removed from GitHub: what changed cannot be told
    if (e instanceof NotFoundError) return { commit: latest.sha }
    throw e
  }
}
