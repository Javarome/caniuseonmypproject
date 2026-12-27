import type { CaniuseDb, FeatureData } from './types'

/** Subset of web-features' data.json used here */
export interface RawWebFeatures {
  features: Record<
    string,
    {
      kind: 'feature' | 'moved' | 'split'
      name: string
      description: string
      spec?: string | string[]
      group?: string | string[]
      caniuse?: string | string[]
      compat_features?: string[]
      discouraged?: unknown
      status?: {
        baseline: 'high' | 'low' | false
        baseline_low_date?: string
        baseline_high_date?: string
        support: Record<string, string>
        by_compat_key?: Record<string, { support: Record<string, string> }>
      }
    }
  >
}

/** Releases of a Chromium-based browser, with the Chrome version they are based on */
export type EngineReleases = { version: string; chrome: number }[]

/** BCD browser file content (browsers/<name>.json) → releases based on Blink */
export function blinkReleases(bcdBrowserFile: { browsers: Record<string, { releases: Record<string, { engine?: string; engine_version?: string }> }> }): EngineReleases {
  const browser = Object.values(bcdBrowserFile.browsers)[0]!
  return Object.entries(browser.releases)
    .filter(([, r]) => r.engine === 'Blink' && r.engine_version)
    .map(([version, r]) => ({ version, chrome: parseFloat(r.engine_version!) }))
}

/** web-features core browsers → caniuse agents */
const CORE: Record<string, string> = {
  chrome: 'chrome',
  chrome_android: 'and_chr',
  edge: 'edge',
  firefox: 'firefox',
  firefox_android: 'and_ff',
  safari: 'safari',
  safari_ios: 'ios_saf',
}

/** caniuse agents of Chromium-based browsers, derived from Chrome support through their engine version */
const DERIVED: Record<string, { from: string; releases?: string }> = {
  opera: { from: 'chrome', releases: 'opera' },
  op_mob: { from: 'chrome_android', releases: 'opera_android' },
  samsung: { from: 'chrome_android', releases: 'samsunginternet_android' },
  // Android WebView follows Chrome for Android versions
  android: { from: 'chrome_android' },
}

/** "15.4" / "≤79" / "15.2-15.3" → comparable number arrays */
function parseVersion(v: string): number[] {
  return v.replace(/^≤/, '').split('-')[0]!.split('.').map(Number)
}

export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a)
  const y = parseVersion(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d) return d
  }
  return 0
}

const CATEGORY_BY_PREFIX: [RegExp, string][] = [
  [/^css\./, 'CSS'],
  [/^javascript\./, 'JS'],
  [/^api\./, 'JS API'],
  [/^html\./, 'HTML5'],
  [/^svg\./, 'SVG'],
  [/^http\./, 'Security'],
]

/** Member or event name of a BCD key: "api.HTMLElement.showPopover" → "showPopover", "api.URL.createObjectURL_static" → "createObjectURL" */
export function memberName(key: string): string | undefined {
  const p = key.split('.')
  const raw = p[0] === 'api' && p.length === 3 ? p[2] : p[0] === 'javascript' && p[1] === 'builtins' && p.length === 4 ? p[3] : undefined
  return raw?.replace(/_static$/, '')
}

/** Features supported everywhere since then are not worth detecting */
export const OLD = '2017-01-01'

const asArray = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v])

/**
 * Adds web-features (built on MDN browser-compat-data) for the features caniuse does not cover.
 * Ids are prefixed with "wf-". Support is known for the core browsers and Chromium-based ones;
 * other browsers (Opera Mini, UC, QQ, KaiOS…) are left unknown.
 */
