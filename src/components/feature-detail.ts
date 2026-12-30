import { store } from '../state/store'
import { esc, inlineMarkdown, percent } from '../util/html'
import { loadPolyfillDirectory, type PolyfillDirectory } from '../data/solutions'
import { Component } from './base'
import { renderSolutions } from './browser-view'
import { describeDecision, renderDecision } from './decision'
import { icon } from './icons'
import { describeMitigations } from './mitigation'
import { occurrenceLink } from './occurrence'
import { baselineLabel, fullTableLink } from './source'
import { LEVEL_LABEL, levelDisplay, supportBadge, verdictBadge } from './verdict'
import { renderTabs, TAB_STYLES, type Tab } from './tabs'
import type { Finding } from '../audit/scan'
import type { FeatureSupport, Level } from '../data/support'
import type { FeatureData } from '../data/types'

/** Problems first */
const LEVEL_ORDER: Level[] = ['n', 'a', 'u', 'y']

/** Details of a feature's support for the current project's targets */
export class FeatureDetail extends Component {
  static styles = `
    ${TAB_STYLES}
    .note-warning { color: var(--a); }
    :host { display: flex; flex-direction: column; gap: 1rem; }
    .card { padding: 1.1rem 1.25rem; }
    article { display: flex; flex-direction: column; gap: 0.6rem; }
    .top { display: flex; justify-content: space-between; gap: 1rem; align-items: flex-start; flex-wrap: wrap; }
    h2 { font-size: 1.5rem; }
    .support { display: flex; flex-direction: column; gap: 0.6rem; margin-top: 0.5rem; padding-top: 1rem; border-top: 1px solid var(--border); }
    .support h3 { margin: 0; }
    .status { display: flex; flex-direction: column; gap: 0.2rem; margin: 0; text-transform: none; letter-spacing: normal; }
    .facts { display: flex; flex-wrap: wrap; gap: 0.4rem 1.2rem; font-size: 0.85rem; color: var(--muted); }
    .desc { margin: 0; }
    table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
    th, td { text-align: left; padding: 0.5rem 0.4rem; border-top: 1px solid var(--border); vertical-align: top; }
    th { font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.03em; color: var(--muted); border-top: 0; }
    .versions { display: flex; flex-wrap: wrap; gap: 0.25rem; }
    .v { font-family: var(--mono); font-size: 0.75rem; padding: 0.05em 0.4em; border-radius: 4px; }
    .v sup { font-size: 0.65rem; }
    .since { white-space: nowrap; font-variant-numeric: tabular-nums; }
    h3 { font-size: 1rem; margin-bottom: 0.5rem; }
    ol, ul { margin: 0; padding-left: 1.3rem; }
    li { margin: 0.25rem 0; }
    .back { align-self: flex-start; }
    .evidence { list-style: none; padding: 0; font-size: 0.85rem; }
    .evidence li { margin: 0.5rem 0; overflow-wrap: anywhere; }
    .legend { display: flex; gap: 0.4rem; flex-wrap: wrap; margin-top: 0.75rem; font-size: 0.75rem; }
    @media (max-width: 640px) { .since-col { display: none; } }
  `

  private directory?: PolyfillDirectory

  connectedCallback() {
    // #/feature/<id>/code opens where the feature was found
    this.tab = location.hash.endsWith('/code') ? 'code' : undefined
    super.connectedCallback()
    if (this.directory) return
    loadPolyfillDirectory().then(d => {
      this.directory = d
      if (this.isConnected) this.renderKeepingFocus()
    })
  }

  static observedAttributes = ['feature']

  attributeChangedCallback() {
    if (this.isConnected) this.render()
  }

