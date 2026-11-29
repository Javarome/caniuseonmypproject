// Packs caniuse-db's full data into a compact JSON served by the site.
// Support stats are run-length encoded along each browser's ordered version list:
//   stats[agent] = [[versionIndex, flags], ...]  (a new entry only when flags change)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const src = JSON.parse(readFileSync(require.resolve('caniuse-db/fulldata-json/data-2.0.json'), 'utf8'))
const { version: dbVersion } = require('caniuse-db/package.json')

const agents = {}
for (const [id, a] of Object.entries(src.agents)) {
  agents[id] = {
    name: a.browser,
    abbr: a.abbr,
    type: a.type,
    versions: a.version_list.map(v => v.version),
    usage: a.version_list.map(v => Math.round(v.global_usage * 1e4) / 1e4),
    released: a.version_list.map(v => v.release_date ?? null),
  }
}

const features = {}
for (const [id, f] of Object.entries(src.data)) {
  const stats = {}
  for (const [agentId, byVersion] of Object.entries(f.stats)) {
    const agent = agents[agentId]
    if (!agent) continue
    const runs = []
    let last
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
  }
}

const out = { updated: src.updated, source: `caniuse-db@${dbVersion}`, statuses: src.statuses, agents, features }
const dest = resolve(dirname(fileURLToPath(import.meta.url)), '../public/data/caniuse.json')
mkdirSync(dirname(dest), { recursive: true })
const json = JSON.stringify(out)
writeFileSync(dest, json)
console.log(`Wrote ${Object.keys(features).length} features, ${Object.keys(agents).length} browsers (${(json.length / 1024).toFixed(0)} KB) to public/data/caniuse.json`)
