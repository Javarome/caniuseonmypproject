import { parseFlags, rawFlagsAt, type Level } from '../data/support'
import type { CaniuseDb, Target } from '../data/types'

export interface VersionReality {
  version: string
  level: Level
  usage: number
  targeted: boolean
  /** Features not supported in this version */
  missing: string[]
  /** Features only partially supported in this version */
  partial: string[]
  /** Features not supported in this version, but polyfilled, feature-detected or degrading gracefully */
  mitigated: string[]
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
  /** Global usage (%) of all browser versions where every feature is fully supported */
  worksFullUsage: number
}

const RANK: Record<Level, number> = { y: 0, u: 1, a: 2, n: 3 }

/**
 * Computes where code using the given features actually works, compared with the declared targets.
 * Prefixed support counts as full when a CSS prefixer is used, partial otherwise.
 * Unsupported features listed in `mitigated` (polyfilled, feature-detected…) degrade instead of breaking.
 */
export function computeReality(
  db: CaniuseDb,
  features: string[],
  targets: Target[],
  prefixerUsed = false,
  mitigated: Set<string> = new Set(),
): Reality {
  const targeted = new Set(targets.map(t => `${t.agent} ${t.version}`))
  const agents: AgentReality[] = []
  let declaredUsage = 0
  let declaredWorkingUsage = 0
  let declaredFullUsage = 0
  let worksUsage = 0
  let worksFullUsage = 0

  for (const [agentId, agent] of Object.entries(db.agents)) {
    const versions: VersionReality[] = []
    agent.versions.forEach((version, i) => {
      if (agent.released[i] === null) return
      let level: Level = 'y'
      const missing: string[] = []
      const partial: string[] = []
      const mitigatedHere: string[] = []
      for (const id of features) {
        const feature = db.features[id]
        if (!feature) continue
        const flags = parseFlags(rawFlagsAt(feature.stats[agentId], i))
        let l = flags.level
        if (l === 'y' && flags.prefix && !prefixerUsed) l = 'a'
        // Unknown support is not counted as a blocker
        if (l === 'u') continue
        if (l === 'n' && mitigated.has(id)) {
          mitigatedHere.push(id)
          l = 'a'
        } else if (l === 'n') missing.push(id)
        else if (l === 'a') partial.push(id)
        if (RANK[l] > RANK[level]) level = l
      }
      const usage = agent.usage[i] ?? 0
      const isTargeted = targeted.has(`${agentId} ${version}`)
      versions.push({ version, level, usage, targeted: isTargeted, missing, partial, mitigated: mitigatedHere })
      const works = level === 'y' || level === 'a'
      if (works) worksUsage += usage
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
    })
  }
  return { agents, declaredUsage, declaredWorkingUsage, declaredFullUsage, worksUsage, worksFullUsage }
}

/** Differences between two sets of targets */
export function compareTargets(a: Target[], b: Target[]): { onlyA: Target[]; onlyB: Target[] } {
  const key = (t: Target) => `${t.agent} ${t.version}`
  const setA = new Set(a.map(key))
  const setB = new Set(b.map(key))
  return { onlyA: a.filter(t => !setB.has(key(t))), onlyB: b.filter(t => !setA.has(key(t))) }
}
