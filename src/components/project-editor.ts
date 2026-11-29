import { extractQuery, formatVersions, groupTargets, PRESETS } from '../data/targets'
import { store } from '../state/store'
import { esc, percent } from '../util/html'
import { Component } from './base'
import { icon } from './icons'

/** Project picker and editor of the project's browser targets */
export class ProjectEditor extends Component {
  static styles = `
    :host { display: flex; flex-direction: column; gap: 1rem; }
    section { padding: 1rem; display: flex; flex-direction: column; gap: 0.85rem; }
    .picker { display: flex; gap: 0.5rem; }
    .picker select { flex: 1; font-weight: 600; }
    textarea { font-family: var(--mono); font-size: 0.85rem; resize: vertical; min-height: 4.5em; }
    .presets { display: flex; flex-wrap: wrap; gap: 0.35rem; margin-top: 0.45rem; }
    .presets button { font-size: 0.78rem; padding: 0.2em 0.55em; }
    .presets button.active { background: var(--accent-soft); border-color: var(--accent); }
    .row { display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: center; }
    .help { font-size: 0.8rem; color: var(--muted); margin: 0.35rem 0 0; }
    .targets { list-style: none; margin: 0; padding: 0; font-size: 0.85rem; }
    .targets li { display: flex; justify-content: space-between; gap: 0.75rem; padding: 0.3rem 0; border-top: 1px solid var(--border); }
    .targets li:first-child { border-top: 0; }
    .targets .name { font-weight: 600; white-space: nowrap; }
    .targets .versions { color: var(--muted); text-align: right; font-family: var(--mono); font-size: 0.78rem; overflow-wrap: anywhere; }
    .coverage { display: flex; justify-content: space-between; align-items: baseline; }
    .coverage strong { font-size: 1.4rem; }
    .toast { font-size: 0.8rem; color: var(--y); }
    input[type=file] { display: none; }
  `

  private message = ''
  private queryTimer?: number

