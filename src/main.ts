import './styles/global.css'
import { store } from './state/store'
import type { CaniuseDb } from './data/types'

async function start() {
  const response = await fetch(`${import.meta.env.BASE_URL}data/caniuse.json`)
  if (!response.ok) throw new Error(`Could not load support data (HTTP ${response.status})`)
  store.db = (await response.json()) as CaniuseDb
  // Drop features that no longer exist in caniuse from stored projects
  for (const p of store.projects) p.features = p.features.filter(id => id in store.db.features)
  await import('./components/app-root')
  document.body.replaceChildren(document.createElement('ciu-app'))
}

start().catch(err => {
  console.error(err)
  document.body.textContent = `Sorry, the app failed to start: ${err instanceof Error ? err.message : err}`
})
