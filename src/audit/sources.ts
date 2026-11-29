import { extractQuery } from '../data/targets'
import type { DynamicRule } from './bcd-rules'
import { detectTooling, isScannable, Scanner, type ScanResult } from './scan'

/** A set of files to audit, from GitHub or a local folder */
export interface AuditSource {
  /** Human-readable label (repository URL or folder name) */
  label: string
  /** Base URL to link a file at a line, if browsable */
  blobUrl?: string
  files: { path: string; size: number }[]
  read(path: string): Promise<string>
  truncated?: boolean
}

export interface Progress {
  phase: string
  done?: number
  total?: number
}

const MAX_FILES = 2000
const MAX_SIZE = 400_000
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

async function githubJson(url: string) {
  const res = await fetch(url, { headers: { Accept: 'application/vnd.github+json' } })
  if (res.status === 403 || res.status === 429) {
    const reset = res.headers.get('x-ratelimit-reset')
    const when = reset ? ` Try again after ${new Date(Number(reset) * 1000).toLocaleTimeString()}.` : ''
    throw new Error(`GitHub API rate limit reached (60 requests/hour without sign-in).${when}`)
  }
  if (res.status === 404) throw new Error('Repository not found (it must be public).')
  if (!res.ok) throw new Error(`GitHub API error ${res.status}`)
  return res.json()
}

export async function gitHubSource(input: string): Promise<AuditSource> {
  const parsed = parseGitHubUrl(input)
  if (!parsed) throw new Error('Enter a GitHub repository URL, e.g. https://github.com/owner/repo')
  const { owner, repo } = parsed
  const api = `https://api.github.com/repos/${owner}/${repo}`
  const ref = parsed.ref ?? (await githubJson(api)).default_branch
  const tree = await githubJson(`${api}/git/trees/${encodeURIComponent(ref)}?recursive=1`)
  const prefix = parsed.path ? `${parsed.path.replace(/\/$/, '')}/` : ''
  const files = (tree.tree as { path: string; type: string; size?: number }[])
    .filter(e => e.type === 'blob' && e.path.startsWith(prefix))
    .map(e => ({ path: e.path, size: e.size ?? 0 }))
  return {
    label: `github.com/${owner}/${repo}${parsed.ref ? `/tree/${ref}` : ''}${parsed.path ? `/${parsed.path}` : ''}`,
    blobUrl: `https://github.com/${owner}/${repo}/blob/${ref}/`,
    files,
    truncated: tree.truncated,
    async read(path) {
      const res = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(ref)}/${path.split('/').map(encodeURIComponent).join('/')}`)
      if (!res.ok) throw new Error(`Could not read ${path} (${res.status})`)
      return res.text()
    },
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
    read: path => byPath.get(path)!.text(),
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

export async function runAudit(
  source: AuditSource,
  onProgress: (p: Progress) => void,
  extraRules: DynamicRule[] = [],
): Promise<ScanResult & { skipped: number }> {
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

  const candidates = source.files.filter(f => isScannable(f.path) && f.size <= MAX_SIZE)
  const selected = candidates.slice(0, MAX_FILES)
  const skipped = candidates.length - selected.length
  const scanner = new Scanner(extraRules)
  let done = 0
  let next = 0
  const worker = async () => {
    while (next < selected.length) {
      const file = selected[next++]!
      try {
        scanner.scan(file.path, await source.read(file.path))
      } catch (e) {
        console.warn(e)
      }
      onProgress({ phase: 'Scanning files', done: ++done, total: selected.length })
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  return {
    filesScanned: scanner.filesScanned,
    findings: scanner.results(dependencyNames(pkg)),
    declaredQuery,
    declaredQueryFile,
    tooling: detectTooling(pkg),
    skipped,
  }
}
