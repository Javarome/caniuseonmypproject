import { parseFlags, rawFlagsAt, type Level } from '../data/support'
import { isSingleVersion } from '../data/picker'
import type { CaniuseDb, Target } from '../data/types'

/** `k`: every gap was acknowledged by the user */
export type RealityLevel = Level | 'k'

export interface VersionReality {
  version: string
  level: RealityLevel
  usage: number
  targeted: boolean
  /** Features not supported in this version */
  missing: string[]
  /** Features only partially supported in this version */
  partial: string[]
  /** Features not supported in this version, but polyfilled, feature-detected or degrading gracefully */
  mitigated: string[]
  /** Features not or partially supported in this version, which the user said is fine */
  acknowledged: string[]
  /** Features without support data in this browser */
  unknown: string[]
}

export interface AgentReality {
  agent: string
  /** Released versions, oldest first */
  versions: VersionReality[]
  /** First version from which the code works (full or partial support) up to the latest release */
  worksFrom?: string
  /** Targeted versions where at least one feature is not supported */
  broken: VersionReality[]
  /** Targeted versions with only partial support for some features, or relying on mitigations */
  degraded: VersionReality[]
  /** Targeted versions whose only gaps were acknowledged */
  settled: VersionReality[]
}

export interface Reality {
  agents: AgentReality[]
  /** Global usage (%) of the declared targets */
  declaredUsage: number
  /** Global usage (%) of the declared targets where the code works (full or partial support) */
  declaredWorkingUsage: number
  /** Global usage (%) of the declared targets where every feature is fully supported */
  declaredFullUsage: number
  /** Global usage (%) of all browser versions where the code works (full or partial support) */
  worksUsage: number
  /** Part of worksUsage in browsers without data about some features */
  unverifiedUsage: number
  /** Global usage (%) of all browser versions where every feature is fully supported */
  worksFullUsage: number
}

const RANK: Record<RealityLevel, number> = { y: 0, u: 1, k: 2, a: 3, n: 4 }

/**
 * Computes where code using the given features actually works, compared with the declared targets.
 * Prefixed support counts as full when a CSS prefixer is used, partial otherwise.
 * Unsupported features listed in `mitigated` (polyfilled, feature-detected…) degrade instead of breaking.
 * Gaps of the features in `acknowledged` are told apart, and do not count as problems.
 */
export function computeReality(
  db: CaniuseDb,
  features: string[],
  targets: Target[],
  prefixerUsed = false,
  mitigated: Set<string> = new Set(),
  acknowledged: Set<string> = new Set(),
): Reality {
  const targeted = new Set(targets.map(t => `${t.agent} ${t.version}`))
  const agents: AgentReality[] = []
  let declaredUsage = 0
  let declaredWorkingUsage = 0
  let declaredFullUsage = 0
  let worksUsage = 0
  let unverifiedUsage = 0
  let worksFullUsage = 0

  for (const [agentId, agent] of Object.entries(db.agents)) {
    const versions: VersionReality[] = []
    agent.versions.forEach((version, i) => {
      if (agent.released[i] === null) return
      let level: RealityLevel = 'y'
      const missing: string[] = []
      const partial: string[] = []
      const mitigatedHere: string[] = []
      const acknowledgedHere: string[] = []
      const unknown: string[] = []
      for (const id of features) {
        const feature = db.features[id]
        if (!feature) continue
        const flags = parseFlags(rawFlagsAt(feature.stats[agentId], i))
        let l: RealityLevel = flags.level
        if (l === 'y' && flags.prefix && !prefixerUsed) l = 'a'
        // Unknown support is not counted as a blocker
        if (l === 'u') {
          unknown.push(id)
          continue
        }
        if (l !== 'y' && acknowledged.has(id)) {
          acknowledgedHere.push(id)
          l = 'k'
        } else if (l === 'n' && mitigated.has(id)) {
          mitigatedHere.push(id)
          l = 'a'
        } else if (l === 'n') missing.push(id)
        else if (l === 'a') (mitigated.has(id) ? mitigatedHere : partial).push(id)
        if (RANK[l] > RANK[level]) level = l
      }
      const usage = agent.usage[i] ?? 0
      const isTargeted = targeted.has(`${agentId} ${version}`)
      versions.push({ version, level, usage, targeted: isTargeted, missing, partial, mitigated: mitigatedHere, acknowledged: acknowledgedHere, unknown })
      const works = level !== 'n'
      if (works) worksUsage += usage
      if (works && unknown.length) unverifiedUsage += usage
      if (level === 'y') worksFullUsage += usage
      if (isTargeted) {
        declaredUsage += usage
        if (works) declaredWorkingUsage += usage
        if (level === 'y') declaredFullUsage += usage
      }
    })
    let worksFrom: string | undefined
    for (let i = versions.length - 1; i >= 0 && versions[i]!.level !== 'n'; i--) worksFrom = versions[i]!.version
    agents.push({
      agent: agentId,
      versions,
      worksFrom,
      broken: versions.filter(v => v.targeted && v.level === 'n'),
      degraded: versions.filter(v => v.targeted && v.level === 'a'),
      settled: versions.filter(v => v.targeted && v.level === 'k'),
    })
  }
  return { agents, declaredUsage, declaredWorkingUsage, declaredFullUsage, worksUsage, unverifiedUsage, worksFullUsage }
}

/** Versions in which the code works up to the latest release, if it does and every feature has support data */
export function workingRange(agent: AgentReality): VersionReality[] {
  const range = agent.worksFrom === undefined ? [] : agent.versions.slice(agent.versions.findIndex(v => v.version === agent.worksFrom))
  return range.some(v => v.unknown.length) ? [] : range
}

/** Browserslist query targeting all the browsers in use where the code works */
export function workingQuery(db: CaniuseDb, reality: Reality): string {
  return reality.agents
    .flatMap(a => {
      const range = workingRange(a)
      if (!range.some(v => v.usage > 0)) return []
      if (a.agent === 'op_mini') return 'op_mini all'
      if (isSingleVersion(db, a.agent)) return `last 1 ${a.agent} version`
      return `${a.agent} >= ${range[0]!.version.split('-')[0]}`
    })
    .join(', ')
}

/** Differences between two sets of targets */
export function compareTargets(a: Target[], b: Target[]): { onlyA: Target[]; onlyB: Target[] } {
  const key = (t: Target) => `${t.agent} ${t.version}`
  const setA = new Set(a.map(key))
  const setB = new Set(b.map(key))
  return { onlyA: a.filter(t => !setB.has(key(t))), onlyB: b.filter(t => !setA.has(key(t))) }
}
