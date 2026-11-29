import type { CaniuseDb, Target } from './types'

/** Browsers grouped by platform, as shown in the target picker */
export const PLATFORMS: { id: string; label: string; agents: string[] }[] = [
  { id: 'desktop', label: 'Desktop', agents: ['chrome', 'edge', 'firefox', 'safari', 'opera', 'ie'] },
  { id: 'ios', label: 'iOS / iPadOS', agents: ['ios_saf'] },
  { id: 'android', label: 'Android', agents: ['and_chr', 'samsung', 'and_ff', 'android', 'op_mob', 'and_uc', 'and_qq'] },
  { id: 'other', label: 'Other mobile', agents: ['op_mini', 'kaios', 'baidu', 'bb', 'ie_mob'] },
]

/** Released versions of a browser, oldest first */
export function releasedVersions(db: CaniuseDb, agent: string): string[] {
  const a = db.agents[agent]
  if (!a) return []
  return a.versions.filter((_, i) => a.released[i] !== null)
}

/**
 * caniuse only tracks the latest version of some browsers (Chrome for Android, UC…):
 * they can only be picked as a whole
 */
export function isSingleVersion(db: CaniuseDb, agent: string): boolean {
  return releasedVersions(db, agent).length <= 1
}

/** For each targeted browser, the oldest targeted version: the picker's view of any query */
export function picksFromTargets(db: CaniuseDb, targets: Target[]): Map<string, string> {
  const picks = new Map<string, string>()
  for (const { agent, version } of targets) {
    const versions = db.agents[agent]?.versions
    if (!versions) continue
    const current = picks.get(agent)
    if (current === undefined || versions.indexOf(version) < versions.indexOf(current)) picks.set(agent, version)
  }
  return picks
}

/** Whether the targeted versions of a browser are all the versions from the oldest one to the latest release */
export function isContinuous(db: CaniuseDb, agent: string, targets: Target[]): boolean {
  const released = releasedVersions(db, agent)
  const targeted = new Set(targets.filter(t => t.agent === agent).map(t => t.version))
  if (!targeted.size) return true
  const first = released.findIndex(v => targeted.has(v))
  return released.slice(first).every(v => targeted.has(v))
}

/** Default minimum version when picking a browser: its previous release ("last 2 versions") */
export function defaultPick(db: CaniuseDb, agent: string): string | undefined {
  const released = releasedVersions(db, agent)
  return released[Math.max(0, released.length - 2)]
}

/**
 * Explicit Browserslist query for picked browsers and their minimum versions.
 * Browsers that caniuse tracks with a single version get "last 1 <browser> version" to follow new releases.
 */
export function queryFromPicks(db: CaniuseDb, picks: Map<string, string>): string {
  const order = PLATFORMS.flatMap(p => p.agents)
  return [...picks]
    .filter(([agent]) => db.agents[agent])
    .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
    .map(([agent, version]) => {
      if (agent === 'op_mini') return 'op_mini all'
      if (isSingleVersion(db, agent)) return `last 1 ${agent} version`
      // Browserslist does not accept caniuse ranges ("15.2-15.3") in comparisons: use their first bound
      return `${agent} >= ${version.split('-')[0]}`
    })
    .join(', ')
}

/**
 * Browsers available on each operating system. Browserslist and caniuse do not split desktop usage by OS:
 * Chrome on Windows and on macOS are the same targets, so picking an OS picks its browsers.
 * On iOS/iPadOS every browser uses Safari's engine, hence "ios_saf" only.
 */
export const OPERATING_SYSTEMS: { id: string; label: string; agents: string[] }[] = [
  { id: 'windows', label: 'Windows', agents: ['chrome', 'edge', 'firefox', 'opera', 'ie'] },
  { id: 'macos', label: 'macOS', agents: ['safari', 'chrome', 'edge', 'firefox', 'opera'] },
  { id: 'linux', label: 'Linux', agents: ['chrome', 'edge', 'firefox', 'opera'] },
  { id: 'ios', label: 'iOS / iPadOS', agents: ['ios_saf'] },
  { id: 'android', label: 'Android', agents: ['and_chr', 'samsung', 'and_ff', 'android', 'op_mob', 'and_uc', 'and_qq'] },
  { id: 'kaios', label: 'KaiOS', agents: ['kaios'] },
]

/** Whether all the browsers of an OS are picked */
export function isOsPicked(db: CaniuseDb, picks: Map<string, string>, osId: string): boolean {
  const os = OPERATING_SYSTEMS.find(o => o.id === osId)!
  return os.agents.filter(a => db.agents[a]).every(a => picks.has(a))
}

/**
 * Picks or unpicks the browsers of an OS. Unpicking keeps the browsers still needed by another picked OS
 * (unpicking Windows while macOS is picked only removes IE).
 */
export function toggleOs(db: CaniuseDb, picks: Map<string, string>, osId: string, on: boolean): Map<string, string> {
  const result = new Map(picks)
  const os = OPERATING_SYSTEMS.find(o => o.id === osId)!
  const agents = os.agents.filter(a => db.agents[a])
  if (on) {
    for (const a of agents) if (!result.has(a)) result.set(a, defaultPick(db, a) ?? 'all')
    return result
  }
  const keptBy = OPERATING_SYSTEMS.filter(o => o.id !== osId && isOsPicked(db, picks, o.id)).flatMap(o => o.agents)
  for (const a of agents) if (!keptBy.includes(a)) result.delete(a)
  return result
}