  protected render() {
    const project = store.project
    const { targets, error } = store.targets
    const groups = groupTargets(store.db, targets)
    const usage = groups.reduce((sum, g) => sum + g.usage, 0)
    this.root.innerHTML = `
      <section class="card">
        <div>
          <label for="project">Project</label>
          <div class="picker">
            <select id="project" aria-label="Current project">
              ${store.projects.map(p => `<option value="${esc(p.id)}" ${p.id === project.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
            </select>
            <button id="add" title="New project">${icon('plus')} New</button>
          </div>
        </div>
        <div>
          <label for="name">Name</label>
          <input type="text" id="name" value="${esc(project.name)}" autocomplete="off">
        </div>
        <div>
          <label for="query">Browser targets <span class="muted">(Browserslist query)</span></label>
          <textarea id="query" spellcheck="false" rows="3">${esc(project.query)}</textarea>
          ${error ? `<p class="help error" role="alert">${esc(error)}</p>` : ''}
          <div class="presets">
            ${PRESETS.map(p => `<button data-preset="${esc(p.query)}" class="${p.query === project.query ? 'active' : ''}" title="${esc(p.query)}">${esc(p.label)}</button>`).join('')}
          </div>
          <p class="help">
            Paste the <code>browserslist</code> field of your <code>package.json</code> or the content of a <code>.browserslistrc</code>,
            or <a href="#" id="pick-config">load one of these files</a>.
            <a href="https://browsersl.ist/#q=${encodeURIComponent(project.query)}" target="_blank" rel="noopener">Query syntax ↗</a>
          </p>
          <input type="file" id="config-file" accept=".json,.browserslistrc,text/plain,application/json">
        </div>
        <div class="row">
          <button id="share" title="Copy a link that opens this project on another computer">${icon('link')} Share</button>
          <button id="delete" class="danger" title="Delete this project">${icon('trash')} Delete</button>
          <span class="toast" aria-live="polite">${esc(this.message)}</span>
        </div>
      </section>

      <section class="card">
        <div class="coverage">
          <span><label>Targets</label><span class="small muted">${targets.length} versions of ${groups.length} browsers</span></span>
          <span title="Share of global users browsing with one of these versions"><strong>${percent(usage, 100)}</strong> <span class="small muted">of users</span></span>
        </div>
        ${
          groups.length
            ? `<ul class="targets">${groups
                .map(g => {
                  const agent = store.db.agents[g.agent]!
                  return `<li><span class="name">${esc(agent.name)}</span><span class="versions" title="${percent(g.usage, 100)} of global users">${esc(formatVersions(agent.versions, g.versions))}</span></li>`
                })
                .join('')}</ul>`
            : '<p class="small muted">No browser targeted yet.</p>'
        }
      </section>

      <section class="card">
        <label>All projects</label>
        <p class="help" style="margin:0">Projects are only stored in this browser. Export them to back them up or share them with your team.</p>
        <div class="row">
          <button id="export">${icon('download')} Export</button>
          <button id="import">${icon('upload')} Import</button>
          <input type="file" id="import-file" accept=".json,application/json">
        </div>
      </section>
    `
  }

  protected wire() {
    this.on('change', '#project', (_e, el) => store.select((el as HTMLSelectElement).value))
    this.on('click', '#add', () => {
      const p = store.add()
      this.flash(`Created "${p.name}"`)
      this.$<HTMLInputElement>('#name').select()
    })
    this.on('input', '#name', (_e, el) => store.update({ name: (el as HTMLInputElement).value }))
    this.on('input', '#query', (_e, el) => {
      clearTimeout(this.queryTimer)
      this.queryTimer = window.setTimeout(() => store.update({ query: (el as HTMLTextAreaElement).value }), 250)
    })
    this.on('paste', '#query', e => {
      const text = e.clipboardData?.getData('text') ?? ''
      if (!/^\s*[{[]|\n/.test(text)) return
      try {
        const query = extractQuery(text)
        e.preventDefault()
        store.update({ query })
        this.flash('Browserslist config imported')
      } catch {
        // Let the paste happen as plain text
      }
    })
    this.on('click', '[data-preset]', (_e, el) => store.update({ query: el.dataset.preset! }))
    this.on('click', '#pick-config', e => {
      e.preventDefault()
      this.$<HTMLInputElement>('#config-file').click()
    })
    this.on('change', '#config-file', async (_e, el) => {
      const file = (el as HTMLInputElement).files?.[0]
      if (!file) return
      try {
        store.update({ query: extractQuery(await file.text()) })
        this.flash(`Targets imported from ${file.name}`)
      } catch (err) {
        this.flash(`Could not read ${file.name}: ${(err as Error).message}`)
      }
    })
    this.on('click', '#share', async () => {
      const url = store.shareUrl()
      try {
        await navigator.clipboard.writeText(url)
        this.flash('Link copied to clipboard')
      } catch {
        prompt('Copy this link:', url)
      }
    })
    this.on('click', '#delete', () => {
      if (confirm(`Delete project "${store.project.name}"? This cannot be undone.`)) store.remove()
    })
    this.on('click', '#export', () => {
      const blob = new Blob([store.exportProjects()], { type: 'application/json' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = 'caniuseonmyproject.json'
      a.click()
      URL.revokeObjectURL(a.href)
    })
    this.on('click', '#import', () => this.$<HTMLInputElement>('#import-file').click())
    this.on('change', '#import-file', async (_e, el) => {
      const file = (el as HTMLInputElement).files?.[0]
      if (!file) return
      try {
        const n = store.importProjects(await file.text())
        this.flash(`${n} project${n > 1 ? 's' : ''} imported`)
      } catch (err) {
        this.flash(`Import failed: ${(err as Error).message}`)
      }
    })
  }

  private flash(message: string) {
    this.message = message
    this.renderKeepingFocus()
    setTimeout(() => {
      if (this.message !== message) return
      this.message = ''
      const toast = this.root.querySelector('.toast')
      if (toast) toast.textContent = ''
    }, 3000)
  }

  protected listensTo: ('projects' | 'ui')[] = ['projects']
}

customElements.define('ciu-project-editor', ProjectEditor)
