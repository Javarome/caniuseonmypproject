import type { Manifest, ModuleInfo } from './modules'
import type { FileScan } from './scan'

/**
 * Cache of dependency scans. A published version of a package never changes, so what its files need is computed once
 * and reused by all audits, until the detection rules change.
 */

export interface CachedModule {
  info: ModuleInfo
  scan: FileScan
}

export interface PackageRecord {
  /** "name@version" */
  id: string
  /** Fingerprint of the rules `modules` was computed with */
  rules: string
  manifest: Manifest
  /** Paths of the package, with their size */
  files: Map<string, number>
  /** Scanned files only: which ones are needed depends on what each project imports */
  modules: Map<string, CachedModule>
  /** Last use (ms) */
  used: number
}

export interface ScanCache {
  get(id: string): Promise<PackageRecord | undefined>
  put(records: PackageRecord[]): Promise<void>
}

const DB_NAME = 'caniuseonmyproject'
const STORE = 'packages'
const MAX_AGE = 90 * 24 * 3600 * 1000

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

/** Cache in the browser's IndexedDB; undefined if it is not available (private browsing…) */
export async function browserCache(): Promise<ScanCache | undefined> {
  try {
    const open = indexedDB.open(DB_NAME, 1)
    open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: 'id' }).createIndex('used', 'used')
    const db = await done(open)
    return {
      get: id => done<PackageRecord | undefined>(db.transaction(STORE).objectStore(STORE).get(id)),
      put: records =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(STORE, 'readwrite')
          tx.oncomplete = () => resolve()
          tx.onerror = tx.onabort = () => reject(tx.error)
          const store = tx.objectStore(STORE)
          for (const r of records) store.put(r)
          const old = store.index('used').openCursor(IDBKeyRange.upperBound(Date.now() - MAX_AGE))
          old.onsuccess = () => {
            old.result?.delete()
            old.result?.continue()
          }
        }),
    }
  } catch (e) {
    console.warn('Dependency scans will not be cached', e)
    return undefined
  }
}
