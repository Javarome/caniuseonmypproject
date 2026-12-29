import { searchFeatures } from '../data/search'
import { byMissingShare, type FeatureSupport } from '../data/support'
import { formatVersions } from '../data/targets'
import { store, type Status, type VerdictFilter } from '../state/store'
import { esc, percent } from '../util/html'
import { Component } from './base'
import { icon } from './icons'
import { whereFoundText } from './occurrence'
import { sourceTags } from './source'
import { levelDisplay, supportBadge, supportFill, supportShares, VERDICT_ICON, VERDICT_LABEL } from './verdict'

const PAGE = 100
const VERDICTS: Status[] = ['supported', 'acknowledged', 'partial', 'unsupported', 'unknown']

/** Searchable list of caniuse features with their support verdict for the current project */
export class FeatureList extends Component {
  static styles = `
    p.note { margin: 0; padding: 0.75rem 1rem; }
    li.note { display: block; padding: 0.75rem 1rem; background: var(--surface-2); }
    li.unused .badge, li.unused .meta .chip { background: none; box-shadow: inset 0 0 0 1px var(--border); color: var(--muted); }

    :host { display: flex; flex-direction: column; gap: 1rem; }
    .sticky { position: sticky; top: 0; z-index: 1; padding-top: 0.5rem; margin-top: -0.5rem; background: var(--bg); }
    .toolbar { padding: 0.85rem; display: flex; flex-direction: column; gap: 0.7rem; }
    .search { font-size: 1.05rem; padding: 0.6em 0.8em; }
    .filters { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
    .seg { display: inline-flex; border: 1px solid var(--border); border-radius: 6px; overflow: hidden; }
    .seg button { border: 0; border-radius: 0; border-left: 1px solid var(--border); font-size: 0.83rem; }
    .seg button:first-child { border-left: 0; }
    .seg button[aria-pressed=true] { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
    .filters select { width: auto; font-size: 0.83rem; padding: 0.3em 2em 0.3em 0.5em; background-position: right 0.5em center; }
    .toggle { display: inline-flex; gap: 0.35em; align-items: center; }
    .toggle-label { all: unset; font-size: 0.83rem; cursor: pointer; }
    .t-n { color: var(--n); font-weight: 600; }
    .t-a { color: var(--a); font-weight: 600; }
    .t-y { color: var(--y); font-weight: 600; }
    .summary { font-size: 0.9rem; padding: 0.75rem 1rem; display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
    .summary .badge { white-space: normal; }
    ul { list-style: none; margin: 0; padding: 0; }
    li { display: grid; grid-template-columns: auto 1fr auto; gap: 0.25rem 0.75rem; align-items: center; padding: 0.7rem 1rem; border-top: 1px solid var(--border); }
    li:first-child { border-top: 0; }
    .star { font-size: 1.15rem; padding: 0.1em 0.3em; color: var(--muted); }
    .star[aria-pressed=true] { color: #e0a800; }
    .title { font-weight: 600; color: var(--text); }
    .title:hover { color: var(--accent); }
    .audit-tag { font-size: 0.68rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--accent); background: var(--accent-soft); border-radius: 4px; padding: 0.05em 0.4em; vertical-align: middle; }
    .meta { grid-column: 2 / 4; display: flex; flex-wrap: wrap; gap: 0.3rem; align-items: center; }
    .chip { font-size: 0.75rem; padding: 0.05em 0.5em; border-radius: 4px; white-space: nowrap; }
    .chip.prefix { background: var(--surface-2); color: var(--muted); }
    .right { display: flex; gap: 0.6rem; align-items: center; }
    @media (max-width: 560px) {
      li { grid-template-columns: auto 1fr; }
      .right, .meta { grid-column: 2; }
    }
    .project-link { display: none; }
    @media (max-width: 860px) { .project-link { display: block; } .sticky { position: static; } }
    .more { padding: 0.8rem; text-align: center; }
    .empty { padding: 2rem; text-align: center; }
  `

  private limit = PAGE
  private lastSearch = ''

