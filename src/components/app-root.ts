import { store } from '../state/store'
import { esc } from '../util/html'
import { Component } from './base'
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
    aside { position: sticky; top: 0.5rem; }
    main { min-width: 0; }
    footer { font-size: 0.8rem; color: var(--muted); text-align: center; padding: 1rem 0 0.5rem; }
    @media (max-width: 860px) {
      .layout { grid-template-columns: 1fr; }
      aside { position: static; order: 2; scroll-margin-top: 1rem; }
    }
  `

  protected listensTo: ('projects' | 'ui')[] = []
  private route?: string

  protected render() {
    const updated = new Date(store.db.updated * 1000).toLocaleDateString(undefined, { dateStyle: 'medium' })
    this.root.innerHTML = `
      <header>
        <h1><a href="#/">Can I use… <em>on my project</em>?</a></h1>
        <span class="small muted">caniuse.com, filtered by your project's browser targets</span>
      </header>
      <div class="layout">
        <aside><ciu-project-editor></ciu-project-editor></aside>
        <main></main>
      </div>
      <footer>
        Support data from <a href="https://caniuse.com" target="_blank" rel="noopener">caniuse.com</a> by Alexis Deveria
        (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>), ${esc(store.db.source)}, updated ${esc(updated)}.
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
    const route = feature ?? ''
    if (route === this.route) return
    this.route = route
    store.setUi({ feature })
    const main = this.$('main')
    if (feature) {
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
