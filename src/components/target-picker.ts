import { defaultPick, isContinuous, isOsPicked, isSingleVersion, OPERATING_SYSTEMS, picksFromTargets, PLATFORMS, queryFromPicks, releasedVersions, toggleOs } from '../data/picker'
import { extractQuery, formatVersions, PRESETS } from '../data/targets'
import { store } from '../state/store'
import { esc, percent } from '../util/html'
import { Component } from './base'
import { icon } from './icons'

/** Query of each project before the picker replaced it, to undo */
const previousQueries = new Map<string, string>()

/**
 * Visual editor of the project's browser targets: browsers grouped by platform, each with a minimum version.
 * It shows the targets of any Browserslist query, and editing them writes an explicit query.
 */
export class TargetPicker extends Component {
  static styles = `
    :host { display: block; }
    .card { padding: 1rem; display: flex; flex-direction: column; gap: 0.75rem; }
    .coverage { display: flex; justify-content: space-between; align-items: baseline; }
    .coverage strong { font-size: 1.4rem; }
    fieldset { border: 0; margin: 0; padding: 0; }
    legend { display: flex; justify-content: space-between; width: 100%; padding: 0; font-size: 0.85rem; font-weight: 700; color: var(--text); }
    legend label { all: unset; display: inline-flex; gap: 0.4em; align-items: center; cursor: pointer; }
    .share { font-weight: 400; text-transform: none; letter-spacing: 0; font-variant-numeric: tabular-nums; }
    ul { list-style: none; margin: 0.3rem 0 0; padding: 0; }
    li { display: grid; grid-template-columns: 1fr auto 3.6em; gap: 0.2rem 0.5rem; align-items: center; padding: 0.25rem 0; border-top: 1px solid var(--border); font-size: 0.85rem; }
    li:first-child { border-top: 0; }
    li label { all: unset; display: inline-flex; gap: 0.4em; align-items: center; cursor: pointer; font-weight: 600; }
    li.off label { font-weight: 400; color: var(--muted); }
    li select { width: auto; font-size: 0.8rem; padding: 0.15em 1.8em 0.15em 0.4em; background-position: right 0.4em center; }
    li .fixed { font-size: 0.78rem; color: var(--muted); }
    li .pct { text-align: right; font-size: 0.78rem; color: var(--muted); font-variant-numeric: tabular-nums; }
    li .versions { grid-column: 1 / 4; font-family: var(--mono); font-size: 0.72rem; color: var(--muted); padding-left: 1.6em; overflow-wrap: anywhere; }
    li .versions.gap { color: var(--a); }
    .note { font-size: 0.78rem; color: var(--muted); margin: 0; }
    .undo { font-size: 0.78rem; display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap; background: var(--accent-soft); border-radius: 6px; padding: 0.4rem 0.6rem; }
    .undo button { font-size: 0.78rem; padding: 0.15em 0.5em; }
    h2 { font-size: 1rem; margin: 0; }
    .sub { font-size: 0.75rem; font-weight: 600; color: var(--muted); text-transform: uppercase; letter-spacing: 0.03em; margin: 0 0 0.35rem; }
    .chips { display: flex; flex-wrap: wrap; gap: 0.35rem; }
    .chips button { font-size: 0.78rem; padding: 0.2em 0.55em; }
    .chips button[aria-pressed=true] { background: var(--accent-soft); border-color: var(--accent); color: var(--accent); }
    textarea { width: 100%; font-family: var(--mono); font-size: 0.82rem; resize: vertical; min-height: 4em; padding: 0.45em 0.6em; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); }
    .help { font-size: 0.78rem; color: var(--muted); margin: 0.35rem 0 0; }
    .toast { font-size: 0.78rem; color: var(--y); }
    hr { border: 0; border-top: 1px solid var(--border); margin: 0; }
    input[type=file] { display: none; }
  `

  private message = ''
  private queryTimer?: number

  protected listensTo: ('projects' | 'ui')[] = ['projects']