export function addWebFeatures(db: CaniuseDb, src: RawWebFeatures, engines: Record<string, EngineReleases>, version = '') {
  let added = 0
  const owners = new Map<string, Set<string>>()
  for (const [id, f] of Object.entries(src.features)) {
    for (const key of f.compat_features ?? []) {
      const name = memberName(key)
      if (name) owners.set(name, (owners.get(name) ?? new Set()).add(id))
    }
  }
  db.memberOwners = Object.fromEntries([...owners].map(([name, ids]) => [name, ids.size]))
  const isOld = (support: Record<string, string> = {}) =>
    Object.entries(CORE).every(([bcd, agentId]) => {
      const since = support[bcd]
      if (!since) return false
      const agent = db.agents[agentId]
      // caniuse only knows the latest version of the Android browsers
      if (!agent || agentId.startsWith('and_')) return true
      const i = agent.versions.findIndex(v => v !== 'TP' && compareVersions(v, since) >= 0)
      const released = agent.released[i]
      return released != null && released * 1000 < Date.parse(OLD)
    })
  for (const [id, f] of Object.entries(src.features)) {
    if (f.kind !== 'feature' || !f.status) continue
    const covered = asArray(f.caniuse).flatMap(c => db.features[c] ?? [])
    for (const c of covered) c.bcd = [...(c.bcd ?? []), ...(f.compat_features ?? [])]
    if (covered.length) continue
    const support = f.status.support
    const stats: FeatureData['stats'] = {}
    const fill = (agentId: string, isSupported: (version: string) => boolean) => {
      const agent = db.agents[agentId]
      if (!agent) return
      const runs: [number, string][] = []
      let last: string | undefined
      agent.versions.forEach((v, i) => {
        const flags = isSupported(v) ? 'y' : 'n'
        if (flags !== last) runs.push([i, flags])
        last = flags
      })
      stats[agentId] = runs
    }
    for (const [bcd, agentId] of Object.entries(CORE)) {
      const since = support[bcd]
      fill(agentId, v => !!since && v !== 'TP' && compareVersions(v, since) >= 0)
    }
    for (const [agentId, { from, releases }] of Object.entries(DERIVED)) {
      const chromeSince = support[from]
      if (!releases) {
        fill(agentId, v => !!chromeSince && compareVersions(v, chromeSince) >= 0)
        continue
      }
      const list = engines[releases]
      if (!list) continue
      const blink = new Map(list.map(r => [r.version, r.chrome]))
      fill(agentId, v => {
        if (!chromeSince) return false
        // caniuse "15.0" vs BCD "15.0" / caniuse "80" vs BCD "80"
        const chrome = blink.get(v) ?? blink.get(`${v}.0`) ?? blink.get(v.replace(/\.0$/, ''))
        return chrome !== undefined && chrome >= parseFloat(chromeSince.replace('≤', ''))
      })
    }
    const keys = f.compat_features ?? []
    const category = CATEGORY_BY_PREFIX.find(([re]) => keys.some(k => re.test(k)))?.[1] ?? 'Other'
    const baseline = f.status.baseline
    db.features[`wf-${id}`] = {
      title: f.name,
      description: f.description,
      spec: asArray(f.spec)[0] ?? '',
      status: baseline === 'high' ? 'baseline-high' : baseline === 'low' ? 'baseline-low' : 'baseline-limited',
      categories: [category],
      keywords: [id, ...asArray(f.group), ...keys.map(k => k.split('.').slice(-2).join(' '))].join(' '),
      links: [
        { url: `https://webstatus.dev/features/${id}`, title: 'Web Platform Status' },
        { url: `https://developer.mozilla.org/search?q=${encodeURIComponent(f.name)}`, title: 'MDN' },
      ],
      notes: f.discouraged ? 'This feature is discouraged: it may be removed or replaced.' : '',
      notesByNum: {},
      stats,
      source: 'web-features',
      baseline: { status: baseline, lowDate: f.status.baseline_low_date, highDate: f.status.baseline_high_date },
      compat: keys,
      oldKeys: keys.filter(k => isOld(f.status!.by_compat_key?.[k]?.support)),
    }
    added++
  }
  Object.assign(db.statuses, {
    'baseline-high': 'Baseline: widely available',
    'baseline-low': 'Baseline: newly available',
    'baseline-limited': 'Limited availability',
  })
  db.sources.push(`web-features${version ? `@${version}` : ''} (MDN browser-compat-data)`)
  return added
}
