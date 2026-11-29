import { defaultPick, isContinuous, isSingleVersion, picksFromTargets, PLATFORMS, queryFromPicks, releasedVersions } from '../data/picker'
import { formatVersions } from '../data/targets'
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
  `

  protected listensTo: ('projects' | 'ui')[] = ['projects']

  protected render() {
    const db = store.db
    const project = store.project
    const { targets } = store.targets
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
          <span><label>Targets</label><span class="small muted">${targets.length} versions of ${browsers} browsers</span></span>
          <span title="Share of global users browsing with one of these versions"><strong>${percent(total, 100)}</strong> <span class="small muted">of users</span></span>
        </div>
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
        <p class="note">Changing a browser here replaces the query with explicit minimum versions: newer releases stay included, but
        a dynamic query such as <code>defaults</code> or <code>&gt; 0.5%</code> will no longer evolve by itself.</p>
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
