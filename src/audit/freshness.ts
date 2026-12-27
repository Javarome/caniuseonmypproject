import type { AuditRecord } from '../data/types'
import { LOCKFILES } from './lockfiles'
import { gitHubCommit, githubJson, parseGitHubUrl, selectFiles } from './sources'

/** What changed in a repository since its audit */
export interface RepoChange {
  /** Latest commit */
  commit: string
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

/** Tells whether the repository of an audit changed since, in a way that may matter. 1 request, or 2 if there are new commits */
export async function checkRepo(audit: AuditRecord, exclude?: string): Promise<RepoChange | undefined> {
  const repo = parseGitHubUrl(audit.source)
  if (!repo) return undefined
  const latest = await gitHubCommit(repo)
  // Audits made before commits were recorded
  if (!audit.commit) return latest.date > audit.date ? { commit: latest.sha } : undefined
  if (latest.sha === audit.commit) return undefined
  let diff: Comparison
  try {
    diff = await githubJson(`https://api.github.com/repos/${repo.owner}/${repo.repo}/compare/${audit.commit}...${latest.sha}`)
  } catch {
    // The audited commit may be gone, after a forced push
    return { commit: latest.sha }
  }
  if (diff.status !== 'ahead' || !diff.files || diff.files.length >= MAX_COMPARED) {
    return { commit: latest.sha, commits: diff.status === 'ahead' ? diff.total_commits : undefined }
  }
  const prefix = repo.path ? `${repo.path.replace(/\/$/, '')}/` : ''
  const files = auditedChanges(diff.files.flatMap(f => [f.filename, ...(f.previous_filename ? [f.previous_filename] : [])]), prefix, exclude)
  return files.length ? { commit: latest.sha, commits: diff.total_commits, files } : undefined
}
