/** Compact caniuse data as produced by scripts/build-data.mjs */
export interface Agent {
  name: string
  abbr: string
  type: 'desktop' | 'mobile'
  /** Ordered from oldest to newest (including future releases) */
  versions: string[]
  /** Global usage share (%) for each version */
  usage: number[]
  /** Release timestamp (s) for each version, null if unreleased */
  released: (number | null)[]
}

/** [versionIndex, flags] — flags apply from this index until the next run */
export type SupportRun = [number, string]

export interface FeatureData {
  title: string
  description: string
  spec: string
  status: string
  categories: string[]
  keywords: string
  links: { url: string; title: string }[]
  notes: string
  notesByNum: Record<string, string>
  parent?: string
  stats: Record<string, SupportRun[]>
}

export interface CaniuseDb {
  updated: number
  source: string
  statuses: Record<string, string>
  agents: Record<string, Agent>
  features: Record<string, FeatureData>
}

/** A browser version targeted by a project, e.g. { agent: 'safari', version: '17.4' } */
export interface Target {
  agent: string
  version: string
}

export interface Project {
  id: string
  name: string
  /** Browserslist query defining what the project must support */
  query: string
  /** caniuse feature ids the project uses (or plans to use) */
  features: string[]
}