  protected render() {
    const db = store.db
    const project = store.project
    const { targets, error } = store.targets
    const picks = picksFromTargets(db, targets)
    const usageOf = (agent: string) =>
      targets.filter(t => t.agent === agent).reduce((sum, t) => sum + (db.agents[agent]!.usage[db.agents[agent]!.versions.indexOf(t.version)] ?? 0), 0)
    const total = targets.reduce((sum, t) => sum + (db.agents[t.agent]?.usage[db.agents[t.agent]!.versions.indexOf(t.version)] ?? 0), 0)
    const browsers = new Set(targets.map(t => t.agent)).size
    const previous = previousQueries.get(project.id)
    const year = (agent: string, version: string) => {
      const a = db.agents[agent]!
      const released = a.released[a.versions.indexOf(version)]
      return released ? ` (${new Date(released * 1000).getFullYear()})` : ''
    }

    this.root.innerHTML = `
      <section class="card">
        <div class="coverage">
          <span><h2>Browser targets</h2><span class="small muted">${targets.length} versions of ${browsers} browsers</span></span>
          <span title="Share of global users browsing with one of these versions"><strong>${percent(total, 100)}</strong> <span class="small muted">of users</span></span>
        </div>
        <div>
          <p class="sub">Presets</p>
          <div class="chips">
            ${PRESETS.map(p => `<button data-preset="${esc(p.query)}" aria-pressed="${p.query === project.query}" title="${esc(p.query)}">${esc(p.label)}</button>`).join('')}
          </div>
        </div>
        <div>
          <p class="sub" title="caniuse does not split desktop usage by OS: picking an OS picks the browsers available on it">Operating systems</p>
          <div class="chips">
            ${OPERATING_SYSTEMS.map(os => `<button data-os="${os.id}" aria-pressed="${isOsPicked(db, picks, os.id)}" title="${esc(os.agents.filter(a => db.agents[a]).map(a => db.agents[a]!.name).join(', '))}">${esc(os.label)}</button>`).join('')}
          </div>
        </div>
        <hr>
        ${
          previous !== undefined && previous !== project.query
            ? `<div class="undo" role="status">Query replaced by explicit versions. <button id="undo">${icon('undo')} Undo</button></div>`
            : ''
        }
        ${PLATFORMS.map(platform => {
          const agents = platform.agents.filter(a => db.agents[a])
          const picked = agents.filter(a => picks.has(a))
          const share = picked.reduce((sum, a) => sum + usageOf(a), 0)
          return `
          <fieldset>
            <legend>
              <label><input type="checkbox" data-platform="${platform.id}" ${picked.length === agents.length ? 'checked' : ''} ${picked.length && picked.length < agents.length ? 'data-indeterminate' : ''}> ${esc(platform.label)}</label>
              <span class="share">${picked.length ? percent(share, 100) : ''}</span>
            </legend>
            <ul>${agents
              .map(agent => {
                const a = db.agents[agent]!
                const from = picks.get(agent)
                const on = from !== undefined
                const versions = releasedVersions(db, agent)
                const continuous = isContinuous(db, agent, targets)
                const targeted = targets.filter(t => t.agent === agent).map(t => t.version).sort((x, y) => a.versions.indexOf(x) - a.versions.indexOf(y))
                return `<li class="${on ? '' : 'off'}">
                  <label><input type="checkbox" data-agent="${agent}" ${on ? 'checked' : ''}> ${esc(a.name)}</label>
                  ${
                    isSingleVersion(db, agent)
                      ? `<span class="fixed" title="caniuse only tracks the latest version of this browser">${on ? 'latest' : ''}</span>`
                      : on
                        ? `<select data-from="${agent}" aria-label="Minimum ${esc(a.name)} version">${[...versions]
                            .reverse()
                            .map(v => `<option value="${esc(v)}" ${v === from ? 'selected' : ''}>≥ ${esc(v)}${esc(year(agent, v))}</option>`)
                            .join('')}</select>`
                        : '<span></span>'
                  }
                  <span class="pct">${on ? percent(usageOf(agent), 100) : ''}</span>
                  ${on && !continuous ? `<span class="versions gap" title="The query skips some versions in this range">${esc(formatVersions(a.versions, targeted))}</span>` : ''}
                </li>`
              })
              .join('')}</ul>
          </fieldset>`
        }).join('')}
        <p class="note">Picking an OS or a browser replaces the query with explicit minimum versions: newer releases stay included, but
        a dynamic query such as <code>defaults</code> or <code>&gt; 0.5%</code> will no longer evolve by itself.</p>
        <hr>
        <div>
          <label for="query">Browserslist query</label>
          <textarea id="query" spellcheck="false" rows="3">${esc(project.query)}</textarea>
          ${error ? `<p class="help error" role="alert">${esc(error)}</p>` : ''}
          <p class="help">
            Type a query, paste the <code>browserslist</code> field of your <code>package.json</code> or a <code>.browserslistrc</code>,
            or <a href="#" id="pick-config">load one of these files</a>.
            <a href="https://browsersl.ist/#q=${encodeURIComponent(project.query)}" target="_blank" rel="noopener">Query syntax ↗</a>
            <span class="toast" aria-live="polite">${esc(this.message)}</span>
          </p>
          <input type="file" id="config-file" accept=".json,.browserslistrc,text/plain,application/json">
        </div>
      </section>
    `
    for (const box of this.root.querySelectorAll<HTMLInputElement>('[data-indeterminate]')) box.indeterminate = true
  }