  protected render() {
    const { ui, db } = store
    const project = store.project
    const used = new Set(store.inventory())
    let ids = searchFeatures(db, ui.search)
    if (ui.category) ids = ids.filter(id => db.features[id]!.categories.includes(ui.category))
    const onlyUsed = ui.onlyUsed ?? used.size > 0
    const searching = !!ui.search.trim()
    // A search also finds the features that the project does not use yet, after those it uses
    if (onlyUsed) ids = [...ids.filter(id => used.has(id)), ...(searching ? ids.filter(id => !used.has(id)) : [])]
    const supports = ids.map(id => store.support(id))
    const counts = Object.fromEntries(VERDICTS.map(v => [v, 0])) as Record<Status, number>
    for (const s of supports) counts[store.status(s.id)]++
    const filtered = ui.verdict === 'all' ? supports : supports.filter(s => store.status(s.id) === ui.verdict)
    // Array.sort is stable: equal shares keep the relevance/name order
    const sorted = ui.sort === 'missing' ? [...filtered].sort(byMissingShare) : filtered
    const split = onlyUsed && searching
    const shown = split ? [...sorted.filter(s => used.has(s.id)), ...sorted.filter(s => !used.has(s.id))] : sorted
    const firstUnused = split ? shown.findIndex(s => !used.has(s.id)) : -1
    const categories = [...new Set(Object.values(db.features).flatMap(f => f.categories))].sort()
    const usedSupports = [...used].map(id => store.support(id))
    const noTargets = !store.targets.targets.length

    this.root.innerHTML = `
      <div class="sticky"><div class="toolbar card">
        <a href="#/project" class="project-link small">Checking against <strong>${esc(project.name)}</strong> (${store.targets.targets.length} browser versions) · edit</a>
        <input type="search" id="search" class="search" placeholder="Can I use… (e.g. container queries, :has, fetch)" value="${esc(ui.search)}" autocomplete="off" aria-label="Search features">
        <div class="filters">
          <div class="seg" role="group" aria-label="Filter by verdict">
            <button data-verdict="all" aria-pressed="${ui.verdict === 'all'}">All ${supports.length}</button>
            ${VERDICTS.filter(v => counts[v] || ui.verdict === v)
              .map(v => `<button data-verdict="${v}" aria-pressed="${ui.verdict === v}" title="${VERDICT_LABEL[v]}">${VERDICT_ICON[v]} ${counts[v]}</button>`)
              .join('')}
          </div>
          <select id="sort" aria-label="Sort">
            <option value="relevance" ${ui.sort === 'relevance' ? 'selected' : ''}>${ui.search.trim() ? 'Best match' : 'By name'}</option>
            <option value="missing" ${ui.sort === 'missing' ? 'selected' : ''} title="Gaps that concern the fewest targeted users first">Smallest gap first</option>
          </select>
          <select id="category" aria-label="Category">
            <option value="">All categories</option>
            ${categories.map(c => `<option ${c === ui.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}
          </select>
          <span class="toggle"><input type="checkbox" id="only-used" ${onlyUsed ? 'checked' : ''}><label for="only-used" class="toggle-label">★ Used by ${esc(project.name)} (${used.size})</label></span>
        </div>
      </div></div>

      ${noTargets ? `<div class="card summary error">This project has no browser targets: define a Browserslist query to check support.</div>` : ''}
      ${usedSupports.length ? this.renderUsedSummary(usedSupports) : ''}

      <div class="card">
        ${used.size && !onlyUsed ? '<p class="small muted note">All web features, to check one before using it.</p>' : ''}
        ${
          shown.length
            ? `<ul>${shown.slice(0, this.limit).map((s, i) => `${i === firstUnused ? `<li class="note small muted">Not used by ${esc(project.name)}: the support shown is what it would get by using ${shown.length - i > 1 ? 'them' : 'it'}.</li>` : ''}${this.renderRow(s, used.has(s.id))}`).join('')}</ul>
               ${shown.length > this.limit ? `<div class="more"><button id="more">${icon('chevronDown')} Show ${Math.min(PAGE, shown.length - this.limit)} more of ${shown.length - this.limit}</button></div>` : ''}`
            : `<p class="empty muted">${onlyUsed && !used.size ? 'Star features (☆) or run an audit of the code to build this project\'s inventory.' : 'No feature matches.'}</p>`
        }
        ${onlyUsed && !searching && used.size ? `<p class="small muted note">Search above to check any of the ${Object.keys(db.features).length.toLocaleString()} web features before using it, or untick "Used by ${esc(project.name)}" to browse them.</p>` : ''}
      </div>
    `
  }

  private renderUsedSummary(supports: FeatureSupport[]): string {
    // What the code or the user settled is not a problem any more
    const settled = supports.filter(s => ['unsupported', 'partial'].includes(s.verdict) && store.mitigations(s.id).length)
    const failing = supports.filter(s => s.verdict === 'unsupported' && !settled.includes(s))
    const partial = supports.filter(s => s.verdict === 'partial' && !settled.includes(s))
    const acknowledged = settled.filter(s => store.isAcknowledged(s.id)).length
    const handled = settled.length - acknowledged
    const settledText = settled.length ? ` <span class="muted">(${[acknowledged ? `${acknowledged} acknowledged` : '', handled ? `${handled} not fully supported, but handled by the code` : ''].filter(Boolean).join(', ')})</span>` : ''
    const text =
      !failing.length && !partial.length
        ? `${supports.length > 1 ? `All ${supports.length} features` : 'The feature'} used by <strong>${esc(store.project.name)}</strong> ${supports.length > 1 ? 'are' : 'is'} <span class="t-y">${settled.length ? 'supported or settled' : 'supported'}</span> on its targets${settledText}.`
        : `<strong>${esc(store.project.name)}</strong> uses ${supports.length} feature${supports.length > 1 ? 's' : ''}: ${failing.length ? `<span class="t-n">${failing.length} not supported</span>` : ''}${failing.length && partial.length ? ', ' : ''}${partial.length ? `<span class="t-a">${partial.length} partially supported</span>` : ''}${settledText}.`
    const problems = [...failing, ...partial]
      .map(s => {
        const usage = s.verdict === 'unsupported' ? s.unsupportedUsage : s.partialUsage
        const share = usage > 0 ? percent(usage, s.targetedUsage) : '<0.1%'
        return `<a href="#/feature/${esc(s.id)}" class="badge fill" style="${supportFill(s)}" title="${esc(supportShares(s))}${whereFoundText(s.id) ? `\n${esc(whereFoundText(s.id))}` : ''}">${esc(store.db.features[s.id]!.title)} <small>${esc(share)}</small></a>`
      })
      .join(' ')
    return `<div class="card summary"><span>${text}</span> ${problems}</div>`
  }

  private renderRow(s: FeatureSupport, used: boolean): string {
    const f = store.db.features[s.id]!
    const acknowledged = store.isAcknowledged(s.id)
    const chips = s.agents
      .filter(a => a.level !== 'y')
      .map(a => {
        const agent = store.db.agents[a.agent]!
        const bad = a.targets.filter(t => t.level === a.level).map(t => t.version)
        const { css, label } = levelDisplay(a.level, acknowledged)
        return `<span class="chip ${css}" title="${esc(label)}">${esc(agent.abbr)} ${esc(formatVersions(agent.versions, bad))}</span>`
      })
    const prefixed = s.agents.filter(a => a.prefix).map(a => store.db.agents[a.agent]!.abbr)
    if (prefixed.length) chips.push(`<span class="chip prefix" title="Needs a vendor prefix">prefix: ${esc(prefixed.join(', '))}</span>`)
    return `
      <li class="${used || !store.inventory().length ? '' : 'unused'}">
        <button class="star ghost" data-star="${esc(s.id)}" aria-pressed="${used}" title="${used ? (store.origin(s.id) === 'audit' ? 'Detected by the code audit — click to dismiss' : 'In the inventory of this project — click to remove') : 'Add to the inventory of this project'}">${used ? '★' : '☆'}</button>
        <a class="title" href="#/feature/${esc(s.id)}">${esc(f.title)}${sourceTags(f)}${used && store.origin(s.id) !== 'manual' ? ' <span class="audit-tag" title="Detected by the code audit">audit</span>' : ''}</a>
        <span class="right">
          ${used || !store.inventory().length ? '' : '<span class="small muted">not used</span>'}
          ${supportBadge(s, acknowledged)}
        </span>
        ${chips.length ? `<span class="meta">${chips.join('')}</span>` : ''}
      </li>`
  }

  protected wire() {
    this.on('input', '#search', (_e, el) => {
      const search = (el as HTMLInputElement).value
      if (search !== this.lastSearch) this.limit = PAGE
      this.lastSearch = search
      store.setUi({ search })
    })
    this.on('click', '[data-verdict]', (_e, el) => {
      this.limit = PAGE
      store.setUi({ verdict: el.dataset.verdict as VerdictFilter })
    })
    this.on('change', '#category', (_e, el) => store.setUi({ category: (el as HTMLSelectElement).value }))
    this.on('change', '#sort', (_e, el) => {
      this.limit = PAGE
      store.setUi({ sort: (el as HTMLSelectElement).value as 'relevance' | 'missing' })
    })
    this.on('change', '#only-used', (_e, el) => store.setUi({ onlyUsed: (el as HTMLInputElement).checked }))
    this.on('click', '[data-star]', (_e, el) => store.toggleFeature(el.dataset.star!))
    this.on('click', '#more', () => {
      this.limit += PAGE
      this.renderKeepingFocus()
    })
  }
}

customElements.define('ciu-feature-list', FeatureList)
