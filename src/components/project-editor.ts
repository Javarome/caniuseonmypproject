import { editQuery, isContinuous, isOsPicked, isSingleVersion, OPERATING_SYSTEMS, picksFromTargets, PLATFORMS, releasedVersions, toggleOs } from '../data/picker'
import { extractQuery, formatVersions, PRESETS } from '../data/targets'
import { workingQuery } from '../audit/reality'
import { browserUrl } from './browser-view'
import { store } from '../state/store'
import { esc, percent } from '../util/html'
import { Component } from './base'
import { icon } from './icons'

const STYLES = `
  :host { display: block; }
  section { padding: 1rem; display: flex; flex-direction: column; gap: 0.85rem; }
  .picker { display: flex; gap: 0.5rem; }
  .picker select { flex: 1; font-weight: 600; }
  .row { display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: center; }
  .help { font-size: 0.78rem; color: var(--muted); margin: 0.35rem 0 0; }
  .toast { font-size: 0.78rem; color: var(--y); }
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

/**
 * The current project: selection, name, sharing, and its browser targets, edited either visually
 * (presets, operating systems, browsers with a minimum version) or as a Browserslist query.
 * Visual edits update the query as little as possible, so that e.g. "defaults" keeps evolving by itself.
 */
export class ProjectEditor extends FlashingComponent {
  static styles =
    STYLES +
    `
    h3 { font-size: 0.95rem; margin: 0; }
    .targets-head { display: flex; justify-content: space-between; align-items: baseline; gap: 0.5rem; padding-top: 0.85rem; border-top: 1px solid var(--border); }
    .targets-head strong { font-size: 1.4rem; }
    .sub { font-size: 0.72rem; font-weight: 600; color: var(--muted); text-transform: uppercase; letter-spacing: 0.03em; margin: 0 0 0.35rem; }
    .chips { display: flex; flex-wrap: wrap; gap: 0.35rem; }
    .chips button { font-size: 0.78rem; padding: 0.2em 0.55em; }
    .chips button[aria-pressed=true] { background: var(--accent-soft); border-color: var(--accent); color: var(--accent); }
    .search { font-size: 0.85rem; }
    fieldset { border: 0; margin: 0; padding: 0; }
    legend { display: flex; justify-content: space-between; width: 100%; padding: 0; font-size: 0.85rem; font-weight: 700; }
    legend label, li label { all: unset; display: inline-flex; gap: 0.4em; align-items: center; cursor: pointer; }
    .share { font-weight: 400; font-variant-numeric: tabular-nums; color: var(--muted); }
    ul { list-style: none; margin: 0.3rem 0 0; padding: 0; }
    li { display: grid; grid-template-columns: 1fr auto 3.6em; gap: 0.2rem 0.5rem; align-items: center; padding: 0.25rem 0; border-top: 1px solid var(--border); font-size: 0.85rem; }
    li:first-child { border-top: 0; }
    li label { font-weight: 600; }
    li.off label { font-weight: 400; color: var(--muted); }
    li select { width: auto; font-size: 0.8rem; padding: 0.15em 1.8em 0.15em 0.4em; background-position: right 0.4em center; }
    li .fixed { font-size: 0.78rem; color: var(--muted); }
    li .pct { text-align: right; font-size: 0.78rem; color: var(--muted); font-variant-numeric: tabular-nums; }
    li .versions { grid-column: 1 / 4; font-family: var(--mono); font-size: 0.72rem; color: var(--a); padding-left: 1.6em; overflow-wrap: anywhere; }
    li.broken label, li.broken select { color: var(--n); }
    li.broken select { border-color: var(--n); }
    li .gap { grid-column: 1 / 4; font-size: 0.75rem; color: var(--n); padding-left: 1.6em; overflow-wrap: anywhere; }
    a.verdict { font-size: 0.82rem; margin-top: -0.4rem; }
    a.verdict.bad { color: var(--n); }
    .none { font-size: 0.82rem; color: var(--muted); margin: 0; }
    textarea { font-family: var(--mono); font-size: 0.82rem; resize: vertical; min-height: 4em; }
  `
  protected listensTo: ('projects' | 'ui')[] = ['projects']

  /** Text filtering the selectable operating systems and browsers */
  private search = ''
  private queryTimer?: number

  protected render() {
    const db = store.db
    const project = store.project
    const { targets, error } = store.targets
    const picks = picksFromTargets(db, targets)
    const usage = (agent: string, version: string) => db.agents[agent]?.usage[db.agents[agent]!.versions.indexOf(version)] ?? 0
    const usageOf = (agent: string) => targets.filter(t => t.agent === agent).reduce((sum, t) => sum + usage(agent, t.version), 0)
    const total = targets.reduce((sum, t) => sum + usage(t.agent, t.version), 0)
    const browsers = new Set(targets.map(t => t.agent)).size
    const year = (agent: string, version: string) => {
      const a = db.agents[agent]!
      const released = a.released[a.versions.indexOf(version)]
      return released ? ` (${new Date(released * 1000).getFullYear()})` : ''
    }
    const checked = store.checkedFeatures().ids.length
    const reality = checked ? store.reality : undefined
    const realityOf = new Map(reality?.agents.map(a => [a.agent, a]))
    const brokenUsage = reality ? reality.declaredUsage - reality.declaredWorkingUsage : 0
    const brokenCount = reality?.agents.reduce((sum, a) => sum + a.broken.length, 0) ?? 0
    const runsOn = reality ? workingQuery(db, reality) : ''
    const terms = this.search.toLowerCase().trim().split(/\s+/).filter(Boolean)
    const matches = (...texts: string[]) => !terms.length || terms.every(t => texts.some(x => x.toLowerCase().includes(t)))
    const oses = OPERATING_SYSTEMS.filter(os => matches(os.label, os.id))
    const platforms = PLATFORMS.map(platform => ({
      platform,
      agents: platform.agents.filter(a => db.agents[a] && matches(db.agents[a]!.name, db.agents[a]!.abbr, a, platform.label)),
    })).filter(p => p.agents.length)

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

        <div class="targets-head">
          <span><h3>Browser targets</h3><span class="small muted">${targets.length} versions of ${browsers} browsers</span></span>
          <span title="Share of global users browsing with one of these versions"><strong>${percent(total, 100)}</strong> <span class="small muted">of users</span></span>
        </div>
        ${
          reality && targets.length
            ? brokenCount
              ? `<a class="verdict bad" href="#/audit">✗ The code breaks in ${brokenCount} of them (${percent(brokenUsage, total)} of targeted users), in red below</a>`
              : '<a class="verdict" href="#/audit">✓ The code works in all of them</a>'
            : ''
        }
        <div>
          <p class="sub">Presets</p>
          <div class="chips">
            ${PRESETS.map(p => `<button data-preset="${esc(p.query)}" aria-pressed="${p.query === project.query}" title="${esc(p.query)}">${esc(p.label)}</button>`).join('')}
            ${runsOn ? `<button data-preset="${esc(runsOn)}" aria-pressed="${runsOn === project.query}" title="All the browser versions supporting the features of the inventory: ${esc(runsOn)}">Where the code works (${percent(reality!.worksUsage - reality!.unverifiedUsage, 100)})</button>` : ''}
          </div>
        </div>
        <input type="search" id="target-search" class="search" placeholder="Find an OS or a browser (e.g. android, safari)" value="${esc(this.search)}" autocomplete="off" aria-label="Find an operating system or a browser">
        ${
          oses.length
            ? `<div>
          <p class="sub" title="caniuse does not split desktop usage by OS: picking an OS picks the browsers available on it">Operating systems</p>
          <div class="chips">
            ${oses.map(os => `<button data-os="${os.id}" aria-pressed="${isOsPicked(db, picks, os.id)}" title="${esc(os.agents.filter(a => db.agents[a]).map(a => db.agents[a]!.name).join(', '))}">${esc(os.label)}</button>`).join('')}
          </div>
        </div>`
            : ''
        }
        ${platforms
          .map(({ platform, agents }) => {
            const all = platform.agents.filter(a => db.agents[a])
            const picked = all.filter(a => picks.has(a))
            return `
          <fieldset>
            <legend>
              <label><input type="checkbox" data-platform="${platform.id}" ${picked.length === all.length ? 'checked' : ''} ${picked.length && picked.length < all.length ? 'data-indeterminate' : ''}> ${esc(platform.label)}</label>
              <span class="share">${picked.length ? percent(picked.reduce((sum, a) => sum + usageOf(a), 0), 100) : ''}</span>
            </legend>
            <ul>${agents
              .map(agent => {
                const a = db.agents[agent]!
                const from = picks.get(agent)
                const on = from !== undefined
                const targeted = targets
                  .filter(t => t.agent === agent)
                  .map(t => t.version)
                  .sort((x, y) => a.versions.indexOf(x) - a.versions.indexOf(y))
                const broken = realityOf.get(agent)?.broken ?? []
                const breaks = new Set(realityOf.get(agent)?.versions.filter(v => v.level === 'n').map(v => v.version))
                const missing = new Set(broken.flatMap(v => v.missing)).size
                return `<li class="${on ? (broken.length ? 'broken' : '') : 'off'}">
                  <label><input type="checkbox" data-agent="${agent}" ${on ? 'checked' : ''}> ${esc(a.name)}</label>
                  ${
                    isSingleVersion(db, agent)
                      ? `<span class="fixed" title="caniuse only tracks the latest version of this browser">${on ? 'latest' : ''}</span>`
                      : on
                        ? `<select data-from="${agent}" aria-label="Minimum ${esc(a.name)} version">${[...releasedVersions(db, agent)]
                            .reverse()
                            .map(v => `<option value="${esc(v)}" ${v === from ? 'selected' : ''}>≥ ${esc(v)}${esc(year(agent, v))}${breaks.has(v) ? ' ✗' : ''}</option>`)
                            .join('')}</select>`
                        : '<span></span>'
                  }
                  <span class="pct">${on ? percent(usageOf(agent), 100) : ''}</span>
                  ${on && !isContinuous(db, agent, targets) ? `<span class="versions" title="The query skips some versions in this range">${esc(formatVersions(a.versions, targeted))}</span>` : ''}
                  ${broken.length ? `<a class="gap" href="${browserUrl(agent, broken[0]!.version)}" title="See what is missing, and how to support them">✗ ${isSingleVersion(db, agent) ? '' : `${esc(formatVersions(a.versions, broken.map(v => v.version)))}: `}${missing} feature${missing > 1 ? 's' : ''} missing →</a>` : ''}
                </li>`
              })
              .join('')}</ul>
          </fieldset>`
          })
          .join('')}
        ${!oses.length && !platforms.length ? `<p class="none">No OS or browser matches "${esc(this.search)}".</p>` : ''}
        <div>
          <label for="query">Browserslist query</label>
          <textarea id="query" spellcheck="false" rows="3">${esc(project.query)}</textarea>
          ${error ? `<p class="help error" role="alert">${esc(error)}</p>` : ''}
          <p class="help">
            Kept in sync with the selection above. You can also type a query, paste the <code>browserslist</code> field of
            your <code>package.json</code> or a <code>.browserslistrc</code>, or <a href="#" id="pick-config">load one of these files</a>.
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
    `
    for (const box of this.root.querySelectorAll<HTMLInputElement>('[data-indeterminate]')) box.indeterminate = true
  }

  /** Applies picker changes to the query: each browser on (optionally from a version) or off */
  private edit(changes: { agent: string; on: boolean; from?: string }[]) {
    let query = store.project.query
    for (const { agent, on, from } of changes) query = editQuery(store.db, query, agent, on, from)
    store.update({ query })
  }

  private picks(): Map<string, string> {
    return picksFromTargets(store.db, store.targets.targets)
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

    // Visual target selection
    this.on('input', '#target-search', (_e, el) => {
      this.search = (el as HTMLInputElement).value
      this.renderKeepingFocus()
    })
    this.on('click', '[data-preset]', (_e, el) => store.update({ query: el.dataset.preset! }))
    this.on('change', '[data-agent]', (_e, el) => this.edit([{ agent: el.dataset.agent!, on: (el as HTMLInputElement).checked }]))
    this.on('change', '[data-from]', (_e, el) => this.edit([{ agent: el.dataset.from!, on: true, from: (el as HTMLSelectElement).value }]))
    this.on('change', '[data-platform]', (_e, el) => {
      const platform = PLATFORMS.find(p => p.id === el.dataset.platform)!
      const on = (el as HTMLInputElement).checked
      const picks = this.picks()
      this.edit(platform.agents.filter(a => store.db.agents[a] && picks.has(a) !== on).map(agent => ({ agent, on })))
    })
    this.on('click', '[data-os]', (_e, el) => {
      const before = this.picks()
      const after = toggleOs(store.db, before, el.dataset.os!, el.getAttribute('aria-pressed') !== 'true')
      const agents = new Set([...before.keys(), ...after.keys()])
      this.edit([...agents].filter(a => before.has(a) !== after.has(a)).map(agent => ({ agent, on: after.has(agent) })))
    })

    this.on('click', '.verdict', () => store.setUi({ auditTab: 'reality' }))

    // Query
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
        <p class="help" style="margin:0">Projects are only stored in this browser. Export them to back them up or share them with your team.</p>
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
