import { EXCLUDED_DIR, extensionOf, isScannable } from './scan'
import type { AuditSource } from './sources'

declare global {
  interface Window {
    /** Chromium only */
    showDirectoryPicker?(options?: { id?: string; mode?: 'read' | 'readwrite' }): Promise<FileSystemDirectoryHandle>
  }
}

/** Files read to know the project rather than scanned */
const CONFIG = /^(package\.json|\.browserslistrc|\.npmrc|\.gitignore|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock)$/

async function subfolder(root: FileSystemDirectoryHandle, path: string): Promise<FileSystemDirectoryHandle | undefined> {
  let dir = root
  try {
    for (const name of path.split('/').filter(Boolean)) dir = await dir.getDirectoryHandle(name)
    return dir
  } catch {
    return undefined
  }
}

/**
 * Folder opened with showDirectoryPicker(). Unlike <input webkitdirectory>, the browser does not list everything first:
 * folders that are never scanned are not even opened, and node_modules only for the packages that are needed.
 */
export async function folderSource(root: FileSystemDirectoryHandle, onProgress: (files: number) => void = () => {}): Promise<AuditSource> {
  const handles = new Map<string, FileSystemFileHandle>()
  const sizes = new Map<string, number>()

  const list = async (dir: FileSystemDirectoryHandle, prefix: string, into: Map<string, number>, opens: (path: string) => boolean, keeps: (path: string, name: string) => boolean) => {
    const pending: Promise<void>[] = []
    for await (const entry of dir.values()) {
      const path = `${prefix}${entry.name}`
      if (entry.kind === 'directory') {
        if (opens(`${path}/`)) pending.push(list(entry as FileSystemDirectoryHandle, `${path}/`, into, opens, keeps))
      } else if (keeps(path, entry.name)) {
        const handle = entry as FileSystemFileHandle
        handles.set(path, handle)
        pending.push(
          handle.getFile().then(
            file => {
              into.set(path, file.size)
              if (into === sizes && into.size % 100 === 0) onProgress(into.size)
            },
            // Deleted meanwhile, or not readable
            () => {},
          ),
        )
      }
    }
    await Promise.all(pending)
  }

  await list(root, '', sizes, path => !EXCLUDED_DIR.test(path), (path, name) => isScannable(path) || CONFIG.test(name))
  return {
    label: root.name || 'local folder',
    files: [...sizes].map(([path, size]) => ({ path, size })).sort((a, b) => (a.path < b.path ? -1 : 1)),
    async read(path) {
      const handle = handles.get(path)
      if (!handle) throw new Error(`Could not read ${path}`)
      return (await handle.getFile()).text()
    },
    async packageFiles(path) {
      const dir = await subfolder(root, path)
      if (!dir) return undefined
      const files = new Map<string, number>()
      await list(dir, `${path}/`, files, p => !p.endsWith('/node_modules/'), p => !/\.(map|md|d\.[cm]?ts)$/.test(p) && extensionOf(p) !== '')
      if (!files.has(`${path}/package.json`)) return undefined
      return new Map([...files].map(([p, size]) => [p.slice(path.length + 1), size]))
    },
  }
}
