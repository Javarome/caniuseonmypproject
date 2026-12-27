import type { Agent, CaniuseDb, FeatureData, SupportRun, Target } from './types'

/** Support level of a feature in a single browser version */
export type Level = 'y' | 'a' | 'n' | 'u'

/** Overall verdict of a feature for a whole project */
export type Verdict = 'supported' | 'partial' | 'unsupported' | 'unknown'

export interface Flags {
  level: Level
  /** Needs a vendor prefix */
  prefix: boolean
  /** Disabled by default (behind a flag) */
  disabled: boolean
  /** A polyfill is available (caniuse "p") */
  polyfill: boolean
  notes: string[]
}

export function parseFlags(raw: string): Flags {
  const parts = raw.split(/\s+/)
  const first = parts[0] as string
  const disabled = parts.includes('d')
  let level: Level
  switch (first) {
    case 'y':
    case 'a':
    case 'n':
    case 'u':
      level = first
      break
    case 'p':
      level = 'n'
      break
    default:
      level = 'u'
  }
  // A feature behind a flag is not usable by end users.
  if (disabled) level = 'n'
  return {
    level,
    prefix: parts.includes('x'),
    disabled,
    polyfill: first === 'p',
    notes: parts.filter(p => p.startsWith('#')).map(p => p.slice(1)),
  }
}

/** Raw caniuse flags of a feature for a browser version index */
export function rawFlagsAt(runs: SupportRun[] | undefined, index: number): string {
  if (!runs || index < 0) return 'u'
  let flags = 'u'
  for (const [start, f] of runs) {
    if (start > index) break
    flags = f
  }
  return flags
}

export interface TargetSupport extends Flags {
  version: string
  usage: number
}

export interface AgentSupport {
  agent: string
  /** Targeted versions of this browser, oldest first */
  targets: TargetSupport[]
  /** Worst level among targeted versions */
  level: Level
  prefix: boolean
  /** First version from which support is full (unprefixed, enabled) up to the latest version, if any */
  since?: string
}

export interface FeatureSupport {
  id: string
  verdict: Verdict
  agents: AgentSupport[]
  /** Global usage share (%) of targeted versions */
  targetedUsage: number
  /** Global usage share (%) of targeted versions with full, unprefixed support */
  supportedUsage: number
  /** Number of targeted versions that do not support the feature */
  failing: number
  /** Global usage share (%) of targeted versions that do not support the feature */
  unsupportedUsage: number
  /** Number of targeted versions with partial or prefixed support */
  partialCount: number
  /** Global usage share (%) of targeted versions with partial or prefixed support */
  partialUsage: number
}

const LEVEL_RANK: Record<Level, number> = { y: 0, u: 1, a: 2, n: 3 }

function worst(a: Level, b: Level): Level {
  return LEVEL_RANK[a] >= LEVEL_RANK[b] ? a : b
}

/** First version of the trailing run of full, unprefixed support */
export function supportedSince(agent: Agent, runs: SupportRun[] | undefined): string | undefined {
  if (!runs?.length) return undefined
  // Ignore unreleased versions when looking at the tail.
  let lastReleased = agent.released.length - 1
  while (lastReleased > 0 && agent.released[lastReleased] === null) lastReleased--
  const isFull = (raw: string) => {
    const f = parseFlags(raw)
    return f.level === 'y' && !f.prefix
  }
  if (!isFull(rawFlagsAt(runs, lastReleased))) return undefined
  let since = 0
  for (const [start, raw] of runs) {
    if (start > lastReleased) break
    if (!isFull(raw)) since = -1
    else if (since === -1) since = start
  }
  return agent.versions[Math.max(since, 0)]
}

export function featureSupport(db: CaniuseDb, id: string, targets: Target[]): FeatureSupport {
  const feature: FeatureData = db.features[id]!
  const byAgent = new Map<string, AgentSupport>()
  let targetedUsage = 0
  let supportedUsage = 0
  let failing = 0
  let unsupportedUsage = 0
  let partialCount = 0
  let partialUsage = 0
  let known = 0
  let hasPartial = false

  for (const t of targets) {
    const agent = db.agents[t.agent]
    if (!agent) continue
    const index = agent.versions.indexOf(t.version)
    const flags = parseFlags(rawFlagsAt(feature.stats[t.agent], index))
    const usage = index >= 0 ? agent.usage[index] ?? 0 : 0
    let entry = byAgent.get(t.agent)
    if (!entry) {
      entry = { agent: t.agent, targets: [], level: 'y', prefix: false, since: supportedSince(agent, feature.stats[t.agent]) }
      byAgent.set(t.agent, entry)
    }
    entry.targets.push({ ...flags, version: t.version, usage })
    entry.level = worst(entry.level, flags.level)
    entry.prefix ||= flags.prefix
    targetedUsage += usage
    if (flags.level === 'y' && !flags.prefix) supportedUsage += usage
    if (flags.level === 'n') {
      failing++
      unsupportedUsage += usage
    }
    if (flags.level !== 'u') known++
    if (flags.level === 'a' || (flags.level === 'y' && flags.prefix)) {
      hasPartial = true
      partialCount++
      partialUsage += usage
    }
  }

  for (const entry of byAgent.values()) {
    entry.targets.sort((a, b) => db.agents[entry.agent]!.versions.indexOf(a.version) - db.agents[entry.agent]!.versions.indexOf(b.version))
  }

  // Browsers without data (e.g. Opera Mini for MDN features) do not decide the verdict, unless no browser has data
  const verdict: Verdict = failing > 0 ? 'unsupported' : hasPartial ? 'partial' : known === 0 && targets.length ? 'unknown' : 'supported'
  return {
    id,
    verdict,
    agents: [...byAgent.values()],
    targetedUsage,
    supportedUsage,
    failing,
    unsupportedUsage,
    partialCount,
    partialUsage,
  }
}

/** Share (0–1) of the targeted users without full support of a feature */
function share(usage: number, s: FeatureSupport): number {
  return s.targetedUsage ? usage / s.targetedUsage : 0
}

/** The gap shown for a feature: users missing support if any, else users with partial support */
function gapOf(s: FeatureSupport): { share: number; versions: number } | undefined {
  if (s.verdict === 'unsupported') return { share: share(s.unsupportedUsage, s), versions: s.failing }
  if (s.verdict === 'partial') return { share: share(s.partialUsage, s), versions: s.partialCount }
  return undefined
}

/**
 * Orders features by increasing gap (the share shown in their badge), to show the gaps that are the
 * least effort to close first; ties are broken by number of versions concerned. Features without any
 * gap come last.
 */
export function byMissingShare(a: FeatureSupport, b: FeatureSupport): number {
  const x = gapOf(a)
  const y = gapOf(b)
  if (!x || !y) return x ? -1 : y ? 1 : 0
  return x.share - y.share || x.versions - y.versions
}
