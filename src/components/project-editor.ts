import { store } from '../state/store'
import { esc } from '../util/html'
import { Component } from './base'
import { icon } from './icons'

const STYLES = `
  :host { display: block; }
  section { padding: 1rem; display: flex; flex-direction: column; gap: 0.85rem; }
  .picker { display: flex; gap: 0.5rem; }
  .picker select { flex: 1; font-weight: 600; }
  .row { display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: center; }
  .help { font-size: 0.8rem; color: var(--muted); margin: 0; }
  .toast { font-size: 0.8rem; color: var(--y); }
  input[type=file] { display: none; }
`

/** Base for cards showing a short-lived status message */
abstract class FlashingComponent extends Component {
  protected message = ''

  protected flash(message: string) {
    this.message = message
    this.renderKeepingFocus()
    setTimeout(() => {
      if (this.message !== message) return
      this.message = ''
      const toast = this.root.querySelector('.toast')
      if (toast) toast.textContent = ''
    }, 3000)
  }
}

/** Project selection, name, sharing and deletion (browser targets are edited by ciu-target-picker) */
export class ProjectEditor extends FlashingComponent {
  static styles = STYLES
  protected listensTo: ('projects' | 'ui')[] = ['projects']

  protected render() {
    const project = store.project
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
        <div class="row">
          <button id="share" title="Copy a link that opens this project on another computer">${icon('link')} Share</button>
          <button id="delete" class="danger" title="Delete this project">${icon('trash')} Delete</button>
          <span class="toast" aria-live="polite">${esc(this.message)}</span>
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
  }
}

/** Export and import of all projects */
export class ProjectsIo extends FlashingComponent {
  static styles = STYLES
  protected listensTo: ('projects' | 'ui')[] = []

  protected render() {
    this.root.innerHTML = `
      <section class="card">
        <label>All projects</label>
        <p class="help">Projects are only stored in this browser. Export them to back them up or share them with your team.</p>
        <div class="row">
          <button id="export">${icon('download')} Export</button>
          <button id="import">${icon('upload')} Import</button>
          <input type="file" id="import-file" accept=".json,application/json">
          <span class="toast" aria-live="polite">${esc(this.message)}</span>
        </div>
      </section>
    `
  }

  protected wire() {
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
}

customElements.define('ciu-project-editor', ProjectEditor)
customElements.define('ciu-projects-io', ProjectsIo)
