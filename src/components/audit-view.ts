import { descendants, nestPackages, type PackageNode } from '../audit/tree'
import { rulesFromDb } from '../audit/bcd-rules'
import { compareTargets, workingQuery, workingRange, type AgentReality, type Reality } from '../audit/reality'
import { excludePackageFilter } from '../audit/filter'
import { recount, remaining, type Suggestion } from '../audit/suggest'
import { folderSource } from '../audit/folder'
import { DETECTION_VERSION, extensionOf, selectOccurrences } from '../audit/scan'
import { gitHubSource, localSource, parseGitHubUrl, prepareSource, runAudit, selectFiles, type AuditSource, type Progress } from '../audit/sources'
import { editQuery } from '../data/picker'
import { formatVersions, groupTargets, resolveQuery } from '../data/targets'
import type { AuditRecord, Target } from '../data/types'
import { store, type AuditTab } from '../state/store'
import { esc, percent } from '../util/html'
import { Component } from './base'
import { browserUrl } from './browser-view'
import { renderDecision } from './decision'
import { icon } from './icons'
import { describeMitigations, MITIGATION_LABEL } from './mitigation'
import { whereFound, whereFoundText } from './occurrence'
import { renderTabs, TAB_STYLES, type Tab } from './tabs'
import { supportBadge, supportFill, supportShares } from './verdict'

type Severity = 'error' | 'warn' | 'info' | 'ok' | 'ack'

interface Warning {
  severity: Severity
  html: string
}

/** Files listed in the preview */
const MAX_LISTED = 500

const SEVERITY_ICON: Record<Severity, string> = { error: '✗', warn: '!', info: 'i', ok: '✓', ack: '☑' }


/** Inventory of the features used by the project, code audit, and declared targets vs reality */
export class AuditView extends Component {
  static styles = `
    :host { display: flex; flex-direction: column; gap: 1rem; }
    .card { padding: 1.1rem 1.25rem; display: flex; flex-direction: column; gap: 0.75rem; }
    h2 { font-size: 1.25rem; }
    h3 { font-size: 1.05rem; overflow-wrap: anywhere; min-width: 0; }
    p { margin: 0; }
    form { display: flex; gap: 0.5rem; }
    form input { flex: 1; }
    fieldset { margin: 0; padding: 0.75rem 0 0; border: 0; border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 0.6rem; min-width: 0; }
    legend { float: left; padding: 0; font-size: 0.85rem; font-weight: 600; }
    #exclude { width: 100%; box-sizing: border-box; margin: 0.5rem 0 0.35rem; font-family: var(--mono); font-size: 0.85rem; resize: vertical; }
    .row { display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap; }
    .preview { border: 1px solid var(--accent); border-radius: 6px; padding: 0.85rem 1rem; display: flex; flex-direction: column; gap: 0.6rem; font-size: 0.9rem; }
    .preview ul { margin: 0.4rem 0 0; padding: 0; list-style: none; max-height: 16rem; overflow: auto; font-family: var(--mono); font-size: 0.78rem; overflow-wrap: anywhere; }
    .preview .suggestions button, .suggested button { font-size: 0.8rem; white-space: normal; text-align: left; overflow-wrap: anywhere; }
    .card ul.suggested { list-style: none; margin: 0.4rem 0; padding: 0; display: flex; flex-direction: column; gap: 0.4rem; max-height: none; font: inherit; font-size: 0.85rem; }
    .progress { font-size: 0.85rem; color: var(--muted); }
    progress { width: 100%; accent-color: var(--accent); }
    .head { display: flex; justify-content: space-between; gap: 0.75rem; flex-wrap: wrap; align-items: baseline; }
    ul.warnings { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.5rem; }
    .warnings > li { display: grid; grid-template-columns: 1.5rem 1fr; gap: 0.6rem; padding: 0.6rem 0.75rem; border-radius: 6px; font-size: 0.9rem; }
    .warnings > li > .sev { width: 1.5rem; height: 1.5rem; border-radius: 50%; display: grid; place-items: center; font-weight: 700; font-size: 0.8rem; }
    .w-error { background: var(--n-soft); } .w-error .sev { background: var(--n); color: var(--surface); }
    .w-warn { background: var(--a-soft); } .w-warn .sev { background: var(--a); color: var(--surface); }
    .w-info { background: var(--surface-2); } .w-info .sev { background: var(--muted); color: var(--surface); }
    .w-ok { background: var(--y-soft); } .w-ok .sev { background: var(--y); color: var(--surface); }
    .warnings button { margin-top: 0.4rem; font-size: 0.8rem; }
    .strip { display: flex; gap: 1px; min-width: 150px; height: 14px; margin-top: 0.2rem; }
    .strip a { min-width: 4px; border-radius: 2px; }
    .strip a:hover { filter: brightness(1.25); }
    .strip .n, .key .n { background: var(--n); } .strip .a, .key .a { background: var(--a); } .strip .k, .key .k { background: var(--k); } .strip .y, .key .y { background: var(--y); } .strip .u, .key .u { background: var(--u); opacity: 0.5; }
    .strip a:not(.targeted) { opacity: 0.4; }
    .strip .targeted, .key .targeted { box-shadow: 0 3px 0 var(--surface), 0 5px 0 var(--text); }
    .key { display: inline-flex; gap: 0.35em; align-items: center; color: var(--muted); font-size: 0.78rem; } .key i { width: 12px; height: 10px; border-radius: 2px; }
    ${TAB_STYLES}
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 0.75rem; }
    .stat { background: var(--surface-2); border-radius: 6px; padding: 0.75rem 0.9rem; }
    .stat strong { display: block; font-size: 1.7rem; line-height: 1.2; }
    .stat span { font-size: 0.82rem; color: var(--muted); }
    .stat.bad strong { color: var(--n); } .stat.good strong { color: var(--y); }
    table { width: 100%; border-collapse: collapse; font-size: 0.88rem; }
    th, td { text-align: left; padding: 0.5rem 0.4rem; border-top: 1px solid var(--border); vertical-align: top; }
    th { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.03em; color: var(--muted); border-top: 0; }
    td.versions { font-family: var(--mono); font-size: 0.78rem; overflow-wrap: anywhere; }
    .chips { display: flex; flex-wrap: wrap; gap: 0.25rem; }
    .chip { font-size: 0.75rem; padding: 0.05em 0.45em; border-radius: 4px; white-space: nowrap; }
    .tag { font-size: 0.68rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; border-radius: 4px; padding: 0.1em 0.4em; background: var(--surface-2); color: var(--muted); white-space: nowrap; }
    .tag.audit { background: var(--accent-soft); color: var(--accent); }
    .tag.mitigation { background: var(--y-soft); color: var(--y); }
    .w-ack { background: color-mix(in srgb, var(--k) 18%, var(--surface)); } .w-ack .sev { background: var(--k); color: #fff; }
    .chip.mitigated { background: var(--y-soft); color: var(--y); }
    td.actions { display: flex; gap: 0.3rem; justify-content: flex-end; flex-wrap: wrap; }
    td.actions button[aria-pressed=true] { background: var(--y-soft); border-color: var(--y); color: var(--y); }
    td.actions { text-align: right; white-space: nowrap; }
    td.actions button { font-size: 0.8rem; padding: 0.2em 0.55em; }
    .occ { font-size: 0.78rem; overflow-wrap: anywhere; }
    .used-by { font-size: 0.78rem; color: var(--muted); overflow-wrap: anywhere; }
    .used-by details { display: inline-block; margin-left: 0.4em; }
    .used-by summary { font-size: inherit; }
    .unfold { border: 0; background: none; padding: 0.15em 0; font-size: 0.8rem; color: var(--muted); text-align: left; }
    .unfold::before { content: '▸ '; }
    .unfold[aria-expanded=true]::before { content: '▾ '; }
    tr[data-row]:focus { outline: none; }
    tr[data-row].reached { outline: 2px solid var(--accent); outline-offset: -2px; background: var(--surface-2); }
    .toggle { display: inline-flex; gap: 0.4em; align-items: baseline; font-size: 0.85rem; font-weight: 400; color: var(--text); text-transform: none; letter-spacing: 0; cursor: pointer; }
    details summary { cursor: pointer; color: var(--muted); font-size: 0.88rem; }
    @media (max-width: 640px) { .hide-sm { display: none; } }
  `

