import browserslist from 'browserslist'
import type { CaniuseDb, Target } from './types'

export const PRESETS: { label: string; query: string }[] = [
  { label: 'Browserslist defaults', query: 'defaults' },
  { label: 'Baseline widely available', query: 'baseline widely available' },
  { label: 'Modern evergreen', query: 'last 2 versions, not dead, > 0.2%' },
  { label: 'Last year of releases', query: 'last 1 year, not dead' },
  { label: 'Broad legacy', query: '> 0.1%, last 4 versions, not dead, ios_saf >= 12' },
]

export interface Resolution {
  targets: Target[]
  error?: string
}

export function resolveQuery(query: string): Resolution {
  const q = query.trim()
  if (!q) return { targets: [] }
  try {
    const targets = browserslist(q).map(entry => {
      const [agent, version] = entry.split(' ') as [string, string]
      return { agent, version }
    })
    return { targets }
  } catch (e) {
    return { targets: [], error: e instanceof Error ? e.message : String(e) }
  }
}

export interface AgentTargets {
  agent: string
  versions: string[]
  usage: number
}

/** Targets grouped by browser, versions ordered oldest first */
export function groupTargets(db: CaniuseDb, targets: Target[]): AgentTargets[] {
  const groups = new Map<string, AgentTargets>()
  for (const { agent, version } of targets) {
    const data = db.agents[agent]
    if (!data) continue
    let g = groups.get(agent)
    if (!g) groups.set(agent, (g = { agent, versions: [], usage: 0 }))
    g.versions.push(version)
    const i = data.versions.indexOf(version)
    g.usage += i >= 0 ? data.usage[i] ?? 0 : 0
  }
  const order = Object.keys(db.agents)
  return [...groups.values()]
    .map(g => {
      const all = db.agents[g.agent]!.versions
      g.versions.sort((a, b) => all.indexOf(a) - all.indexOf(b))
      return g
    })
    .sort((a, b) => order.indexOf(a.agent) - order.indexOf(b.agent))
}

/**
 * Compacts a sorted list of versions into ranges of consecutive versions,
 * e.g. ["109", "146", "147", "148"] → "109, 146–148"
 */
export function formatVersions(allVersions: string[], versions: string[]): string {
  const parts: string[] = []
  let start: string | undefined
  let prevIndex = -2
  let prev: string | undefined
  const flush = () => {
    if (start === undefined) return
    // caniuse version names may contain hyphens ("18.5-18.7"): space the range dash then
    if (start === prev) parts.push(start)
    else parts.push(/-/.test(start + prev!) ? `${start} – ${prev}` : `${start}–${prev}`)
  }
  for (const v of versions) {
    const i = allVersions.indexOf(v)
    if (i !== prevIndex + 1) {
      flush()
      start = v
    }
    prev = v
    prevIndex = i
  }
  flush()
  return parts.join(', ')
}

/**
 * Extracts a browserslist query from the content of a package.json or .browserslistrc file.
 * For package.json, the "production" environment is used when the config is per-environment.
 */
export function extractQuery(content: string): string {
  const text = content.trim()
  if (text.startsWith('{')) {
    const pkg = JSON.parse(text)
    const conf = pkg.browserslist ?? pkg
    if (typeof conf === 'string') return conf
    if (Array.isArray(conf)) return conf.join(', ')
    if (conf && typeof conf === 'object') {
      const env = conf.production ?? conf.defaults ?? Object.values(conf)[0]
      if (Array.isArray(env)) return env.join(', ')
      if (typeof env === 'string') return env
    }
    throw new Error('No "browserslist" configuration found in this JSON')
  }
  // .browserslistrc: one query per line, # comments, [env] sections.
  const lines: string[] = []
  let section: string | undefined
  let productionLines: string[] | undefined
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim()
    if (!line) continue
    const header = line.match(/^\[(.+)\]$/)
    if (header) {
      section = header[1]!.trim()
      if (section.split(/\s+/).includes('production')) productionLines = []
      continue
    }
    if (section === undefined) lines.push(line)
    else if (productionLines && section.split(/\s+/).includes('production')) productionLines.push(line)
  }
  const chosen = productionLines?.length ? productionLines : lines
  if (!chosen.length) throw new Error('No browserslist query found')
  return chosen.join(', ')
}