  /** Writes the query for the given picks, remembering the previous one to undo */
  private apply(picks: Map<string, string>) {
    const project = store.project
    if (!previousQueries.has(project.id)) previousQueries.set(project.id, project.query)
    store.update({ query: queryFromPicks(store.db, picks) })
  }

  /** A query written by hand (typed, preset, imported): the picker's undo no longer applies */
  private setQuery(query: string) {
    previousQueries.delete(store.project.id)
    store.update({ query })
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

  private currentPicks(): Map<string, string> {
    return picksFromTargets(store.db, store.targets.targets)
  }

  protected wire() {
    this.on('change', '[data-agent]', (_e, el) => {
      const agent = el.dataset.agent!
      const picks = this.currentPicks()
      if ((el as HTMLInputElement).checked) picks.set(agent, defaultPick(store.db, agent) ?? 'all')
      else picks.delete(agent)
      this.apply(picks)
    })
    this.on('change', '[data-from]', (_e, el) => {
      const picks = this.currentPicks()
      picks.set(el.dataset.from!, (el as HTMLSelectElement).value)
      this.apply(picks)
    })
    this.on('change', '[data-platform]', (_e, el) => {
      const platform = PLATFORMS.find(p => p.id === el.dataset.platform)!
      const picks = this.currentPicks()
      for (const agent of platform.agents.filter(a => store.db.agents[a])) {
        if ((el as HTMLInputElement).checked) {
          if (!picks.has(agent)) picks.set(agent, defaultPick(store.db, agent) ?? 'all')
        } else picks.delete(agent)
      }
      this.apply(picks)
    })
    this.on('click', '[data-os]', (_e, el) => {
      const on = el.getAttribute('aria-pressed') !== 'true'
      this.apply(toggleOs(store.db, this.currentPicks(), el.dataset.os!, on))
    })
    this.on('click', '[data-preset]', (_e, el) => this.setQuery(el.dataset.preset!))
    this.on('input', '#query', (_e, el) => {
      clearTimeout(this.queryTimer)
      this.queryTimer = window.setTimeout(() => this.setQuery((el as HTMLTextAreaElement).value), 250)
    })
    this.on('paste', '#query', e => {
      const text = e.clipboardData?.getData('text') ?? ''
      if (!/^\s*[{[]|\n/.test(text)) return
      try {
        const query = extractQuery(text)
        e.preventDefault()
        this.setQuery(query)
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
        this.setQuery(extractQuery(await file.text()))
        this.flash(`Targets imported from ${file.name}`)
      } catch (err) {
        this.flash(`Could not read ${file.name}: ${(err as Error).message}`)
      }
    })
    this.on('click', '#undo', () => {
      const project = store.project
      const previous = previousQueries.get(project.id)
      if (previous === undefined) return
      previousQueries.delete(project.id)
      store.update({ query: previous })
    })
  }
}

customElements.define('ciu-target-picker', TargetPicker)
