import { checkRepo, isDetectionOutdated, type RepoChange } from '../audit/freshness'
import { parseGitHubUrl } from '../audit/sources'
import { store } from '../state/store'
import { esc } from '../util/html'
import { Component } from './base'
import { icon } from './icons'
import type { AuditView } from './audit-view'
import './audit-view'
import './browser-view'
import './feature-detail'
import './feature-list'
import './project-editor'

/** When there is no room for the project beside the views */
const NARROW = '(max-width: 860px)'

/** Between two checks of the same repository: GitHub allows 60 requests per hour */
const CHECK_INTERVAL = 10 * 60_000

/** Application shell: header, project panel and the feature list or detail, routed by URL hash */
export class AppRoot extends Component {
  static styles = `
    :host { max-width: 1280px; margin: 0 auto; padding: 1.25rem; display: flex; flex-direction: column; gap: 1.25rem; min-height: 100vh; }
    header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 0.5rem 1rem; }
    h1 { font-size: 1.5rem; letter-spacing: -0.01em; }
    h1 a { color: var(--text); }
    h1 em { font-style: normal; color: var(--accent); }
    .layout { display: grid; grid-template: 'project nav' auto 'project view' 1fr / 340px minmax(0, 1fr); gap: 0.75rem 1.25rem; align-items: start; flex: 1; }
    aside { grid-area: project; display: flex; flex-direction: column; gap: 1rem; min-width: 0; }
    main { grid-area: view; min-width: 0; }
    nav { grid-area: nav; min-width: 0; overflow-x: auto; overflow-y: hidden; display: flex; gap: 0.25rem; border-bottom: 1px solid var(--border); }
    nav a { flex: none; display: inline-flex; align-items: center; gap: 0.4em; padding: 0.45rem 0.85rem; color: var(--muted); font-weight: 600; font-size: 0.92rem; border-bottom: 2px solid transparent; }
    nav a:hover { color: var(--text); text-decoration: none; }
    nav a[aria-current=page] { color: var(--accent); border-bottom-color: var(--accent); }
    nav .count { font-size: 0.75rem; background: var(--surface-2); color: var(--muted); border-radius: 999px; padding: 0 0.5em; }
    .changed:empty { display: none; }
    .changed { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 0.75rem; margin-bottom: 0.75rem; padding: 0.6rem 0.85rem; border: 1px solid var(--accent); border-radius: 8px; background: var(--surface); font-size: 0.9rem; }
    .changed > span { flex: 1 1 16rem; min-width: 0; overflow-wrap: anywhere; }
    footer { font-size: 0.8rem; color: var(--muted); text-align: center; padding: 1rem 0 0.5rem; }
    /* The project becomes a tab, before the others */
    @media ${NARROW} {
      .layout { grid-template: 'nav' auto 'view' 1fr / minmax(0, 1fr); }
      aside { grid-area: view; }
      .layout:not(.on-project) aside, .on-project main { display: none; }
    }
    @media (max-width: 480px) { nav a { padding: 0.45rem 0.5rem; font-size: 0.85rem; } nav .icon { display: none; } }
  `

  // Only the tabs depend on projects (inventory count)
  protected listensTo: ('projects' | 'ui')[] = ['projects']

  protected update() {
    this.renderNav()
    this.renderChange()
    this.checkRepo()
  }

  /** Last check of each audit: a new audit is another key */
  private checks = new Map<string, { time: number; change?: RepoChange }>()
  /** Changes the user does not want to audit now, or that are being audited */
  private dismissed = new Set<string>()

  private get auditKey(): string {
    const { id, audit, exclude } = store.project
    return `${id} ${audit?.date} ${exclude ?? ''}`
  }

  /** Looks for changes in the repository of the current project, at most every few minutes */
  private async checkRepo() {
    const { audit, exclude } = store.project
    if (!audit || !parseGitHubUrl(audit.source) || document.hidden) return
    const key = this.auditKey
    const last = this.checks.get(key)
    if (last && Date.now() - last.time < CHECK_INTERVAL) return
    const check = { time: Date.now(), change: last?.change }
    this.checks.set(key, check)
    try {
      check.change = await checkRepo(audit, exclude)
    } catch {
      // Offline, rate limit, repository gone: not worth disturbing, an audit will tell
      return
    }
    this.renderChange()
  }

  private renderChange() {
    const bar = this.root.querySelector('.changed')
    if (!bar) return
    const { audit, name } = store.project
    const { change, outdated } = this.changes()
    if (!audit || (!change && !outdated)) return bar.replaceChildren()
    const repo = parseGitHubUrl(audit.source)
    const improved = outdated
      ? `<span title="The audit may show false positives that are now fixed, or miss features that are now detected">The detection of features ${change ? 'also ' : ''}improved since ${change ? 'then' : `the audit of <strong>${esc(name)}</strong>`}.</span>`
      : ''
    bar.innerHTML = `
      <span>${change ? this.describeChange(change) : ''} ${improved}</span>
      ${
        repo
          ? `<button class="primary" id="refresh-audit">${icon('search')} Update the audit</button>`
          : `<button class="primary" id="refresh-folder">${icon('folder')} Audit the folder again…</button>`
      }
      <button id="dismiss-change">Not now</button>`
  }