  protected listensTo: ('projects' | 'ui')[] = ['projects', 'ui']

  private running = false
  private progress?: Progress
  private error = ''
  private includeDependencies = true
  /** Exclusions being typed, saved in the project when the audit starts */
  private excludeDraft?: { project: string; text: string }

  private excludeOpen = false
  /** Repository being typed */
  private sourceDraft?: { project: string; text: string }

  /** Files listed, waiting for a go-ahead before being scanned */
  private pending?: { project: string; source: AuditSource }
  /** Files last listed, to preview the effect of new exclusions after an audit */
  private listed?: { project: string; source: AuditSource }
  /** Packages whose sub-dependencies are shown */
  private unfolded = new Set<string>()
  private filesOpen = false

  private get exclude(): string {
    const { id, exclude } = store.project
    return this.excludeDraft?.project === id ? this.excludeDraft.text : exclude ?? ''
  }

  /** No "…": the files are listed at once, and only the scan waits for a go-ahead */
  private auditLabel(repo: string): string {
    const key = (url = '') => {
      const r = parseGitHubUrl(url)
      return r && [r.owner, r.repo, r.ref, r.path].join('/').toLowerCase()
    }
    const audited = key(store.project.audit?.source)
    return audited && key(repo) === audited ? 'Audit again' : 'Audit'
  }

  protected render() {
    const project = store.project
    const audit = project.audit
    const ghSource = this.sourceDraft?.project === project.id ? this.sourceDraft.text : audit && parseGitHubUrl(audit.source) ? audit.source : ''
    this.root.innerHTML = `
      <section class="card">
        <h2>Audit the code of ${esc(project.name)}</h2>
        <p class="small muted">
          Scans the CSS, JavaScript/TypeScript and HTML sources for web platform features, adds them to the inventory,
          then checks them against the project's targets. Everything runs in your browser.
        </p>
        <form id="gh">
          <input type="text" id="repo" placeholder="https://github.com/owner/repo (public)" value="${esc(ghSource)}" autocomplete="off" aria-label="GitHub repository URL" ${this.running ? 'disabled' : ''}>
          <button class="primary" ${this.running ? 'disabled' : ''}>${icon('search')} <span id="audit-label">${this.auditLabel(ghSource)}</span></button>
        </form>
        <div class="row small muted">
          or <button id="pick-folder" ${this.running ? 'disabled' : ''}>${icon('folder')} ${audit && !parseGitHubUrl(audit.source) ? 'Audit a local folder again…' : 'Audit a local folder…'}</button>
          <input type="file" id="folder" webkitdirectory multiple hidden>
          ${audit ? `<button id="clear-audit" class="danger" ${this.running ? 'disabled' : ''}>${icon('trash')} Remove audit</button>` : ''}
        </div>
        ${
          window.showDirectoryPicker
            ? ''
            : '<p class="small muted">For a local folder, this browser first asks to confirm the number of files of the whole folder, whatever is excluded below. Nothing is uploaded, and you can then review what will be scanned.</p>'
        }
        <fieldset>
          <legend>Options for both GitHub and local audits</legend>
          <label class="toggle">
            <input type="checkbox" id="include-deps" ${this.includeDependencies ? 'checked' : ''} ${this.running ? 'disabled' : ''}>
            <span>Audit runtime dependencies too <span class="muted">— the packages your code imports; those not found in a local <code>node_modules</code> are downloaded from jsDelivr, which sees their names</span></span>
          </label>
          <details id="exclude-details" ${this.exclude.trim() || this.excludeOpen ? 'open' : ''}>
            <summary>Exclude files from the scan</summary>
            <textarea id="exclude" rows="3" spellcheck="false" aria-label="Files to exclude, one pattern by line" aria-describedby="exclude-help" placeholder="*.html&#10;/archives/&#10;!/index.html" ${this.running ? 'disabled' : ''}>${esc(this.exclude)}</textarea>
            <p class="small muted" id="exclude-help">One pattern by line, as in <code>.gitignore</code>: <code>*.html</code>, <code>/archives/</code>, and <code>!/index.html</code> to keep a file anyway. Everything is scanned by default, except tests, build output and configuration files. Use <code>node_modules/name/</code> to leave out a dependency, but do not exclude the whole <code>node_modules</code>: it is never scanned as your own code, and all the dependencies would be left out.</p>
          </details>
        </fieldset>
        <div id="preview" role="region" aria-label="Files to scan">${this.renderPreview()}</div>
        <div class="progress" aria-live="polite">${this.renderProgress()}</div>
        ${this.error ? `<p class="error" role="alert">${esc(this.error)}</p>` : ''}
      </section>
      ${this.renderResult()}
    `
  }

