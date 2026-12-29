import type { DependenciesReport } from '../audit/dependencies'
import type { FileGroup } from '../audit/filter'
import type { Suggestion } from '../audit/suggest'
import type { Finding, Tooling } from '../audit/scan'

/** Compact caniuse data as produced by scripts/build-data.mjs */
export interface Agent {
  name: string
  abbr: string
  type: 'desktop' | 'mobile'
  /** Ordered from oldest to newest (including future releases) */
  versions: string[]
  /** Global usage share (%) for each version */
  usage: number[]
  /** Release timestamp (s) for each version, null if unreleased */
  released: (number | null)[]
}

/** [versionIndex, flags] — flags apply from this index until the next run */
export type SupportRun = [number, string]

export interface FeatureData {
  title: string
  description: string
  spec: string
  status: string
  categories: string[]
  keywords: string
  links: { url: string; title: string }[]
  notes: string
  notesByNum: Record<string, string>
  parent?: string
  stats: Record<string, SupportRun[]>
  /** Where the feature comes from */
  source: 'caniuse' | 'web-features'
  /** Baseline status (web-features only) */
  baseline?: { status: 'high' | 'low' | false; lowDate?: string; highDate?: string }
  /** MDN browser-compat-data keys of the feature (web-features only) */
  compat?: string[]
  /** Those of `compat` that all browsers have supported for long: using them does not require the rest of the feature */
  oldKeys?: string[]
  /** Like `compat`, for caniuse features: from the web-features they match */
  bcd?: string[]
}

export interface CaniuseDb {
  updated: number
  /** Data sources and versions, e.g. "caniuse-db@1.0.30001829" */
  sources: string[]
  statuses: Record<string, string>
  agents: Record<string, Agent>
  features: Record<string, FeatureData>
  /**
   * Number of web-features (including those covered by caniuse) owning each API/JS member or event name,
   * used to tell distinctive names (e.g. "showPopover") from ambiguous ones (e.g. "includes")
   */
  memberOwners?: Record<string, number>
}

/** A browser version targeted by a project, e.g. { agent: 'safari', version: '17.4' } */
export interface Target {
  agent: string
  version: string
}

export interface Project {
  id: string
  name: string
  /** Browserslist query defining what the project must support */
  query: string
  /** caniuse feature ids added manually to the project's inventory */
  features: string[]
  /** Feature ids detected by the audit but dismissed (false positives) */
  ignored?: string[]
  /** Feature ids the code provides a fallback for (marked manually) */
  fallbacks?: string[]
  /** Feature ids known not to work on some targets, which the user accepts */
  accepted?: string[]
  /** Files the audit must not scan, in the .gitignore syntax */
  exclude?: string
  /** Last audit of the project's code */
  audit?: AuditRecord
}

export interface AuditRecord {
  /** Repository URL or local folder name */
  source: string
  /** Base URL to link files (GitHub blob URL), if any */
  blobUrl?: string
  /** Commit audited, for a GitHub repository */
  commit?: string
  /** Timestamp (ms) */
  date: number
  /** DETECTION_VERSION it was made with (absent for older audits) */
  detection?: number
  filesScanned: number
  /** Files not scanned because of the file count limit */
  skipped: number
  /** Files left out by the project's exclusions */
  excluded?: number
  /** Largest groups of files, when some were skipped */
  largest?: FileGroup[]
  /** What the audit found to be probably not for browsers */
  suggestions?: Suggestion[]
  /** The GitHub file tree was truncated (very large repository) */
  truncated?: boolean
  /** Browserslist query found in the audited code */
  declaredQuery?: string
  declaredQueryFile?: string
  tooling: Tooling
  /** Audit of the runtime dependencies (absent when disabled, or for older audits) */
  dependencies?: DependenciesReport
  findings: Finding[]
}