  /** What the user was not told yet about the current audit: a change of its repository, a better detection */
  private changes(): { change?: RepoChange; outdated: boolean } {
    const { id, audit } = store.project
    const change = this.checks.get(this.auditKey)?.change
    return {
      change: change && !this.dismissed.has(`${id} ${change.commit}`) ? change : undefined,
      outdated: !!audit && isDetectionOutdated(audit) && !this.dismissed.has(`${id} detection ${audit.date}`),
    }
  }

  private describeChange(change: RepoChange): string {
    const { audit, name } = store.project
    const repo = parseGitHubUrl(audit!.source)!
    const url = `https://github.com/${repo.owner}/${repo.repo}/${change.base ? `compare/${change.base}...${change.commit}` : `commit/${change.commit}`}`
    const count = (n: number, what: string) => `${n.toLocaleString()} ${what}${n === 1 ? '' : 's'}`
    const details = [change.commits ? count(change.commits, 'commit') : '', change.files?.length ? `${count(change.files.length, 'file')} to audit` : ''].filter(Boolean).join(', ')
    const listed = change.files?.slice(0, 20).join('\n') ?? ''
    const updated = change.dependencies ?? []
    const shown = updated.slice(0, 3).map(d => `<code>${esc(d.name)}</code> ${esc(d.from)} → ${esc(d.to ?? 'removed')}`)
    const versions = updated.length
      ? ` <span title="${esc(updated.slice(0, 30).map(d => `${d.name} ${d.from} → ${d.to ?? 'removed'}`).join('\n'))}">Updated ${updated.length === 1 ? 'dependency' : 'dependencies'}: ${shown.join(', ')}${updated.length > 3 ? ` and ${updated.length - 3} more` : ''}.</span>`
      : ''
    return `The code of <strong>${esc(name)}</strong> <a href="${esc(url)}" target="_blank" rel="noopener" title="${esc(listed || 'See the changes on GitHub')}">changed on GitHub</a> since its audit${details ? ` (${details})` : ''}.${versions}`
  }

  private dismissChange() {
    const { id, audit } = store.project
    const { change, outdated } = this.changes()
    if (change) this.dismissed.add(`${id} ${change.commit}`)
    if (outdated) this.dismissed.add(`${id} detection ${audit!.date}`)
    this.renderChange()
  }

  private renderNav() {
    const nav = this.root.querySelector('nav')
    if (!nav) return
    const narrow = this.narrow.matches
    const tab = /^(audit$|browser )/.test(this.route ?? '') ? 'audit' : this.route === 'project' && narrow ? 'project' : 'features'
    nav.innerHTML = `
      ${narrow ? `<a href="#/project" title="${esc(store.project.name)}: name and browser targets" ${tab === 'project' ? 'aria-current="page"' : ''}>${icon('folder')} Project</a>` : ''}
      <a href="#/" ${tab === 'features' ? 'aria-current="page"' : ''}>${icon('search')} Features <span class="count" title="Web features that can be checked">${Object.keys(store.db.features).length}</span></a>
      <a href="#/audit" ${tab === 'audit' ? 'aria-current="page"' : ''}>${icon('list')} Inventory &amp; audit <span class="count" title="Features used by the project">${store.inventory().length}</span></a>`
  }
  private route?: string
  private narrow = window.matchMedia(NARROW)

  protected render() {
    const updated = new Date(store.db.updated * 1000).toLocaleDateString(undefined, { dateStyle: 'medium' })
    this.root.innerHTML = `
      <header>
        <h1><a href="#/">Can I use… <em>on my project</em>?</a></h1>
        <span class="small muted">caniuse.com, filtered by your project's browser targets</span>
      </header>
      <div class="layout">
        <nav aria-label="Views"></nav>
        <aside><ciu-project-editor></ciu-project-editor><ciu-projects-io></ciu-projects-io></aside>
        <main><div class="changed" role="status"></div><div id="view"></div></main>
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
    this.renderChange()
    this.checkRepo()
  }

  protected wire() {
    window.addEventListener('hashchange', () => this.routeChanged())
    document.addEventListener('visibilitychange', () => this.checkRepo())
    this.on('click', '#dismiss-change', () => this.dismissChange())
    this.on('click', '#refresh-audit', () => {
      this.dismissChange()
      location.hash = '#/audit'
      this.routeChanged()
      this.root.querySelector<AuditView>('ciu-audit-view')?.refresh()
    })
    // The folder still has to be chosen: the banner stays until it is audited
    this.on('click', '#refresh-folder', () => {
      location.hash = '#/audit'
      this.routeChanged()
      this.root.querySelector<AuditView>('ciu-audit-view')?.pickFolder()
    })
    this.narrow.addEventListener('change', () => this.renderNav())
  }

  private routeChanged() {
    if (store.acceptShare(location.hash)) {
      history.replaceState(null, '', '#/')
    }
    const m = location.hash.match(/^#\/feature\/([^/?]+)/)
    const feature = m ? decodeURIComponent(m[1]!) : undefined
    const isAudit = location.hash.startsWith('#/audit')
    const browser = location.hash.match(/^#\/browser\/([^/?]+)\/([^/?]+)/)?.slice(1).map(decodeURIComponent)
    const isProject = location.hash.startsWith('#/project')
    const route = feature ?? (isProject ? 'project' : isAudit ? 'audit' : browser ? `browser ${browser.join(' ')}` : '')
    if (route === this.route) return
    this.route = route
    store.setUi({ feature })
    this.renderNav()
    this.$('.layout').classList.toggle('on-project', isProject)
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
