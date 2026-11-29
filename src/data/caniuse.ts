import type { Agent, CaniuseDb, FeatureData } from './types'

/** Subset of caniuse's fulldata-json/data-2.0.json used here */
export interface RawCaniuse {
  updated: number
  statuses: Record<string, string>
  agents: Record<
    string,
    {
      browser: string
      abbr: string
      type: 'desktop' | 'mobile'
      version_list: { version: string; global_usage: number; release_date: number | null }[]
    }
  >
  data: Record<
    string,
    {
      title: string
      description: string
      spec: string
      status: string
      links: { url: string; title: string }[]
      categories: string[]
      stats: Record<string, Record<string, string>>
      notes: string
      notes_by_num: Record<string, string>
      keywords: string
      parent: string
    }
  >
}

/**
 * Converts caniuse's full data into the app's compact form.
 * Support stats are run-length encoded along each browser's ordered version list:
 *   stats[agent] = [[versionIndex, flags], ...]  (a new entry only when flags change)
 */
export function convertCaniuse(src: RawCaniuse, version = ''): CaniuseDb {
  const agents: Record<string, Agent> = {}
  for (const [id, a] of Object.entries(src.agents)) {
    agents[id] = {
      name: a.browser,
      abbr: a.abbr,
      type: a.type,
      versions: a.version_list.map(v => v.version),
      usage: a.version_list.map(v => v.global_usage),
      released: a.version_list.map(v => v.release_date ?? null),
    }
  }
  const features: Record<string, FeatureData> = {}
  for (const [id, f] of Object.entries(src.data)) {
    const stats: FeatureData['stats'] = {}
    for (const [agentId, byVersion] of Object.entries(f.stats)) {
      const agent = agents[agentId]
      if (!agent) continue
      const runs: [number, string][] = []
      let last: string | undefined
      agent.versions.forEach((v, i) => {
        const flags = byVersion[v] ?? 'u'
        if (flags !== last) runs.push([i, flags])
        last = flags
      })
      stats[agentId] = runs
    }
    features[id] = {
      title: f.title,
      description: f.description,
      spec: f.spec,
      status: f.status,
      categories: f.categories,
      keywords: f.keywords,
      links: f.links,
      notes: f.notes,
      notesByNum: f.notes_by_num,
      parent: f.parent || undefined,
      stats,
      source: 'caniuse',
    }
  }
  return {
    updated: src.updated,
    sources: [`caniuse-db${version ? `@${version}` : ''}`],
    statuses: src.statuses,
    agents,
    features,
  }
}
