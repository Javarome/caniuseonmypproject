import { featureSupport, type FeatureSupport, type Verdict } from '../data/support'
import { resolveQuery, type Resolution } from '../data/targets'
import { computeReality, type Reality } from '../audit/reality'
import type { Finding, Mitigation } from '../audit/scan'
import type { AuditRecord, CaniuseDb, Project } from '../data/types'

const STORAGE_KEY = 'caniuseonmyproject:v1'
const LEGACY_KEY = 'projects'

/** Verdict of a feature, unless the user said that its gaps are fine */
export type Status = Verdict | 'acknowledged'
export type VerdictFilter = Status | 'all'

/** Tabs of the audit result */
export type AuditTab = 'reality' | 'findings' | 'dependencies' | 'inventory'

export interface UiState {
  auditTab: AuditTab
  search: string
  verdict: VerdictFilter
  category: string
  /** List only what the project uses (undefined: when its inventory is not empty) */
  onlyUsed?: boolean
  /** "relevance": search relevance (or name); "missing": increasing share of targeted users missing support */
  sort: 'relevance' | 'missing'
  /** Feature id displayed in detail, from the URL hash */
  feature?: string
}

interface Persisted {
  projects: Project[]
  activeId?: string
}

function uid(): string {
  return Math.random().toString(36).slice(2, 10)
}

export function newProject(name = 'My project', query = 'defaults', features: string[] = []): Project {
  return { id: uid(), name, query, features }
}

/** Reads the projects stored by the 2019 Angular prototype */
function migrateLegacy(raw: string): Project[] {
  const legacy = JSON.parse(raw) as { name: string; features?: { name: string }[]; platforms?: { name: string }[] }[]
  return legacy.map(p =>
    newProject(p.name, (p.platforms ?? []).map(pl => pl.name).join(', ') || 'defaults', (p.features ?? []).map(f => f.name)),
  )
}

function isProject(p: unknown): p is Project {
  const o = p as Project
  return !!o && typeof o.name === 'string' && typeof o.query === 'string' && Array.isArray(o.features)
}

/** Copy of a project (from a file or link) with a new id */
function cloneProject(p: Project): Project {
  const copy = newProject(p.name, p.query, p.features)
  if (Array.isArray(p.ignored)) copy.ignored = p.ignored
  if (Array.isArray(p.fallbacks)) copy.fallbacks = p.fallbacks
  if (Array.isArray(p.accepted)) copy.accepted = p.accepted
  if (typeof p.exclude === 'string') copy.exclude = p.exclude
  if (p.audit && Array.isArray(p.audit.findings)) copy.audit = p.audit
  return copy
}

/**
 * What the user says about a feature: nothing ("auto"), that the audit is wrong ("unused": false positive, "used": missed),
 * or that it is fine where it is not supported ("handled" by the code, or "accepted" as it is)
 */
export type Decision = 'auto' | 'unused' | 'used' | 'handled' | 'accepted'

export type Origin = 'manual' | 'audit' | 'both'

export class Store extends EventTarget {
  db!: CaniuseDb
  projects: Project[] = []
  activeId?: string
  ui: UiState = { auditTab: 'reality', search: '', verdict: 'all', category: '', sort: 'relevance' }

  private resolution?: { query: string; result: Resolution }
  private supportCache = new Map<string, FeatureSupport>()

  constructor() {
    super()
    this.load()
    // Keep several open tabs in sync instead of letting them overwrite each other
    window.addEventListener('storage', e => {
      if (e.key !== STORAGE_KEY || !e.newValue) return
      const activeId = this.activeId
      this.load()
      if (this.projects.some(p => p.id === activeId)) this.activeId = activeId
      this.resolution = undefined
      this.supportCache.clear()
      this.emit('projects')
    })
  }

  // ---- Persistence ----

