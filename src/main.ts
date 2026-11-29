import './styles/global.css'
import { loadDb } from './data/load'
import { store } from './state/store'

async function start() {
  const status = document.querySelector('ciu-app')
  store.db = await loadDb(text => {
    if (status) status.textContent = text
  })
  // Drop features that no longer exist in caniuse from stored projects
  for (const p of store.projects) p.features = p.features.filter(id => id in store.db.features)
  await import('./components/app-root')
  document.body.replaceChildren(document.createElement('ciu-app'))
}

start().catch(err => {
  console.error(err)
  document.body.textContent = `Sorry, the support data could not be loaded (${err instanceof Error ? err.message : err}). Check your connection and reload the page.`
})
