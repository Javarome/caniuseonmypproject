import { store } from '../state/store'
import { esc, inlineMarkdown, percent } from '../util/html'
import { loadPolyfillDirectory, type PolyfillDirectory } from '../data/solutions'
import { Component } from './base'
import { renderSolutions } from './browser-view'
import { icon } from './icons'
import { describeMitigations } from './mitigation'
import { baselineLabel, fullTableLink } from './source'
import { LEVEL_LABEL, supportBadge, verdictBadge } from './verdict'
import type { Level } from '../data/support'

/** Problems first */
const LEVEL_ORDER: Level[] = ['n', 'a', 'u', 'y']

/** Details of a feature's support for the current project's targets */
export class FeatureDetail extends Component {
  static styles = `
    :host { display: flex; flex-direction: column; gap: 1rem; }
    .card { padding: 1.1rem 1.25rem; }
    header { display: flex; flex-direction: column; gap: 0.6rem; }
    .top { display: flex; justify-content: space-between; gap: 1rem; align-items: flex-start; flex-wrap: wrap; }
    h2 { font-size: 1.5rem; }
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
    const used = store.inventory().includes(id)
    const origin = store.origin(id)
    const finding = store.project.audit?.findings.find(f => f.feature === id)
    const notes = Object.entries(f.notesByNum)
    this.root.innerHTML = `
      <a class="button back" href="#/">${icon('arrowLeft')} All features</a>
      <header class="card">
        <div class="top">
          <h2>${esc(f.title)}</h2>
          <button id="star" aria-pressed="${used}">${used ? (origin === 'audit' ? '★ Detected in' : '★ Used by') : finding ? '☆ Restore to inventory of' : '☆ Add to inventory of'} ${esc(store.project.name)}</button>
        </div>
        <div class="top">
          <span>${supportBadge(s)} <span class="small muted">for <strong>${esc(store.project.name)}</strong></span></span>
          <span class="small muted" title="Share of the project's targeted users with full support">
            Full support for <strong>${percent(s.supportedUsage, s.targetedUsage)}</strong> of targeted users
          </span>
        </div>
        ${
          used || !store.inventory().length
            ? ''
            : `<p class="desc small muted">${
                finding
                  ? `Detected by the audit but dismissed: ${esc(store.project.name)} is not checked against it.`
                  : `Not used by ${esc(store.project.name)}, as far as ${store.project.audit ? 'the audit' : 'its inventory'} can tell: this support is what it would get by using it.`
              }</p>`
        }
        <p class="desc">${inlineMarkdown(f.description)}</p>
        <div class="facts">
          <span>${esc(baselineLabel(f) ?? store.db.statuses[f.status] ?? f.status)}</span>
          <span>${f.categories.map(esc).join(', ')}</span>
          ${f.spec ? `<a href="${esc(f.spec)}" target="_blank" rel="noopener">Specification ↗</a>` : ''}
          <a href="${esc(full.url)}" target="_blank" rel="noopener">${esc(full.label)} ↗</a>
          ${f.source === 'web-features' ? '<span>Data: MDN browser-compat-data via web-features</span>' : ''}
        </div>
      </header>

      <section class="card">
        <h3>Support on this project's targets</h3>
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
                  <td><strong>${esc(agent.name)}</strong><br><span class="badge l-${a.level}">${esc(LEVEL_LABEL[a.level])}</span></td>
                  <td><div class="versions">${a.targets
                    .map(
                      t =>
                        `<span class="v l-${t.level}" title="${esc(`${agent.name} ${t.version}: ${LEVEL_LABEL[t.level]}${t.prefix ? ', prefixed' : ''}${t.disabled ? ', disabled by default' : ''}${t.polyfill ? ', polyfill available' : ''} — ${percent(t.usage, 100)} of users`)}">${esc(t.version)}${t.prefix ? '<sup>-x-</sup>' : ''}${t.disabled ? '<sup>⚑</sup>' : ''}${t.notes.length ? `<sup>${t.notes.map(esc).join(',')}</sup>` : ''}</span>`,
                    )
                    .join('')}</div></td>
                  <td class="since since-col">${a.since ? `${esc(agent.name)} ${esc(a.since)}` : '<span class="muted">—</span>'}</td>
                </tr>`
              })
              .join('')}
          </tbody>
        </table>
        <div class="legend">
          <span class="v l-y">Supported</span><span class="v l-a">Partial</span><span class="v l-n">Not supported</span><span class="v l-u">Unknown</span>
          <span class="muted"><sup>-x-</sup> prefixed · <sup>⚑</sup> behind a flag · <sup>n</sup> see note n</span>
        </div>`
            : '<p class="muted">This project has no browser targets.</p>'
        }
      </section>

      ${s.verdict === 'unsupported' ? `<section class="card"><h3>Options where it is not supported</h3>${renderSolutions(id, this.directory)}</section>` : ''}
      ${
        finding && origin
          ? `<section class="card"><h3>Found in ${finding.onlyInPackages ? `the dependencies of ${esc(store.project.name)}` : `${esc(store.project.name)}'s code${finding.packages ? ' and dependencies' : ''}`}</h3>
              <p class="small muted">${finding.count} occurrence${finding.count > 1 ? 's' : ''}${finding.kind === 'syntax' ? ' · syntax usually transpiled by build tools' : ''}</p>
              ${finding.packages ? `<p class="small">Used by ${finding.packages.map(p => `<code>${esc(p)}</code>`).join(', ')}</p>` : ''}
              ${store.mitigations(id).length ? `<p class="small">${verdictBadge('supported', 'handled')} ${esc(describeMitigations(store.mitigations(id)))}</p>` : ''}
              <ul class="evidence">${finding.occurrences
                .map(o => {
                  const loc = `${o.file}:${o.line}`
                  const base = store.project.audit?.blobUrl
                  const href = o.package ? o.url : base && `${base}${o.file}#L${o.line}`
                  return `<li>${href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(loc)}</a>` : `<code>${esc(loc)}</code>`}<br><code>${esc(o.snippet)}</code></li>`
                })
                .join('')}</ul>
            </section>`
          : ''
      }
      ${
        notes.length || f.notes
          ? `<section class="card"><h3>Notes</h3>
              ${f.notes ? `<p>${inlineMarkdown(f.notes)}</p>` : ''}
              ${notes.length ? `<ol>${notes.map(([n, text]) => `<li value="${esc(n)}">${inlineMarkdown(text)}</li>`).join('')}</ol>` : ''}
            </section>`
          : ''
      }
      ${
        f.links.length
          ? `<section class="card"><h3>Resources</h3><ul>${f.links
              .map(l => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.title)}</a></li>`)
              .join('')}</ul></section>`
          : ''
      }
      ${
        f.compat?.length
          ? `<section class="card"><details><summary class="small muted">${f.compat.length} MDN browser-compat-data key${f.compat.length > 1 ? 's' : ''}</summary>
              <ul class="small">${f.compat.map(k => `<li><code>${esc(k)}</code></li>`).join('')}</ul></details></section>`
          : ''
      }
      <p class="small muted">Only the versions targeted by this project are shown: see <a href="${esc(full.url)}" target="_blank" rel="noopener">${esc(full.label)}</a> for the full support table.${
        s.agents.some(a => a.level === 'u') ? ' Browsers marked "Support unknown" have no data in this source.' : ''
      }</p>
    `
  }

  protected wire() {
    this.on('click', '#star', () => store.toggleFeature(this.getAttribute('feature')!))
  }

  protected listensTo: ('projects' | 'ui')[] = ['projects']
}

customElements.define('ciu-feature-detail', FeatureDetail)