  private load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) {
        const data = JSON.parse(raw) as Persisted
        this.projects = data.projects.filter(isProject)
        this.activeId = data.activeId
      } else {
        const legacy = localStorage.getItem(LEGACY_KEY)
        if (legacy) this.projects = migrateLegacy(legacy)
      }
    } catch (e) {
      console.warn('Could not read stored projects', e)
    }
    if (!this.projects.length) this.projects = [newProject()]
    if (!this.projects.some(p => p.id === this.activeId)) this.activeId = this.projects[0]!.id
  }

  private save() {
    const data: Persisted = { projects: this.projects, activeId: this.activeId }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
  }

  private emit(what: 'projects' | 'ui') {
    this.dispatchEvent(new CustomEvent('change', { detail: what }))
  }

  // ---- Projects ----

  get project(): Project {
    return this.projects.find(p => p.id === this.activeId) ?? this.projects[0]!
  }

  select(id: string) {
    if (id !== this.activeId) this.includeSyntax = undefined
    this.activeId = id
    this.save()
    this.emit('projects')
  }

  add(project = newProject(`Project ${this.projects.length + 1}`)) {
    this.projects.push(project)
    this.select(project.id)
    return project
  }

  update(changes: Partial<Omit<Project, 'id'>>) {
    Object.assign(this.project, changes)
    if ('query' in changes || 'features' in changes) this.supportCache.clear()
    this.save()
    this.emit('projects')
  }

  remove(id = this.activeId) {
    this.projects = this.projects.filter(p => p.id !== id)
    if (!this.projects.length) this.projects.push(newProject())
    this.select(this.projects[0]!.id)
  }

  /** Feature ids detected by the project's last audit (including dismissed ones) */
  audited(project = this.project): string[] {
    return project.audit?.findings.map(f => f.feature) ?? []
  }

  /** Features used by the project: added manually or detected by the audit, minus dismissed ones */
  inventory(project = this.project): string[] {
    const ignored = new Set(project.ignored ?? [])
    const ids = new Set([...project.features, ...this.audited(project).filter(id => !ignored.has(id))])
    return [...ids].filter(id => !this.db || id in this.db.features)
  }

  origin(featureId: string, project = this.project): Origin | undefined {
    const manual = project.features.includes(featureId)
    const audit = this.audited(project).includes(featureId) && !(project.ignored ?? []).includes(featureId)
    return manual && audit ? 'both' : manual ? 'manual' : audit ? 'audit' : undefined
  }

  /** Adds a feature to the inventory, or removes it (dismissing it if the audit detected it) */
  toggleFeature(featureId: string) {
    const p = this.project
    const detected = this.audited(p).includes(featureId)
    if (this.inventory().includes(featureId)) {
      this.update({
        features: p.features.filter(f => f !== featureId),
        ignored: detected ? [...new Set([...(p.ignored ?? []), featureId])] : p.ignored,
      })
    } else if (detected) {
      this.update({ ignored: (p.ignored ?? []).filter(f => f !== featureId) })
    } else {
      this.update({ features: [...p.features, featureId] })
    }
  }

  /** How the project copes with a feature where it is unsupported (from the audit, or marked manually) */
  mitigations(featureId: string, project = this.project): Mitigation[] {
    const found = project.audit?.findings.find(f => f.feature === featureId)?.mitigations ?? []
    const manual: Mitigation[] = (project.fallbacks ?? []).includes(featureId) ? [{ type: 'manual', detail: 'marked manually' }] : []
    if ((project.accepted ?? []).includes(featureId)) manual.push({ type: 'accepted', detail: 'accepted by the user' })
    return [...found, ...manual]
  }

  /** Whether the last audit found the feature, even if the user dismissed it */
  isDetected(featureId: string): boolean {
    return this.audited().includes(featureId)
  }

  decision(featureId: string): Decision {
    const p = this.project
    if (!this.origin(featureId)) return this.isDetected(featureId) ? 'unused' : 'auto'
    if (p.accepted?.includes(featureId)) return 'accepted'
    if (p.fallbacks?.includes(featureId)) return 'handled'
    return this.isDetected(featureId) ? 'auto' : 'used'
  }

  /** Whether the user said that the feature is fine where it is not supported */
  isAcknowledged(featureId: string): boolean {
    return ['handled', 'accepted'].includes(this.decision(featureId))
  }

  status(featureId: string): Status {
    const { verdict } = this.support(featureId)
    return ['unsupported', 'partial'].includes(verdict) && this.isAcknowledged(featureId) ? 'acknowledged' : verdict
  }

  /** Records what the user says about a feature, instead of any previous decision */
  decide(featureId: string, decision: Decision) {
    const p = this.project
    const detected = this.isDetected(featureId)
    const set = (list: string[] = [], on: boolean) => [...list.filter(f => f !== featureId), ...(on ? [featureId] : [])]
    const settled = decision === 'handled' || decision === 'accepted'
    this.update({
      features: set(p.features, decision === 'used' || (settled && (!detected || p.features.includes(featureId)))),
      ignored: set(p.ignored, decision === 'unused'),
      fallbacks: set(p.fallbacks, decision === 'handled'),
      accepted: set(p.accepted, decision === 'accepted'),
    })
  }

  setAudit(audit: AuditRecord | undefined) {
    this.update({ audit })
  }

  /** Replaces or merges projects from an exported JSON file */
  importProjects(json: string) {
    const data = JSON.parse(json)
    const list: unknown[] = Array.isArray(data) ? data : Array.isArray(data.projects) ? data.projects : [data]
    const imported = list.filter(isProject).map(cloneProject)
    if (!imported.length) throw new Error('No project found in this file')
    this.projects.push(...imported)
    this.select(imported[0]!.id)
    return imported.length
  }

  exportProjects(): string {
    return JSON.stringify({ projects: this.projects.map(({ id: _id, ...p }) => p) }, null, 2)
  }

  shareUrl(project = this.project): string {
    // The audit is too large for a URL: share the resulting inventory instead
    const payload = JSON.stringify({ name: project.name, query: project.query, features: this.inventory(project) })
    const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(payload)))
    return `${location.origin}${location.pathname}#share=${encodeURIComponent(encoded)}`
  }

  /** Imports a project from a share link hash, returns true if one was found */
  acceptShare(hash: string): boolean {
    const m = hash.match(/^#share=(.+)$/)
    if (!m) return false
    try {
      const bytes = Uint8Array.from(atob(decodeURIComponent(m[1]!)), c => c.charCodeAt(0))
      const p = JSON.parse(new TextDecoder().decode(bytes))
      if (!isProject(p)) return false
      const existing = this.projects.find(x => x.name === p.name && x.query === p.query)
      if (existing) {
        existing.features = [...new Set([...existing.features, ...p.features])]
        this.supportCache.clear()
        this.select(existing.id)
      } else {
        this.add(newProject(p.name, p.query, p.features))
      }
      return true
    } catch {
      return false
    }
  }

  // ---- Support ----

  get targets(): Resolution {
    const query = this.project.query
    if (this.resolution?.query !== query) this.resolution = { query, result: resolveQuery(query) }
    return this.resolution.result
  }

  support(featureId: string): FeatureSupport {
    let s = this.supportCache.get(featureId)
    if (!s) {
      s = featureSupport(this.db, featureId, this.targets.targets)
      this.supportCache.set(featureId, s)
    }
    return s
  }

  /** Count JS syntax features in the reality check (undefined: automatic) */
  includeSyntax?: boolean

  setIncludeSyntax(on: boolean | undefined) {
    this.includeSyntax = on
    this.emit('projects')
  }

  /** Features taken into account to check the code against the targets */
  checkedFeatures(): { ids: string[]; syntaxSkipped: string[] } {
    const audit = this.project.audit
    const inventory = this.inventory()
    const transpiled = !!audit?.tooling.transpilers.length
    if (!audit || (this.includeSyntax ?? !transpiled)) return { ids: inventory, syntaxSkipped: [] }
    // Most bundlers leave the syntax of dependencies as published
    const inDependencies = (f: Finding) => !!f.packages && !audit.tooling.dependencyTranspilers?.length
    const syntax = new Set(audit.findings.filter(f => f.kind === 'syntax' && (this.includeSyntax === false || !inDependencies(f))).map(f => f.feature))
    // A feature also added manually is always checked
    const skipped = inventory.filter(id => syntax.has(id) && this.origin(id) === 'audit')
    return { ids: inventory.filter(id => !skipped.includes(id)), syntaxSkipped: skipped }
  }

  private realityCache?: { key: string; result: Reality }

  /** Where the project's code works, compared with its targets */
  get reality(): Reality {
    const { ids } = this.checkedFeatures()
    const acknowledged = ids.filter(id => this.isAcknowledged(id))
    const mitigated = ids.filter(id => this.mitigations(id).length)
    const prefixerUsed = !!this.project.audit?.tooling.prefixers.length
    const key = JSON.stringify([this.project.query, ids, mitigated, acknowledged, prefixerUsed])
    if (this.realityCache?.key !== key) this.realityCache = { key, result: computeReality(this.db, ids, this.targets.targets, prefixerUsed, new Set(mitigated), new Set(acknowledged)) }
    return this.realityCache.result
  }

  // ---- UI ----

  setUi(changes: Partial<UiState>) {
    Object.assign(this.ui, changes)
    this.emit('ui')
  }
}

export const store = new Store()
