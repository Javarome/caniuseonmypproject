import browserslist from 'browserslist'
import { convertCaniuse, type RawCaniuse } from './caniuse'
import type { CaniuseDb } from './types'
import { addWebFeatures, blinkReleases, type EngineReleases, type RawWebFeatures } from './webfeatures'

/**
 * Live data sources, fetched by the browser on each visit (revalidated through the HTTP cache),
 * so the site is always as up to date as caniuse and web-features themselves.
 */
const CANIUSE_URL = 'https://cdn.jsdelivr.net/npm/caniuse-db/fulldata-json/data-2.0.json'
const WEB_FEATURES_URL = 'https://cdn.jsdelivr.net/npm/web-features/data.json'
const BCD_BROWSER_URL = (name: string) => `https://cdn.jsdelivr.net/gh/mdn/browser-compat-data@main/browsers/${name}.json`
const CHROMIUM_BROWSERS = ['opera', 'opera_android', 'samsunginternet_android']

async function fetchJson<T>(url: string): Promise<{ data: T; version: string }> {
  // "no-cache" revalidates with the CDN (cheap 304 when unchanged) instead of trusting a week-old copy
  const res = await fetch(url, { cache: 'no-cache' })
  if (!res.ok) throw new Error(`${url} answered HTTP ${res.status}`)
  return { data: (await res.json()) as T, version: res.headers.get('x-jsd-version') ?? '' }
}

/** Makes Browserslist resolve queries with the fetched caniuse data instead of its bundled copy */
export function syncBrowserslist(raw: RawCaniuse) {
  const usage: Record<string, number> = {}
  for (const [name, agent] of Object.entries(raw.agents)) {
    const versions = agent.version_list.map(v => v.version)
    const releaseDate: Record<string, number | null> = {}
    for (const v of agent.version_list) releaseDate[v.version] = v.release_date
    browserslist.data[name] = {
      name,
      versions,
      released: agent.version_list.filter(v => v.release_date !== null).map(v => v.version),
      releaseDate,
    }
    const aliases: Record<string, string> = {}
    for (const v of agent.version_list) {
      usage[`${name} ${v.version}`] = v.global_usage
      if (v.version.includes('-')) for (const part of v.version.split('-')) aliases[part] = v.version
    }
    browserslist.versionAliases[name] = aliases
  }
  browserslist.usage.global = usage
  browserslist.cache = {}
}

export async function loadDb(onStatus: (text: string) => void = () => {}): Promise<CaniuseDb> {
  onStatus('Fetching caniuse and web-features data…')
  const [caniuse, webFeatures, ...engines] = await Promise.all([
    fetchJson<RawCaniuse>(CANIUSE_URL),
    // web-features is a bonus: the site still works with caniuse only
    fetchJson<RawWebFeatures>(WEB_FEATURES_URL).catch(e => {
      console.warn('web-features unavailable', e)
      return undefined
    }),
    ...CHROMIUM_BROWSERS.map(name =>
      fetchJson<Parameters<typeof blinkReleases>[0]>(BCD_BROWSER_URL(name))
        .then(r => [name, blinkReleases(r.data)] as const)
        .catch(() => undefined),
    ),
  ])
  onStatus('Preparing data…')
  syncBrowserslist(caniuse.data)
  const db = convertCaniuse(caniuse.data, caniuse.version)
  if (webFeatures) {
    const releases: Record<string, EngineReleases> = Object.fromEntries(engines.filter(e => e !== undefined))
    addWebFeatures(db, webFeatures.data, releases, webFeatures.version)
  }
  return db
}
