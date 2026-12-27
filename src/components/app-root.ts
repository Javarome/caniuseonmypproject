import { store } from '../state/store'
import { esc } from '../util/html'
import { Component } from './base'
import { icon } from './icons'
import './audit-view'
import './browser-view'
import './feature-detail'
import './feature-list'
import './project-editor'

/** Application shell: header, project panel and the feature list or detail, routed by URL hash */
export class AppRoot extends Component {
  static styles = `
    :host { max-width: 1280px; margin: 0 auto; padding: 1.25rem; display: flex; flex-direction: column; gap: 1.25rem; min-height: 100vh; }
    header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 0.5rem 1rem; }
    h1 { font-size: 1.5rem; letter-spacing: -0.01em; }
    h1 a { color: var(--text); }
    h1 em { font-style: normal; color: var(--accent); }
    .layout { display: grid; grid-template-columns: 340px 1fr; gap: 1.25rem; align-items: start; flex: 1; }
    aside { scroll-margin-top: 1rem; display: flex; flex-direction: column; gap: 1rem; min-width: 0; }
    main { min-width: 0; display: flex; flex-direction: column; gap: 0.75rem; }
    nav { display: flex; gap: 0.25rem; border-bottom: 1px solid var(--border); }
    nav a { display: inline-flex; align-items: center; gap: 0.4em; padding: 0.45rem 0.85rem; color: var(--muted); font-weight: 600; font-size: 0.92rem; border-bottom: 2px solid transparent; margin-bottom: -1px; }
    nav a:hover { color: var(--text); text-decoration: none; }
    nav a[aria-current=page] { color: var(--accent); border-bottom-color: var(--accent); }
    nav .count { font-size: 0.75rem; background: var(--surface-2); color: var(--muted); border-radius: 999px; padding: 0 0.5em; }
    footer { font-size: 0.8rem; color: var(--muted); text-align: center; padding: 1rem 0 0.5rem; }
    @media (max-width: 860px) {
      .layout { grid-template-columns: 1fr; }
      aside { order: 2; }
    }
  `

  // Only the tabs depend on projects (inventory count)
  protected listensTo: ('projects' | 'ui')[] = ['projects']

  protected update() {
    this.renderNav()
  }

  private renderNav() {
    const nav = this.root.querySelector('nav')
    if (!nav) return
    const tab = /^(audit$|browser )/.test(this.route ?? '') ? 'audit' : 'features'
    nav.innerHTML = `
      <a href="#/" ${tab === 'features' ? 'aria-current="page"' : ''}>${icon('search')} Features <span class="count" title="Web features that can be checked">${Object.keys(store.db.features).length}</span></a>
      <a href="#/audit" ${tab === 'audit' ? 'aria-current="page"' : ''}>${icon('list')} Inventory &amp; audit <span class="count" title="Features used by the project">${store.inventory().length}</span></a>`
  }
  private route?: string

  protected render() {
    const updated = new Date(store.db.updated * 1000).toLocaleDateString(undefined, { dateStyle: 'medium' })
    this.root.innerHTML = `
      <header>
        <h1><a href="#/">Can I use… <em>on my project</em>?</a></h1>
        <span class="small muted">caniuse.com, filtered by your project's browser targets</span>
      </header>
      <div class="layout">
        <aside><ciu-project-editor></ciu-project-editor><ciu-projects-io></ciu-projects-io></aside>
        <main><nav aria-label="Views"></nav><div id="view"></div></main>
      </div>
      <footer>
        Live data from <a href="https://caniuse.com" target="_blank" rel="noopener">caniuse.com</a> by Alexis Deveria
        (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>) and
        <a href="https://github.com/web-platform-dx/web-features" target="_blank" rel="noopener">web-features</a> /
        <a href="https://github.com/mdn/browser-compat-data" target="_blank" rel="noopener">MDN browser-compat-data</a> (CC0):
        ${esc(store.db.sources.join(', '))}, caniuse updated ${esc(updated)}.
        Your projects stay in this browser.
      </footer>
    `
    this.route = undefined
    this.routeChanged()
  }

  protected wire() {
    window.addEventListener('hashchange', () => this.routeChanged())
    this.addEventListener('ciu-edit-project', () => this.$('aside').scrollIntoView({ behavior: 'smooth' }))
  }

  private routeChanged() {
    if (store.acceptShare(location.hash)) {
      history.replaceState(null, '', '#/')
    }
    const m = location.hash.match(/^#\/feature\/([^/?]+)/)
    const feature = m ? decodeURIComponent(m[1]!) : undefined
    const isAudit = location.hash.startsWith('#/audit')
    const browser = location.hash.match(/^#\/browser\/([^/?]+)\/([^/?]+)/)?.slice(1).map(decodeURIComponent)
    const route = feature ?? (isAudit ? 'audit' : browser ? `browser ${browser.join(' ')}` : '')
    if (route === this.route) return
    this.route = route
    store.setUi({ feature })
    this.renderNav()
    const main = this.$('#view')
    if (isAudit) {
      main.replaceChildren(document.createElement('ciu-audit-view'))
      window.scrollTo({ top: 0 })
      document.title = 'Inventory & audit — Can I use… on my project?'
    } else if (browser) {
      const view = document.createElement('ciu-browser-view')
      view.setAttribute('agent', browser[0]!)
      view.setAttribute('version', browser[1]!)
      main.replaceChildren(view)
      window.scrollTo({ top: 0 })
      document.title = `${store.db.agents[browser[0]!]?.name ?? browser[0]} ${browser[1]} — Can I use… on my project?`
    } else if (feature) {
      const detail = document.createElement('ciu-feature-detail')
      detail.setAttribute('feature', feature)
      main.replaceChildren(detail)
      window.scrollTo({ top: 0 })
      document.title = `${store.db.features[feature]?.title ?? feature} — Can I use… on my project?`
    } else {
      // Keep the list instance (and its scroll position) when coming back
      if (!this.list) this.list = document.createElement('ciu-feature-list')
      main.replaceChildren(this.list)
      document.title = 'Can I use… on my project?'
    }
  }

  private list?: HTMLElement
}

customElements.define('ciu-app', AppRoot)