  /** What is about to be scanned, to accept or not */
  private renderPreview(): string {
    if (this.running || this.pending?.project !== store.project.id) return ''
    const { source } = this.pending
    const selection = selectFiles(source, this.exclude)
    const { files, skipped, excluded, largest } = selection
    const fromAudit = store.project.audit?.source === source.label ? store.project.audit.suggestions ?? [] : []
    const count = (n: number, what = 'file') => `${n.toLocaleString()} ${what}${n === 1 ? '' : 's'}`
    const types = new Map<string, number>()
    for (const f of files) types.set(extensionOf(f.path), (types.get(extensionOf(f.path)) ?? 0) + 1)
    const size = files.reduce((sum, f) => sum + f.size, 0)
    const noDependency = excludePackageFilter(this.exclude)('any-package')
    const total = files.length + skipped
    // Only worth it for large audits, and a pattern matching everything would leave nothing to scan
    const groups = total > 100 ? largest.filter(g => g.count < total) : []
    const suggestions = remaining([...selection.suggestions, ...recount(fromAudit, files.map(f => f.path))], this.exclude)
    const excludedPackages = new Set(this.exclude.split('\n').map(l => l.trim()).filter(l => /^\/?node_modules\/./.test(l))).size
    return `<div class="preview">
      <div><strong>${count(files.length)} to scan</strong> in ${esc(source.label)}${
        files.length
          ? ` (${size < 1e6 ? `${Math.ceil(size / 1000)} kB` : `${(size / 1e6).toFixed(1)} MB`}): ${[...types].sort((a, b) => b[1] - a[1]).map(([type, n]) => `${n.toLocaleString()} ${esc(type)}`).join(', ')}`
          : ''
      }</div>
      ${excluded ? `<div class="muted">${count(excluded)} excluded by your patterns.</div>` : ''}
      ${skipped ? `<div class="error">${count(skipped)} over the limit will not be scanned: exclude some for a complete result.</div>` : ''}
      ${source.truncated ? '<div class="error">The repository is too large for the GitHub API listing: some files are missing.</div>' : ''}
      ${files.length ? '' : `<div class="error">${excluded ? 'All the source files are excluded from the scan.' : 'No CSS, JavaScript/TypeScript or HTML source file found.'}</div>`}
      <div class="muted">${
        !files.length
          ? ''
          : !this.includeDependencies
          ? 'Dependencies will not be audited.'
          : noDependency
            ? 'Your patterns exclude <code>node_modules</code>: no dependency will be audited.'
            : `The code these files import from dependencies will be scanned too${excludedPackages ? `, except the ${excludedPackages === 1 ? 'one' : excludedPackages.toLocaleString()} you excluded` : ''}; how much is only known while scanning.`
      }</div>
      ${this.renderSuggestions(suggestions)}
      ${groups.length ? `<div class="row suggestions"><span class="muted">Largest groups</span>${groups.map(g => `<button data-exclude="${esc(g.pattern)}" title="Add to the exclusions">${icon('eyeOff')} ${esc(g.pattern)} (${g.count.toLocaleString()})</button>`).join('')}</div>` : ''}
      ${
        files.length
          ? `<details id="files-details" ${this.filesOpen ? 'open' : ''}><summary>Show the files</summary><ul>${files
              .slice(0, MAX_LISTED)
              .map(f => `<li>${esc(f.path)}</li>`)
              .join('')}${files.length > MAX_LISTED ? `<li class="muted">… and ${count(files.length - MAX_LISTED, 'other')}</li>` : ''}</ul></details>`
          : ''
      }
      <div class="row">
        <button class="primary" id="start-audit" ${files.length ? '' : 'disabled'}>${icon('search')} Scan ${count(files.length)}</button>
        <button id="cancel-audit">Cancel</button>
      </div>
    </div>`
  }

  private renderSuggestions(suggestions: Suggestion[]): string {
    if (!suggestions.length) return ''
    const name = ({ patterns }: Suggestion) => (patterns.length > 3 ? `${patterns.slice(0, 2).join(', ')} and ${patterns.length - 2} more` : patterns.join(', '))
    return `<div><strong>Probably not worth scanning:</strong>
      <ul class="suggested">${suggestions
        .map(s => `<li><button data-exclude="${esc(s.patterns.join('\n'))}" title="${s.patterns.length > 3 ? `Add these to the exclusions:\n${esc(s.patterns.join('\n'))}` : 'Add to the exclusions'}">${icon('eyeOff')} ${esc(name(s))}</button> <span class="muted">${s.patterns[0]!.startsWith('node_modules/') ? '' : `${s.count.toLocaleString()} file${s.count > 1 ? 's' : ''}: `}${esc(s.reason)}</span></li>`)
        .join('')}</ul>
      ${suggestions.length > 1 ? `<button data-exclude="${esc(suggestions.flatMap(s => s.patterns).join('\n'))}" title="Add all of these to the exclusions">${icon('eyeOff')} Exclude all of these</button>` : ''}</div>`
  }

  private get exclusionsChanged(): boolean {
    return !!store.project.audit && this.exclude.trim() !== (store.project.exclude ?? '')
  }

  /** Shows what the exclusions being edited change, even when the audit is done */
  private previewExclusions() {
    if (this.pending || this.running || !this.exclusionsChanged) return
    if (this.listed?.project === store.project.id) this.pending = this.listed
  }

  private updatePreview() {
    const note = this.root.querySelector<HTMLElement>('#exclusions-changed')
    if (note) note.hidden = !this.exclusionsChanged
    this.$('#preview').innerHTML = this.renderPreview()
  }

  private renderProgress(): string {
    if (!this.running || !this.progress) return ''
    const { phase, done, total } = this.progress
    return total
      ? `${esc(phase)} ${done}/${total}<progress value="${done}" max="${total}"></progress>`
      : `${esc(phase)}…<progress></progress>`
  }

  private updateProgress() {
    const el = this.root.querySelector('.progress')
    if (el) el.innerHTML = this.renderProgress()
  }

  /** The audit result, in tabs so that no part goes unnoticed below the others */
  private renderResult(): string {
    const project = store.project
    const audit = project.audit
    const { targets, error } = store.targets
    const inventory = store.inventory()
    if (!audit && !inventory.length) return `<section class="card">${this.renderInventory()}</section>`
    const invalid = !!error || !targets.length
    const { ids, syntaxSkipped } = store.checkedFeatures()
    const reality = store.reality
    const warnings = invalid ? [] : this.warnings(targets, ids, syntaxSkipped, reality)
    const noTargets = '<p class="error">Define valid browser targets for the project to compare them with its code.</p>'
    const problems = warnings.filter(w => w.severity === 'error' || w.severity === 'warn').length
    const broken = reality.agents.filter(a => a.broken.length).length
    const packages = audit?.dependencies?.packages.length ?? 0
    const tabs: Tab<AuditTab>[] = [
      { id: 'reality', label: 'Objective vs reality', count: broken ? `${broken} browser${broken > 1 ? 's' : ''} ✗` : '', bad: true, html: invalid ? noTargets : this.renderReality(reality, syntaxSkipped) },
      {
        id: 'findings',
        label: 'Findings',
        count: problems ? String(problems) : '',
        bad: warnings.some(w => w.severity === 'error'),
        html: invalid
          ? noTargets
          : `<ul class="warnings">${warnings.map(w => `<li class="w-${w.severity}"><span class="sev" aria-hidden="true">${SEVERITY_ICON[w.severity]}</span><div>${w.html}</div></li>`).join('')}</ul>`,
      },
      ...(packages ? [{ id: 'dependencies' as const, label: 'Dependencies', count: String(packages), html: this.renderDependencies(ids) }] : []),
      { id: 'inventory', label: 'Inventory', count: String(inventory.length), html: this.renderInventory() },
    ]
    return `
      <section class="card result">
        <div class="head">
          <h3>${audit ? `Audit of ${audit.blobUrl ? `<a href="https://${esc(audit.source)}" target="_blank" rel="noopener">${esc(audit.source)}</a>` : esc(audit.source)}` : `Inventory of ${esc(project.name)}`}</h3>
          ${audit ? `<span class="small muted">${new Date(audit.date).toLocaleString()} · ${audit.filesScanned} files${audit.excluded ? ` (${audit.excluded} excluded)` : ''}${audit.dependencies ? ` · ${audit.dependencies.packages.length} dependencies` : ''} · ${audit.findings.length} features detected<strong id="exclusions-changed" ${this.exclusionsChanged ? '' : 'hidden'}> · before your new exclusions: audit again to apply them</strong></span>` : ''}
        </div>
        ${renderTabs('audit', 'Audit result', tabs, store.ui.auditTab)}
      </section>
    `
  }

