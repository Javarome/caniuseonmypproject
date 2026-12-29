import { editQuery, isSingleVersion } from '../data/picker'
import { loadPolyfillDirectory, searchUrl, solutionsFor, type PolyfillDirectory, type Solution } from '../data/solutions'
import { store } from '../state/store'
import { esc, percent } from '../util/html'
import { Component } from './base'
import { renderDecision } from './decision'
import { verdictBadge } from './verdict'
import { icon } from './icons'
import { describeMitigations } from './mitigation'
import { whereFound } from './occurrence'

export const browserUrl = (agent: string, version: string) => `#/browser/${encodeURIComponent(agent)}/${encodeURIComponent(version)}`

const TYPE_LABEL: Record<Solution['type'], string> = { build: 'Build', polyfill: 'Polyfill', alternative: 'Alternative' }

/** HTML list of the ways to use a feature where it is not supported */
export function renderSolutions(id: string, directory?: PolyfillDirectory): string {
  const feature = store.db.features[id]!
  const kind = store.project.audit?.findings.find(f => f.feature === id)?.kind
  const solutions = solutionsFor(id, feature, directory, kind)
  const listed = solutions.some(s => s.type !== 'alternative') || kind === 'syntax'
  return `<ul class="solutions" style="list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:.3rem;overflow-wrap:anywhere">${solutions
    .map(
      s =>
        `<li style="margin:0"><span class="src-tag">${TYPE_LABEL[s.type]}</span> ${s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.label)} ↗</a>` : esc(s.label)}${s.source && s.source !== 'core-js' ? ` <span class="small muted">via ${s.source}</span>` : ''}</li>`,
    )
    .join('')}${listed ? '' : `<li style="margin:0" class="muted">No polyfill in the directories: <a href="${esc(searchUrl(feature))}" target="_blank" rel="noopener">search npm ↗</a></li>`}</ul>`
}

/** What the project's code lacks to work in a browser version, and the ways to get there */
export class BrowserView extends Component {
  static styles = `
    :host { display: flex; flex-direction: column; gap: 1rem; }
    .card { padding: 1.1rem 1.25rem; display: flex; flex-direction: column; gap: 0.75rem; }
    .top { display: flex; justify-content: space-between; gap: 0.75rem; align-items: center; flex-wrap: wrap; }
    h2 { font-size: 1.4rem; }
    p { margin: 0; }
    .where { overflow-wrap: anywhere; }
    select { width: auto; }
    .top label { display: inline-flex; gap: 0.5em; align-items: center; margin: 0; }
    table { width: 100%; border-collapse: collapse; font-size: 0.88rem; }
    th, td { text-align: left; padding: 0.6rem 0.4rem; border-top: 1px solid var(--border); vertical-align: top; }
    th { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.03em; color: var(--muted); border-top: 0; }
    td:first-child { width: 32%; }
    td.action { text-align: right; }
    td button { font-size: 0.8rem; padding: 0.2em 0.55em; }
    @media (max-width: 640px) { table, tbody, tr, td { display: block; } thead { display: none; } td:first-child { width: auto; } td { border-top: 0; } tr { border-top: 1px solid var(--border); } td.action { text-align: left; } }
  `
  protected listensTo: ('projects' | 'ui')[] = ['projects']
  private directory?: PolyfillDirectory

  connectedCallback() {
    super.connectedCallback()
    if (this.directory) return
    loadPolyfillDirectory().then(d => {
      this.directory = d
      if (this.isConnected) this.renderKeepingFocus()
    })
  }

  protected render() {
    const { db, project } = store
    const agentId = this.getAttribute('agent') ?? ''
    const versionId = this.getAttribute('version') ?? ''
    const agent = db.agents[agentId]
    const reality = store.reality.agents.find(a => a.agent === agentId)
    const v = reality?.versions.find(x => x.version === versionId)
    const back = `<a class="button" style="align-self:flex-start" href="#/audit">${icon('arrowLeft')} Inventory &amp; audit</a>`
    if (!agent || !reality || !v) {
      this.root.innerHTML = `${back}<div class="card">Unknown browser version.</div>`
      return
    }
    const name = `${agent.name} ${v.version}`
    const single = isSingleVersion(db, agentId)
    const n = (count: number, what = 'feature') => `${count} ${what}${count === 1 ? '' : 's'}`
    const directory = this.directory
    const kindOf = (id: string) => project.audit?.findings.find(f => f.feature === id)?.kind
    const types = v.missing.map(id => solutionsFor(id, db.features[id]!, directory, kindOf(id)).map(s => s.type))
    const build = types.filter(t => t.includes('build')).length
    const polyfill = types.filter(t => !t.includes('build') && t.includes('polyfill')).length
    const rest = v.missing.length - build - polyfill
    const total = store.checkedFeatures().ids.length
    const title = (id: string) => `<a href="#/feature/${esc(id)}">${esc(db.features[id]?.title ?? id)}</a>`
    const where = (id: string) => {
      const found = whereFound(id)
      return found && `<br><span class="small muted where">${found}</span>`
    }
    const row = (id: string) => `<tr><td>${title(id)}${where(id)}</td><td>${renderSolutions(id, directory)}</td>
      <td class="action">${renderDecision(id)}</td></tr>`

    this.root.innerHTML = `
      ${back}
      <section class="card">
        <div class="top">
          <h2>Supporting ${esc(name)}</h2>
          ${
            single
              ? ''
              : `<label>Version <select id="version">${[...reality.versions]
                  .reverse()
                  .map(x => `<option value="${esc(x.version)}" ${x === v ? 'selected' : ''}>${esc(x.version)}${x.missing.length ? ` ✗ ${x.missing.length} missing` : ' ✓'}</option>`)
                  .join('')}</select></label>`
          }
        </div>
        ${
          !total
            ? '<p>The inventory is empty: audit the code or add features first.</p>'
            : v.missing.length
              ? `<p><strong class="error">✗ ${n(v.missing.length)} missing</strong> out of the ${total} checked for ${esc(project.name)}: ${[build ? `${build} can be converted at build time` : '', polyfill ? `${polyfill} can be polyfilled` : '', rest ? `${rest} need${rest === 1 ? 's' : ''} a change in the code` : ''].filter(Boolean).join(', ')}.</p>`
              : v.unknown.length
                ? `<p>No known gap, but there is no support data for ${n(v.unknown.length)}.</p>`
                : `<p>✓ The code of ${esc(project.name)} works in this version.</p>`
        }
        <div class="top">
          <span class="small muted">${percent(v.usage, 100)} of users${reality.worksFrom && v.missing.length ? ` · the code works from version ${esc(reality.worksFrom)}` : ''}${directory ? '' : ' · loading polyfill directories…'}</span>
          ${v.targeted ? '<span class="badge v-supported">Targeted</span>' : `<button id="target">${icon('plus')} Target ${single ? esc(agent.name) : `${esc(agent.name)} ≥ ${esc(v.version)}`}</button>`}
        </div>
      </section>
      ${
        v.missing.length
          ? `<section class="card"><h3>Missing features</h3>
        <p class="small muted">Suggestions come from core-js, cssdb, caniuse and a list kept by this site. Check that a polyfill itself runs in ${esc(name)}, and test there.</p>
        <table><thead><tr><th>Feature</th><th>Options</th><th>Status</th></tr></thead><tbody>${v.missing.map(row).join('')}</tbody></table></section>`
          : ''
      }
      ${
        v.partial.length
          ? `<section class="card"><h3>Partial support</h3><p class="small muted">These do not count as breaking the code: check their notes.</p>${v.partial.map(id => `<p>${title(id)}${where(id)}</p>`).join('')}</section>`
          : ''
      }
      ${
        v.mitigated.length
          ? `<section class="card"><h3>Missing, but handled by the code</h3><table><tbody>${v.mitigated
              .map(id => `<tr><td>${title(id)}${where(id)}</td><td>${esc(describeMitigations(store.mitigations(id)))}</td><td class="action">${renderDecision(id)}</td></tr>`)
              .join('')}</tbody></table></section>`
          : ''
      }
      ${
        v.acknowledged.length
          ? `<section class="card"><h3>${verdictBadge('acknowledged')}</h3><p class="small muted">Not fully supported, but you said that it is fine.</p><table><tbody>${v.acknowledged
              .map(id => `<tr><td>${title(id)}${where(id)}</td><td>${esc(describeMitigations(store.mitigations(id)))}</td><td class="action">${renderDecision(id)}</td></tr>`)
              .join('')}</tbody></table></section>`
          : ''
      }
      ${v.unknown.length ? `<section class="card"><h3>No support data</h3>${v.unknown.map(id => `<p>${title(id)}${where(id)}</p>`).join('')}</section>` : ''}
    `
  }

  protected wire() {
    this.on('change', '#version', (_e, el) => {
      location.hash = browserUrl(this.getAttribute('agent')!, (el as HTMLSelectElement).value)
    })
    this.on('click', '#target', () => store.update({ query: editQuery(store.db, store.project.query, this.getAttribute('agent')!, true, this.getAttribute('version')!) }))
  }
}

customElements.define('ciu-browser-view', BrowserView)