  protected render() {
    const id = this.getAttribute('feature') ?? ''
    const f = store.db.features[id]
    if (!f) {
      this.root.innerHTML = `<a class="button back" href="#/">${icon('arrowLeft')} All features</a><div class="card">Unknown feature <code>${esc(id)}</code>.</div>`
      return
    }
    const s = store.support(id)
    const full = fullTableLink(id, f)
    const finding = store.project.audit?.findings.find(f => f.feature === id)
    this.root.innerHTML = `
      <a class="button back" href="#/">${icon('arrowLeft')} All features</a>
      <article class="card">
        <div class="top">
          <h2>${esc(f.title)}</h2>
          <label class="status"><span class="small muted">Status for ${esc(store.project.name)}</span>${renderDecision(id)}</label>
        </div>
        <div class="top">
          <span>${supportBadge(s, store.isAcknowledged(id))} <span class="small muted">for <strong>${esc(store.project.name)}</strong></span></span>
          <span class="small muted" title="Share of the project's targeted users with full support">
            Full support for <strong>${percent(s.supportedUsage, s.targetedUsage)}</strong> of targeted users
          </span>
        </div>
        <p class="desc small muted">${esc(describeDecision(id))}</p>
        ${renderTabs('info', 'About the feature', this.infoTabs(id, f, s, finding), this.tab)}
        <section class="support" aria-labelledby="support-title">
          <h3 id="support-title">Support on targets</h3>
          ${this.renderSupport(s, full)}
        </section>
      </article>
    `
  }

  private tab?: string

  private infoTabs(id: string, f: FeatureData, s: FeatureSupport, finding?: Finding): Tab[] {
    const full = fullTableLink(id, f)
    const notes = Object.entries(f.notesByNum)
    // Notes on versions that are targeted
    const concerned = new Set(s.agents.flatMap(a => a.targets.flatMap(t => t.notes)))
    const external = (url: string, label: string) => `<li><a href="${esc(url)}" target="_blank" rel="noopener">${esc(label)} ↗</a></li>`
    return [
      {
        id: 'about',
        label: 'About',
        html: `<p class="desc">${inlineMarkdown(f.description)}</p>
        <div class="facts">
          <span>${esc(baselineLabel(f) ?? store.db.statuses[f.status] ?? f.status)}</span>
          <span>${f.categories.map(esc).join(', ')}</span>
        </div>`,
      },
      { id: 'code', label: 'Where', count: finding ? finding.count.toLocaleString() : '', html: this.renderFound(id, finding) },
      ...(s.verdict === 'unsupported'
        ? [{ id: 'options', label: 'Workarounds', html: `<p class="desc small muted">Options where it is not supported:</p>${renderSolutions(id, this.directory)}` }]
        : []),
      ...(notes.length || f.notes
        ? [
            {
              id: 'notes',
              label: 'Notes',
              count: notes.length ? String(notes.length) : '',
              warning: notes.some(([n]) => concerned.has(n)) ? 'Some of these notes are about versions this project targets' : undefined,
              html: `${f.notes ? `<p class="desc">${inlineMarkdown(f.notes)}</p>` : ''}
              ${notes.length ? `<ol>${notes.map(([n, text]) => `<li value="${esc(n)}">${concerned.has(n) ? '<span class="note-warning" title="About versions this project targets">⚠</span> ' : ''}${inlineMarkdown(text)}</li>`).join('')}</ol>` : ''}`,
            },
          ]
        : []),
      {
        id: 'resources',
        label: 'Resources',
        html: `<ul>${f.spec ? external(f.spec, 'Specification') : ''}${external(full.url, full.label)}${f.links.map(l => external(l.url, l.title)).join('')}</ul>
        ${f.source === 'web-features' ? '<p class="desc small muted">Data: MDN browser-compat-data via web-features</p>' : ''}
        ${
          f.compat?.length
            ? `<details><summary class="small muted">${f.compat.length} MDN browser-compat-data key${f.compat.length > 1 ? 's' : ''}</summary>
              <ul class="small">${f.compat.map(k => `<li><code>${esc(k)}</code></li>`).join('')}</ul></details>`
            : ''
        }`,
      },
    ]
  }