  private renderReality(reality: Reality, syntaxSkipped: string[]): string {
    const project = store.project
    const audit = project.audit
    const workingShare = reality.declaredUsage ? reality.declaredWorkingUsage / reality.declaredUsage : 1
    const isTargeted = (a: AgentReality) => a.versions.some(v => v.targeted)
    const usageOf = (a: AgentReality) => a.versions.reduce((sum, v) => sum + v.usage, 0)
    const rows = [...reality.agents.filter(isTargeted), ...reality.agents.filter(a => !isTargeted(a) && usageOf(a) > 0)]
    const runsOn = workingQuery(store.db, reality)
    const title = (id: string) => store.db.features[id]?.title ?? id
    return `
        <div class="stats">
          <div class="stat"><strong>${percent(reality.declaredUsage, 100)}</strong><span>of users are in the declared targets (objective)</span></div>
          <div class="stat ${workingShare < 0.9995 ? 'bad' : 'good'}"><strong>${percent(reality.declaredWorkingUsage, 100)}</strong><span>of users are in targets where the code works: ${percent(reality.declaredWorkingUsage, reality.declaredUsage)} of the objective (${percent(reality.declaredFullUsage, reality.declaredUsage)} with full support of every feature)</span></div>
          <div class="stat"><strong>${percent(reality.worksUsage, 100)}</strong><span>of all users can run the code, targeted or not (${percent(reality.worksFullUsage, 100)} with full support${reality.unverifiedUsage > 0.05 ? `; ${percent(reality.unverifiedUsage, 100)} use browsers without data on some features` : ''})</span></div>
        </div>
        ${
          audit?.findings.some(f => f.kind === 'syntax')
            ? `<label class="toggle" style="all:unset;display:inline-flex;gap:.4em;align-items:center;font-size:.85rem;cursor:pointer">
                <input type="checkbox" id="include-syntax" ${syntaxSkipped.length ? '' : 'checked'}>
                Count JavaScript syntax features${audit.tooling.transpilers.length ? ` (likely transpiled by ${esc(audit.tooling.transpilers.join(', '))})` : ''}
              </label>`
            : ''
        }
        <table>
          <thead><tr><th>Browser</th><th class="hide-sm">Versions, oldest to latest</th><th>Code works from</th><th>Gaps in targeted versions</th></tr></thead>
          <tbody>${rows
            .map(a => {
              const agent = store.db.agents[a.agent]!
              const missing = [...new Set(a.broken.flatMap(v => v.missing))]
              const partialFeatures = [...new Set([...a.broken, ...a.degraded].flatMap(v => v.partial))].filter(id => !missing.includes(id))
              const acknowledged = [...new Set([...a.broken, ...a.degraded, ...a.settled].flatMap(v => v.acknowledged))]
              const mitigatedFeatures = [...new Set([...a.broken, ...a.degraded].flatMap(v => v.mitigated))]
              const featureChips = [
                ...missing.map(id => `<a class="chip l-n" href="#/feature/${esc(id)}" title="Not supported">${esc(title(id))}</a>`),
                ...partialFeatures.map(id => `<a class="chip l-a" href="#/feature/${esc(id)}" title="Partial support">${esc(title(id))}</a>`),
                ...mitigatedFeatures.map(id => `<a class="chip mitigated" href="#/feature/${esc(id)}" title="Not supported, but ${esc(describeMitigations(store.mitigations(id)))}">✓ ${esc(title(id))}</a>`),
                ...acknowledged.map(id => `<a class="chip l-k" href="#/feature/${esc(id)}" title="Acknowledged: ${esc(describeMitigations(store.mitigations(id)))}">${esc(title(id))}</a>`),
              ]
              const gap = a.broken.length
                ? `<a class="chip l-n" href="${browserUrl(a.agent, a.broken[0]!.version)}" title="See what is missing, and how to support them">✗ ${esc(formatVersions(agent.versions, a.broken.map(v => v.version)))} →</a>`
                : ''
              const partial = a.degraded.length
                ? `<span class="chip l-a" title="Partial support">${esc(formatVersions(agent.versions, a.degraded.map(v => v.version)))}</span>`
                : ''
              const settled = a.settled.length
                ? `<span class="chip l-k" title="The only gaps are acknowledged">☑ ${esc(formatVersions(agent.versions, a.settled.map(v => v.version)))}</span>`
                : ''
              return `<tr>
                <td><strong>${esc(agent.name)}</strong><br><span class="small muted">${percent(usageOf(a), 100)} of users</span></td>
                <td class="hide-sm">${this.renderStrip(a)}</td>
                <td>${a.worksFrom && a.versions.at(-1)?.unknown.length ? '<span class="muted" title="No support data for some features">Unknown</span>' : a.worksFrom ? esc(a.worksFrom) : '<span class="muted">No version</span>'}</td>
                <td>${
                  !isTargeted(a)
                    ? this.renderUntargeted(a)
                    : gap || partial || settled
                    ? `<div class="chips">${gap}${partial}${settled}</div><div class="chips" style="margin-top:.3rem">${featureChips.slice(0, 6).join('')}${featureChips.length > 6 ? `<a class="chip" href="${browserUrl(a.agent, (a.broken[0] ?? a.degraded[0] ?? a.settled[0])!.version)}">+${featureChips.length - 6}</a>` : ''}</div>`
                    : '<span class="chip l-y">✓ all</span>'
                }</td>
              </tr>`
            })
            .join('')}</tbody>
        </table>
        <div class="row small">
          <span class="key"><i class="n"></i> breaks</span><span class="key"><i class="a"></i> works partially, or with fallbacks</span><span class="key"><i class="k"></i> acknowledged</span><span class="key"><i class="y"></i> works</span><span class="key"><i class="u"></i> unknown</span><span class="key"><i class="y targeted"></i> underlined: targeted</span>
        </div>
        ${runsOn && runsOn !== project.query ? `<div class="row"><button data-query="${esc(runsOn)}" title="${esc(runsOn)}">${icon('download')} Target every browser where the code works</button><span class="small muted">Replaces the project's current targets.</span></div>` : ''}
    `
  }

  /** Versions of a browser as a bar, telling where the code works and what is targeted */
  private renderStrip(a: AgentReality): string {
    const all = store.db.agents[a.agent]!.versions
    const levelOf = (v: AgentReality['versions'][number]) => (v.level !== 'n' && v.unknown.length ? 'u' : v.level)
    const label = { n: 'breaks', a: 'works partially, or with fallbacks', k: 'works, with acknowledged gaps', y: 'works', u: 'no data on some features' }
    const runs: AgentReality['versions'][] = []
    for (const v of a.versions) {
      const last = runs.at(-1)?.[0]
      if (last && levelOf(last) === levelOf(v) && last.targeted === v.targeted) runs.at(-1)!.push(v)
      else runs.push([v])
    }
    return `<div class="strip">${runs
      .map(run => {
        const v = run.at(-1)!
        const text = `${formatVersions(all, run.map(x => x.version))}: ${label[levelOf(v)]}${v.targeted ? ', targeted' : ''} — ${percent(run.reduce((sum, x) => sum + x.usage, 0), 100)} of users`
        return `<a class="${levelOf(v)}${v.targeted ? ' targeted' : ''}" style="flex-grow:${run.length}" href="${browserUrl(a.agent, v.version)}" title="${esc(text)}" aria-label="${esc(text)}"></a>`
      })
      .join('')}</div>`
  }

  private renderUntargeted(a: AgentReality): string {
    const range = workingRange(a)
    const latest = a.versions.at(-1)!
    return `<div class="chips"><span class="chip l-u">Not targeted</span>${
      range.length
        ? `<button class="small" data-target="${esc(a.agent)}" data-from="${esc(range[0]!.version)}" title="Used by ${percent(range.reduce((sum, v) => sum + v.usage, 0), 100)} of users">${icon('plus')} Target${range.length > 1 ? ` ≥ ${esc(range[0]!.version)}` : ''}</button>`
        : `<a class="chip" href="${browserUrl(a.agent, latest.version)}">${latest.missing.length ? 'What is missing →' : 'Details →'}</a>`
    }</div>`
  }

  private warnings(targets: Target[], ids: string[], syntaxSkipped: string[], reality: Reality): Warning[] {
    const project = store.project
    const audit = project.audit
    const db = store.db
    const list: Warning[] = []
    const title = (id: string) => `<a href="#/feature/${esc(id)}" title="${esc(whereFoundText(id))}">${esc(db.features[id]?.title ?? id)}</a>`
    const usageOf = (ts: Target[]) =>
      ts.reduce((sum, t) => {
        const agent = db.agents[t.agent]
        const i = agent?.versions.indexOf(t.version) ?? -1
        return sum + (i >= 0 ? agent!.usage[i] ?? 0 : 0)
      }, 0)
    const describe = (ts: Target[]) =>
      groupTargets(db, ts)
        .map(g => `${esc(db.agents[g.agent]!.abbr)} ${esc(formatVersions(db.agents[g.agent]!.versions, g.versions))}`)
        .join(', ')

    // Declared targets in the code vs in the project
    if (audit?.declaredQuery) {
      const codeTargets = resolveQuery(audit.declaredQuery)
      const diff = compareTargets(targets, codeTargets.targets)
      if (codeTargets.error) {
        list.push({ severity: 'warn', html: `The Browserslist query found in <code>${esc(audit.declaredQueryFile)}</code> is invalid: ${esc(codeTargets.error)}` })
      } else if (diff.onlyA.length || diff.onlyB.length) {
        list.push({
          severity: 'warn',
          html: `The code declares other targets in <code>${esc(audit.declaredQueryFile)}</code>: <code>${esc(audit.declaredQuery)}</code>.
            ${diff.onlyA.length ? `<br>Targeted by the project only (${percent(usageOf(diff.onlyA), 100)} of users): ${describe(diff.onlyA)}.` : ''}
            ${diff.onlyB.length ? `<br>Targeted by the code only (${percent(usageOf(diff.onlyB), 100)} of users): ${describe(diff.onlyB)}.` : ''}
            <br><button id="use-code-query">${icon('download')} Use the code's targets for this project</button>`,
        })
      } else {
        list.push({ severity: 'ok', html: `The project's targets match the Browserslist configuration of the code (<code>${esc(audit.declaredQueryFile)}</code>).` })
      }
    } else if (audit) {
      list.push({ severity: 'info', html: 'No Browserslist configuration found in the code: its build tools (if any) use their default targets, which may differ from the project\'s.' })
    }

    const suggested = remaining(audit?.suggestions ?? [], this.exclude)
    if (suggested.length) {
      list.push({ severity: 'info', html: `Some of the audited code does not seem made for browsers. Exclude it if so, then audit again.${this.renderSuggestions(suggested)}` })
    }

    // Features breaking targeted versions
    const broken = reality.agents.flatMap(a => a.broken.map(v => ({ ...v, agent: a.agent })))
    if (broken.length) {
      const blockers = [...new Set(broken.flatMap(v => v.missing))]
      list.push({
        severity: 'error',
        html: `<strong>${broken.length} targeted browser version${broken.length > 1 ? 's' : ''}</strong> (${percent(broken.reduce((s, v) => s + v.usage, 0), 100)} of users) do not support
          ${blockers.length} feature${blockers.length > 1 ? 's' : ''}: ${blockers.map(title).join(', ')}.
          <br>These are, in red in the browser targets: ${reality.agents.filter(a => a.broken.length).map(a => `<a href="${browserUrl(a.agent, a.broken[0]!.version)}">${esc(db.agents[a.agent]!.name)} ${esc(formatVersions(db.agents[a.agent]!.versions, a.broken.map(v => v.version)))}</a>`).join(', ')}.
          <br>Open a browser to see how to support it, remove these versions from the targets, or make sure the code has fallbacks (progressive enhancement) or polyfills${audit?.tooling.polyfills.length ? ` (the code uses ${esc(audit.tooling.polyfills.join(', '))}: check they cover these)` : ''}.`,
      })
    }
    // Unsupported features the code copes with
    const mitigatedIds = [...new Set(reality.agents.flatMap(a => [...a.broken, ...a.degraded]).flatMap(v => v.mitigated))]
    if (mitigatedIds.length) {
      list.push({
        severity: 'ok',
        html: `${mitigatedIds.length} feature${mitigatedIds.length > 1 ? 's' : ''} not supported by some targets ${mitigatedIds.length > 1 ? 'are' : 'is'} handled by the code:
          <ul style="margin:.3rem 0 0;padding-left:1.1rem">${mitigatedIds.map(id => `<li>${title(id)}: ${esc(describeMitigations(store.mitigations(id)))}</li>`).join('')}</ul>`,
      })
    }
    // Gaps the user said are fine
    const acknowledged = [...new Set(reality.agents.flatMap(a => [...a.broken, ...a.degraded, ...a.settled]).flatMap(v => v.acknowledged))]
    if (acknowledged.length) {
      list.push({
        severity: 'ack',
        html: `You acknowledged that ${acknowledged.length} feature${acknowledged.length > 1 ? 's are' : ' is'} not fully supported by some targets:
          <ul style="margin:.3rem 0 0;padding-left:1.1rem">${acknowledged.map(id => `<li>${title(id)}: ${esc(describeMitigations(store.mitigations(id)))}</li>`).join('')}</ul>`,
      })
    }
    const degraded = reality.agents.flatMap(a => [...a.broken, ...a.degraded].filter(v => v.partial.length))
    if (degraded.length) {
      const features = [...new Set(reality.agents.flatMap(a => [...a.broken, ...a.degraded]).flatMap(v => v.partial))]
      list.push({
        severity: 'warn',
        html: `${degraded.length} targeted version${degraded.length > 1 ? 's' : ''} only partially support ${features.map(title).join(', ')}: check the notes of these features.`,
      })
    }
    // Prefixes
    const prefixed = ids.filter(id => store.support(id).agents.some(a => a.prefix))
    if (prefixed.length && audit && !audit.tooling.prefixers.length) {
      list.push({ severity: 'warn', html: `${prefixed.map(title).join(', ')} need${prefixed.length > 1 ? '' : 's'} vendor prefixes on some targets, but no prefixer (Autoprefixer, Lightning CSS…) was found.` })
    }
    if (syntaxSkipped.length) {
      list.push({
        severity: 'info',
        html: `${syntaxSkipped.length} JavaScript syntax feature${syntaxSkipped.length > 1 ? 's are' : ' is'} not counted since ${esc(audit!.tooling.transpilers.join(', '))} can transpile ${syntaxSkipped.length > 1 ? 'them' : 'it'} for the targets: ${syntaxSkipped.map(title).join(', ')}.`,
      })
    }
    if (audit) list.push(...this.dependencyWarnings(audit))
    if (audit?.skipped || audit?.truncated) {
      list.push({ severity: 'info', html: `The audit is partial: ${audit.truncated ? 'the repository is too large for the GitHub API listing' : `${audit.skipped} files were not scanned (limit reached)`}. ${audit.largest?.length ? '' : 'Audit a sub-folder for a complete result.'}${
        audit.largest?.length
          ? `Exclude some for a complete result, then audit again:<div class="row">${audit.largest.map(g => `<button data-exclude="${esc(g.pattern)}" title="Add to the exclusions" ${this.exclude.split('\n').includes(g.pattern) ? 'disabled' : ''}>${icon('eyeOff')} ${esc(g.pattern)} (${g.count})</button>`).join('')}</div>`
          : ''
      }` })
    }
    if (!broken.length && !degraded.length && !mitigatedIds.length && !acknowledged.length && ids.length) {
      list.push({ severity: 'ok', html: `The ${ids.length} feature${ids.length > 1 ? 's' : ''} checked ${ids.length > 1 ? 'are' : 'is'} supported by all the declared targets.` })
    }
    list.push({
      severity: 'info',
      html: 'Detection is heuristic: correct it with the menu of each feature, in the Inventory tab or on its page. It also tells that a gap is handled, or accepted.',
    })
    return list
  }

  private dependencyWarnings({ dependencies, tooling, findings }: AuditRecord): Warning[] {
    if (!dependencies) {
      return [{ severity: 'info', html: 'The runtime dependencies were not audited: the code they ship may need more features. Run the audit again with dependencies for a complete result.' }]
    }
    const list: Warning[] = []
    const { unresolved, notImported, lockfile, packages, truncated } = dependencies
    if (unresolved.length || truncated) {
      list.push({
        severity: 'warn',
        html: `${unresolved.length ? `${unresolved.length} imported package${unresolved.length > 1 ? 's' : ''} could not be fully audited: ${unresolved.map(u => `<code>${esc(u.name)}</code> (${esc(u.reason)})`).join(', ')}. Scan a local folder with its <code>node_modules</code> to include ${unresolved.length > 1 ? 'them' : 'it'}.` : ''}${truncated ? ' The dependencies have too many files: some were not scanned. Exclude those that do not reach browsers, e.g. <code>node_modules/name/</code>.' : ''}`,
      })
    }
    if (packages.length && !lockfile) {
      list.push({ severity: 'info', html: 'No npm, pnpm or Yarn lockfile found: unless installed in <code>node_modules</code>, dependencies were audited in the latest version allowed by <code>package.json</code>.' })
    }
    if (notImported.length) {
      list.push({ severity: 'info', html: `Declared as runtime dependencies but not imported by the scanned sources, hence not audited: ${notImported.map(n => `<code>${esc(n)}</code>`).join(', ')}.` })
    }
    if (tooling.transpilers.length && !tooling.dependencyTranspilers?.length && store.includeSyntax === undefined && findings.some(f => f.kind === 'syntax' && f.packages)) {
      list.push({ severity: 'info', html: `JavaScript syntax used by dependencies is counted, since ${esc(tooling.transpilers.join(', '))} usually leave${tooling.transpilers.length > 1 ? '' : 's'} their code as published.` })
    }
    return list
  }

  /** Shows the rows whose parents are all unfolded */
  private updateRows() {
    const rows = [...this.root.querySelectorAll<HTMLElement>('tr[data-row]')]
    const parents = new Map(rows.map(r => [r.dataset.row!, r.dataset.parent]))
    for (const row of rows) {
      let parent = row.dataset.parent
      while (parent && this.unfolded.has(parent)) parent = parents.get(parent)
      row.hidden = !!parent
    }
    this.root.querySelectorAll<HTMLElement>('[data-unfold]').forEach(b => b.setAttribute('aria-expanded', String(this.unfolded.has(b.dataset.unfold!))))
  }

  private renderDependencies(ids: string[]): string {
    const audit = store.project.audit
    const packages = audit?.dependencies?.packages
    if (!audit || !packages?.length) return ''
    const checked = new Set(ids)
    const rows = packages.map(p => {
      const id = `${p.name}@${p.version}`
      const features = audit.findings.filter(f => f.packages?.includes(id) && checked.has(f.feature)).map(f => f.feature)
      const gaps = features.filter(f => ['unsupported', 'partial'].includes(store.status(f)))
      const acknowledged = features.filter(f => store.status(f) === 'acknowledged')
      const blocking = gaps.filter(f => store.support(f).verdict === 'unsupported' && !store.mitigations(f).length)
      return { p, id, usedBy: p.usedBy, features, gaps, acknowledged, blocking }
    })
    type Node = PackageNode<(typeof rows)[number]>
    /** Number of distinct features of a package and of those nested under it, so that a folded gap still ranks its parent */
    const total = (n: Node, key: 'blocking' | 'gaps') => new Set([n.item, ...descendants(n)].flatMap(r => r[key])).size
    const sorted = (nodes: Node[]): Node[] =>
      nodes
        .sort((a, b) => total(b, 'blocking') - total(a, 'blocking') || total(b, 'gaps') - total(a, 'gaps') || a.item.id.localeCompare(b.item.id))
        .map(n => ({ ...n, children: sorted(n.children) }))
    const tree = sorted(nestPackages(rows))
    const chip = (id: string) => {
      const acknowledged = store.isAcknowledged(id)
      const handled = !acknowledged && store.mitigations(id).length > 0
      const s = store.support(id)
      return `<a class="chip ${handled ? 'mitigated' : 'fill'}" ${handled ? '' : `style="${supportFill(s, acknowledged)}"`} title="${esc(supportShares(s, acknowledged))}" href="#/feature/${esc(id)}">${handled ? '✓ ' : acknowledged ? '☑ ' : ''}${esc(store.db.features[id]?.title ?? id)}</a>`
    }
    const listed = new Map(packages.map(p => [`${p.name}@${p.version}`, p]))
    const npmUrl = (id: string) => `https://www.npmjs.com/package/${id.replace(/@([^@]+)$/, '/v/$1')}`
    /** Links to the rows of the packages that import this one */
    const usedBy = (p: (typeof packages)[number]) => {
      if (!p.usedBy?.length) return ''
      const links = [...p.usedBy]
        .sort((a, b) => Number(listed.get(b)?.direct ?? false) - Number(listed.get(a)?.direct ?? false) || a.localeCompare(b))
        .map(id =>
          listed.has(id)
            ? `<a href="#/audit" data-package="${esc(id)}" title="Show ${esc(id)} in this list">${esc(id)}</a>`
            : `<a href="${esc(npmUrl(id))}" target="_blank" rel="noopener" title="Only passes on the code of other packages: see it on npm">${esc(id)}</a>`,
        )
      const more = links.splice(3)
      return `<div class="used-by">used by ${links.join(', ')}${more.length ? `<details><summary>+${more.length} more</summary>${more.join(', ')}</details>` : ''}</div>`
    }
    const renderNode = (node: Node, depth = 0, parent = '', shown = true): string => {
      const { p, id, features, gaps, acknowledged } = node.item
      const nested = descendants(node)
      const nestedGaps = nested.filter(r => r.gaps.length).length
      const open = this.unfolded.has(id)
      return `<tr data-row="${esc(id)}" ${parent ? `data-parent="${esc(parent)}"` : ''} tabindex="-1" ${shown ? '' : 'hidden'}>
          <td style="padding-left:${0.4 + Math.min(depth, 5) * 1.1}rem">${depth ? '<span class="muted" aria-hidden="true">└ </span>' : ''}<a href="${esc(npmUrl(id))}" target="_blank" rel="noopener">${esc(id)}</a>${parent ? '' : usedBy(p)}${
            nested.length
              ? `<div><button class="unfold" data-unfold="${esc(id)}" aria-expanded="${open}" title="Dependencies that only ${esc(id)} brings">${nested.length} sub-${nested.length > 1 ? 'dependencies' : 'dependency'}${nestedGaps ? `, ${nestedGaps} with gaps` : ''}</button></div>`
              : ''
          }</td>
          <td class="hide-sm">${p.files}</td>
          <td class="hide-sm">${features.length}</td>
          <td>${gaps.length || acknowledged.length ? `<div class="chips">${[...gaps, ...acknowledged].map(chip).join('')}</div>` : '<span class="chip l-y">✓ none</span>'}</td>
        </tr>${node.children.map(c => renderNode(c, depth + 1, id, shown && open)).join('')}`
    }
    const table = (nodes: Node[]) => `<table>
      <thead><tr><th>Package</th><th class="hide-sm">Files</th><th class="hide-sm">Features</th><th>Gaps in targeted versions</th></tr></thead>
      <tbody>${nodes.map(n => renderNode(n)).join('')}</tbody></table>`
    // Older audits did not record which package uses another
    const outdated = packages.some(p => !p.direct && !p.usedBy)
    const onGitHub = !!parseGitHubUrl(audit.source)
    const withGaps = tree.filter(n => total(n, 'gaps'))
    const others = tree.filter(n => !total(n, 'gaps'))
    const otherCount = others.reduce((sum, n) => sum + 1 + descendants(n).length, 0)
    return `
        <h3>Runtime dependencies (${packages.length})</h3>
        <p class="small muted">Packages reached from the imports of the code, counting only the files a browser bundle would include. Those used by a single other package are folded under it.</p>
        ${outdated ? `<p class="small">This audit was made before the site recorded which dependency uses another. <button id="${onGitHub ? 'update-audit' : 'update-folder'}" ${this.running ? 'disabled' : ''}>${icon(onGitHub ? 'search' : 'folder')} ${onGitHub ? 'Update the audit' : 'Audit the folder again…'}</button></p>` : ''}
        ${withGaps.length ? table(withGaps) : ''}
        ${others.length ? `<details ${withGaps.length ? '' : 'open'}><summary>${otherCount} package${otherCount > 1 ? 's' : ''} without gaps</summary>${table(others)}</details>` : ''}
    `
  }

  private renderInventory(): string {
    const project = store.project
    const inventory = store.inventory()
    const findings = new Map((project.audit?.findings ?? []).map(f => [f.feature, f]))
    const ignored = (project.ignored ?? []).filter(id => findings.has(id))
    const title = (id: string) => store.db.features[id]?.title ?? id
    const ORDER = ['unsupported', 'partial', 'unknown', 'acknowledged', 'supported']
    const rows = inventory
      .map(id => ({ id, s: store.support(id), f: findings.get(id), origin: store.origin(id)! }))
      .sort((a, b) => ORDER.indexOf(store.status(a.id)) - ORDER.indexOf(store.status(b.id)) || title(a.id).localeCompare(title(b.id)))
    return `
        <div class="head">
          <h3>Inventory of ${esc(project.name)} (${inventory.length})</h3>
          <a href="#/" class="small">${icon('plus')} Add features manually</a>
        </div>
        ${
          rows.length
            ? `<table>
          <thead><tr><th>Feature</th><th>Support</th><th class="hide-sm">Where</th><th>Status</th></tr></thead>
          <tbody>${rows
            .map(
              ({ id, s, f, origin }) => `<tr>
              <td><a href="#/feature/${esc(id)}">${esc(title(id))}</a>
                ${origin !== 'manual' ? `<span class="tag audit" title="Detected by the audit">audit${f?.kind === 'syntax' ? ' · syntax' : ''}</span>` : ''}
                ${origin !== 'manual' && f?.packages ? `<span class="tag" title="${f.onlyInPackages ? 'Only used by' : 'Also used by'} ${esc(f.packages.join(', '))}">${f.onlyInPackages ? 'dependency' : '+ dependency'}</span>` : ''}
                ${origin !== 'audit' ? '<span class="tag" title="Added manually">manual</span>' : ''}
                ${store
                  .mitigations(id)
                  .map(m => `<span class="tag mitigation" title="${esc(describeMitigations([m]))}">${esc(MITIGATION_LABEL[m.type])}</span>`)
                  .join(' ')}</td>
              <td>${supportBadge(s, store.isAcknowledged(id))}</td>
              <td class="occ hide-sm">${whereFound(id) || '<span class="muted">—</span>'}</td>
              <td class="actions">${renderDecision(id)}</td>
            </tr>`,
            )
            .join('')}</tbody>
        </table>`
            : '<p class="muted small">No feature yet: run an audit above, or star (☆) features in the feature list.</p>'
        }
        ${
          ignored.length
            ? `<details><summary>${ignored.length} dismissed feature${ignored.length > 1 ? 's' : ''}</summary>
            <table><tbody>${ignored
              .map(id => `<tr><td><a href="#/feature/${esc(id)}">${esc(title(id))}</a></td><td class="occ hide-sm">${whereFound(id, findings.get(id))}</td><td class="actions"><button data-toggle="${esc(id)}">${icon('undo')} Restore</button></td></tr>`)
              .join('')}</tbody></table></details>`
            : ''
        }
    `
  }

  /** Lists the files, then lets the user review them before the audit */
  private async prepare(load: () => Promise<AuditSource>) {
    const project = store.project.id
    this.pending = undefined
    this.running = true
    this.error = ''
    this.progress = { phase: 'Listing files' }
    this.renderKeepingFocus()
    try {
      this.listed = this.pending = { project, source: await prepareSource(await load()) }
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e)
    } finally {
      this.running = false
      this.renderKeepingFocus()
      const start = this.root.querySelector<HTMLElement>('#start-audit:enabled')
      start?.focus({ preventScroll: true })
      start?.closest('.preview')?.scrollIntoView({ block: 'nearest' })
    }
  }

  /** Audits the repository again as it was audited, showing the files first only if there are now too many */
  async refresh(tab?: AuditTab) {
    const audit = store.project.audit
    if (this.running || !audit || !parseGitHubUrl(audit.source)) return
    this.sourceDraft = undefined
    this.includeDependencies = !!audit.dependencies
    await this.prepare(() => gitHubSource(audit.source))
    if (this.pending?.project !== store.project.id) return
    const { files, skipped } = selectFiles(this.pending.source, this.exclude)
    if (files.length && (!skipped || audit.skipped)) await this.audit(this.pending.source, tab)
  }

  async pickFolder() {
    if (!window.showDirectoryPicker) return this.$<HTMLInputElement>('#folder').click()
    let folder: FileSystemDirectoryHandle
    try {
      folder = await window.showDirectoryPicker({ id: 'audit', mode: 'read' })
    } catch (e) {
      // Nothing picked
      if (e instanceof DOMException && e.name === 'AbortError') return
      this.error = e instanceof Error ? e.message : String(e)
      return this.renderKeepingFocus()
    }
    await this.prepare(() =>
      folderSource(folder, files => {
        this.progress = { phase: `Listing files: ${files.toLocaleString()}` }
        this.updateProgress()
      }),
    )
  }

  private async audit(source: AuditSource, tab: AuditTab = 'reality') {
    this.pending = undefined
    const exclude = this.exclude.trim()
    if (exclude !== (store.project.exclude ?? '')) store.update({ exclude: exclude || undefined })
    this.excludeDraft = undefined
    this.running = true
    this.error = ''
    this.progress = { phase: 'Reading project configuration' }
    this.renderKeepingFocus()
    try {
      const result = await runAudit(
        source,
        p => {
          this.progress = p
          this.updateProgress()
        },
        rulesFromDb(store.db),
        { dependencies: this.includeDependencies, exclude },
      )
      store.includeSyntax = undefined
      store.ui.auditTab = tab
      this.sourceDraft = undefined
      store.setAudit({
        source: source.label,
        blobUrl: source.blobUrl,
        commit: source.commit,
        date: Date.now(),
        detection: DETECTION_VERSION,
        filesScanned: result.filesScanned,
        skipped: result.skipped,
        excluded: result.excluded || undefined,
        largest: result.largest,
        suggestions: result.suggestions,
        truncated: source.truncated,
        declaredQuery: result.declaredQuery,
        declaredQueryFile: result.declaredQueryFile,
        tooling: result.tooling,
        dependencies: result.dependencies,
        // Keep the stored audit small
        findings: result.findings.map(f => ({ ...f, occurrences: selectOccurrences(f.occurrences) })),
      })
      if (!result.filesScanned) this.error = result.excluded ? 'All the source files are excluded from the scan.' : 'No CSS, JavaScript/TypeScript or HTML source file found.'
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e)
    } finally {
      this.running = false
      this.renderKeepingFocus()
    }
  }

  protected wire() {
    this.on('submit', '#gh', e => {
      e.preventDefault()
      const url = this.$<HTMLInputElement>('#repo').value
      this.prepare(() => gitHubSource(url))
    })
    this.on('click', '#pick-folder, #update-folder', () => this.pickFolder())
    this.on('click', '#update-audit', () => this.refresh('dependencies'))
    this.on('change', '#folder', (_e, el) => {
      const files = (el as HTMLInputElement).files
      if (files?.length) this.prepare(async () => localSource(files))
    })
    this.on('click', '#start-audit', () => {
      if (this.pending?.project === store.project.id) this.audit(this.pending.source)
    })
    this.on('click', '#cancel-audit', () => {
      this.pending = undefined
      this.updatePreview()
      this.$('#pick-folder').focus()
    })
    this.on('click', '#files-details summary', () => {
      this.filesOpen = !this.$<HTMLDetailsElement>('#files-details').open
    })
    this.on('click', '#clear-audit', () => {
      if (confirm('Remove the audit results? Features added manually are kept.')) store.setAudit(undefined)
    })
    this.on('click', '[data-toggle]', (_e, el) => store.toggleFeature(el.dataset.toggle!))
    this.on('input', '#repo', (_e, el) => {
      this.sourceDraft = { project: store.project.id, text: (el as HTMLInputElement).value }
      this.$('#audit-label').textContent = this.auditLabel(this.sourceDraft.text)
    })
    this.on('input', '#exclude', (_e, el) => {
      this.excludeDraft = { project: store.project.id, text: (el as HTMLTextAreaElement).value }
      this.previewExclusions()
      this.updatePreview()
    })
    this.on('click', '#exclude-details summary', () => {
      this.excludeOpen = !this.$<HTMLDetailsElement>('#exclude-details').open
    })
    this.on('click', '[data-exclude]', (_e, el) => {
      this.excludeDraft = { project: store.project.id, text: [...new Set([...this.exclude.trim().split('\n'), ...el.dataset.exclude!.split('\n')])].filter(Boolean).join('\n') }
      this.previewExclusions()
      const audit = store.project.audit
      if (!this.pending && audit && parseGitHubUrl(audit.source)) {
        this.prepare(() => gitHubSource(audit.source))
        return
      }
      this.renderKeepingFocus()
      this.$(this.pending ? '#preview' : '#exclude').scrollIntoView({ block: 'nearest' })
    })
    this.on('change', '#include-deps', (_e, el) => {
      this.includeDependencies = (el as HTMLInputElement).checked
      this.updatePreview()
    })
    this.on('click', '[data-unfold]', (_e, el) => {
      const id = el.dataset.unfold!
      if (!this.unfolded.delete(id)) this.unfolded.add(id)
      this.updateRows()
    })
    this.on('click', '[data-package]', (e, el) => {
      e.preventDefault()
      const row = this.$(`[data-row="${CSS.escape(el.dataset.package!)}"]`)
      const folded = row.closest('details')
      if (folded) folded.open = true
      for (let parent = row.dataset.parent; parent; parent = this.$(`[data-row="${CSS.escape(parent)}"]`).dataset.parent) this.unfolded.add(parent)
      this.updateRows()
      this.root.querySelector('.reached')?.classList.remove('reached')
      row.classList.add('reached')
      row.scrollIntoView({ block: 'center' })
      row.focus({ preventScroll: true })
    })
    this.on('change', '#include-syntax', (_e, el) => {
      store.setIncludeSyntax((el as HTMLInputElement).checked)
    })
    this.onTab(tab => store.setUi({ auditTab: tab as AuditTab }))
    this.on('click', '[data-query]', (_e, el) => store.update({ query: el.dataset.query! }))
    this.on('click', '[data-target]', (_e, el) => store.update({ query: editQuery(store.db, store.project.query, el.dataset.target!, true, el.dataset.from) }))
    this.on('click', '#use-code-query', () => {
      const query = store.project.audit?.declaredQuery
      if (query) store.update({ query })
    })
  }
}

customElements.define('ciu-audit-view', AuditView)