  private renderSupport(s: FeatureSupport, full: { url: string; label: string }): string {
    const acknowledged = store.status(s.id) === 'acknowledged'
    return `
        ${
          s.agents.length
            ? `<table>
          <thead><tr><th>Browser</th><th>Targeted versions</th><th class="since-col">Full support since</th></tr></thead>
          <tbody>
            ${[...s.agents]
              .sort((a, b) => LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level))
              .map(a => {
                const agent = store.db.agents[a.agent]!
                return `<tr>
                  <td><strong>${esc(agent.name)}</strong><br><span class="badge ${levelDisplay(a.level, acknowledged).css}">${esc(levelDisplay(a.level, acknowledged).label)}</span></td>
                  <td><div class="versions">${a.targets
                    .map(
                      t =>
                        `<span class="v ${levelDisplay(t.level, acknowledged).css}" title="${esc(`${agent.name} ${t.version}: ${LEVEL_LABEL[t.level]}${levelDisplay(t.level, acknowledged).css === 'l-k' ? ', acknowledged' : ''}${t.prefix ? ', prefixed' : ''}${t.disabled ? ', disabled by default' : ''}${t.polyfill ? ', polyfill available' : ''} — ${percent(t.usage, 100)} of users`)}">${esc(t.version)}${t.prefix ? '<sup>-x-</sup>' : ''}${t.disabled ? '<sup>⚑</sup>' : ''}${t.notes.length ? `<sup>${t.notes.map(esc).join(',')}</sup>` : ''}</span>`,
                    )
                    .join('')}</div></td>
                  <td class="since since-col">${a.since ? `${esc(agent.name)} ${esc(a.since)}` : '<span class="muted">—</span>'}</td>
                </tr>`
              })
              .join('')}
          </tbody>
        </table>
        <div class="legend">
          <span class="v l-y">Supported</span>${acknowledged ? '<span class="v l-k">Acknowledged</span>' : '<span class="v l-a">Partial</span><span class="v l-n">Not supported</span>'}<span class="v l-u">Unknown</span>
          <span class="muted"><sup>-x-</sup> prefixed · <sup>⚑</sup> behind a flag · <sup>n</sup> see note n</span>
        </div>`
            : '<p class="muted">This project has no browser targets.</p>'
        }
        <p class="desc small muted">Only the versions targeted by this project are shown: see <a href="${esc(full.url)}" target="_blank" rel="noopener">${esc(full.label)}</a> for the full support table.${
          s.agents.some(a => a.level === 'u') ? ' Browsers marked "Support unknown" have no data in this source.' : ''
        }</p>`
  }

  private renderFound(id: string, finding?: Finding): string {
    const name = esc(store.project.name)
    if (!finding) {
      return `<p class="desc">${
        !store.project.audit
          ? `The code of ${name} was not audited yet: <a href="#/audit">audit it</a> to know where this feature is used.`
          : `The audit did not find this feature in the code of ${name}${store.origin(id) ? ': it is in the inventory because you added it' : ''}.`
      }</p>`
    }
    const mitigations = store.mitigations(id)
    return `<p class="desc small muted">${finding.count.toLocaleString()} occurrence${finding.count > 1 ? 's' : ''} in ${finding.onlyInPackages ? `the dependencies of ${name}` : `${name}'s code${finding.packages ? ' and dependencies' : ''}`}${finding.count > finding.occurrences.length ? `, ${finding.occurrences.length} of them listed` : ''}${finding.kind === 'syntax' ? ' · syntax usually transpiled by build tools' : ''}</p>
      ${mitigations.length ? `<p class="desc small">${store.isAcknowledged(id) ? verdictBadge('acknowledged') : verdictBadge('supported', 'handled')} ${esc(describeMitigations(mitigations))}</p>` : ''}
      <ul class="evidence">${finding.occurrences.map(o => `<li>${occurrenceLink(o)}${o.api ? ` <span class="muted" title="Standard API that this line was recognized as">· ${esc(o.api)}</span>` : ''}<br><code>${esc(o.snippet)}</code></li>`).join('')}</ul>
      ${finding.packages ? `<details ${finding.packages.length > 5 ? '' : 'open'}><summary class="small">Used by ${finding.packages.length === 1 ? 'one dependency' : `${finding.packages.length} dependencies`}</summary><p class="small">${finding.packages.map(p => `<code>${esc(p)}</code>`).join(', ')}</p></details>` : ''}`
  }

  protected wire() {
    this.onTab(tab => {
      this.tab = tab
      this.renderKeepingFocus()
    })
  }

  protected listensTo: ('projects' | 'ui')[] = ['projects']
}

customElements.define('ciu-feature-detail', FeatureDetail)
