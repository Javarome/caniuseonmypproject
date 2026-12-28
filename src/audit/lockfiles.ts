/** Reads the exact dependency versions from npm, Yarn and pnpm lockfiles */

/** A package as locked: its real name (aliases resolved), version, and whether it comes from the public npm registry */
export interface Locked {
  name: string
  version: string
  isPublic: boolean
  /** Install path, e.g. "node_modules/a/node_modules/b" (npm only) */
  path?: string
}

/** Who asks for a dependency: the project (or one of its workspaces), or an installed package */
export interface Requester {
  /** Folder of the workspace, or install path of the package if known */
  path?: string
  /** "name@version" of the package, undefined for the project itself */
  id?: string
}

export interface Lockfile {
  file: string
  find(name: string, range: string | undefined, from: Requester): Locked | undefined
  /** All the locked versions of each package, by real name */
  versions(): Map<string, Set<string>>
}

function versionsOf(packages: Iterable<{ name: string; version: string } | undefined>): Map<string, Set<string>> {
  const versions = new Map<string, Set<string>>()
  for (const p of packages) if (p) versions.set(p.name, (versions.get(p.name) ?? new Set()).add(p.version))
  return versions
}

export const LOCKFILES = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock']

const PUBLIC_REGISTRY = /^https?:\/\/(registry\.npmjs\.org|registry\.yarnpkg\.com|registry\.npmmirror\.com)(\/|$)/
export const isPublicRegistry = (url: string) => PUBLIC_REGISTRY.test(url)

const dirOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')
const join = (dir: string, path: string) => (dir && path ? `${dir}/${path}` : dir || path)

/** Install paths where Node.js looks for a package, closest first */
export function installPaths(from: string, name: string): string[] {
  const parts = from ? from.split('/') : []
  const paths: string[] = []
  for (let n = parts.length; n >= 0; n--) {
    if (n && parts[n - 1] === 'node_modules') continue
    paths.push([...parts.slice(0, n), 'node_modules', name].join('/'))
  }
  return paths
}

/** Splits "@scope/name@1.2.3" into its name and version */
export function splitId(id: string): { name: string; version: string } | undefined {
  const at = id.indexOf('@', 1)
  return at > 0 ? { name: id.slice(0, at), version: id.slice(at + 1) } : undefined
}

interface NpmEntry {
  version?: string
  resolved?: string
  name?: string
  link?: boolean
  dependencies?: Record<string, NpmEntry>
}

function npmLock(file: string, content: string): Lockfile {
  const json = JSON.parse(content) as { packages?: Record<string, NpmEntry>; dependencies?: Record<string, NpmEntry> }
  const root = dirOf(file)
  const byPath = new Map<string, NpmEntry>()
  if (json.packages) {
    for (const [path, entry] of Object.entries(json.packages)) byPath.set(join(root, path), entry)
  } else {
    // lockfileVersion 1: nested dependencies
    const add = (deps: Record<string, NpmEntry> | undefined, base: string) => {
      for (const [name, entry] of Object.entries(deps ?? {})) {
        const path = join(base, `node_modules/${name}`)
        byPath.set(path, entry)
        add(entry.dependencies, path)
      }
    }
    add(json.dependencies, root)
  }
  return {
    file,
    find(name, _range, from) {
      if (from.path === undefined) return undefined
      for (const path of installPaths(from.path, name)) {
        const entry = byPath.get(path)
        if (!entry?.version || entry.link) continue
        return { name: entry.name ?? name, version: entry.version, isPublic: !entry.resolved || isPublicRegistry(entry.resolved), path }
      }
      return undefined
    },
    versions: () =>
      versionsOf(
        [...byPath].map(([path, e]) => (e.version && !e.link && path.includes('node_modules/') ? { name: e.name ?? path.slice(path.lastIndexOf('node_modules/') + 13), version: e.version } : undefined)),
      ),
  }
}

/** Real name and range of an aliased range ("npm:other@^1") */
export function parseAlias(name: string, range: string): { name: string; range: string } {
  if (!range.startsWith('npm:')) return { name, range }
  const target = range.slice(4)
  const split = splitId(target)
  if (split) return { name: split.name, range: split.version }
  // Yarn Berry writes plain ranges as "npm:^1.0.0"
  return /^[@a-z]/i.test(target) ? { name: target, range: '*' } : { name, range: target }
}

function yarnLock(file: string, content: string): Lockfile {
  const byKey = new Map<string, { version: string; isPublic: boolean }>()
  for (const block of content.split(/\n(?=\S)/)) {
    const header = block.match(/^([^#\s].*):\s*$/m)?.[1]
    const version = block.match(/^ {2}version:?\s+"?([^"\s]+)"?/m)?.[1]
    if (!header || !version) continue
    const resolved = block.match(/^ {2}resolved\s+"([^"]+)"/m)?.[1]
    const isPublic = !resolved || isPublicRegistry(resolved)
    for (const key of header.replaceAll('"', '').split(/,\s*/)) byKey.set(key.replace('@npm:', '@'), { version, isPublic })
  }
  return {
    file,
    find(name, range) {
      if (range === undefined) return undefined
      const found = byKey.get(`${name}@${range.replace(/^npm:/, '')}`)
      return found && { name: parseAlias(name, range).name, ...found }
    },
    versions: () =>
      versionsOf(
        [...byKey].map(([key, { version }]) => {
          const id = splitId(key)
          return id && { name: parseAlias(id.name, `npm:${id.version}`).name, version }
        }),
      ),
  }
}

type YamlMap = { [key: string]: YamlMap | string }

/** Minimal parser for the YAML subset of pnpm lockfiles: nested maps of scalars (lists are skipped) */
export function parseYamlMaps(content: string): YamlMap {
  const root: YamlMap = {}
  const stack: { indent: number; map: YamlMap }[] = [{ indent: -1, map: root }]
  for (const line of content.split('\n')) {
    const m = line.match(/^( *)('(?:[^']|'')*'|"[^"]*"|[^\s#'"-][^:]*(?::(?!\s|$)[^:]*)*):(?:\s+(.*?))?\s*$/)
    if (!m) continue
    const indent = m[1]!.length
    while (stack.at(-1)!.indent >= indent) stack.pop()
    const key = m[2]!.replace(/^(['"])(.*)\1$/, '$2')
    const parent = stack.at(-1)!.map
    if (m[3]) parent[key] = m[3].replace(/^(['"])(.*)\1$/, '$2')
    else stack.push({ indent, map: (parent[key] = {}) })
  }
  return root
}

function pnpmLock(file: string, content: string): Lockfile {
  const yaml = parseYamlMaps(content)
  const map = (v: YamlMap | string | undefined): YamlMap => (typeof v === 'object' ? v : {})
  const root = dirOf(file)
  /** "1.2.3(react@18.0.0)" → "1.2.3", "/a@1.2.3" → "a@1.2.3" */
  const clean = (v: string) => v.replace(/\(.*$/, '').replace(/^\//, '')
  const dependenciesOf = (entry: YamlMap): YamlMap => ({ ...map(entry.optionalDependencies), ...map(entry.devDependencies), ...map(entry.dependencies) })
  const importers = new Map<string, YamlMap>([[root, dependenciesOf(yaml)]])
  for (const [dir, entry] of Object.entries(map(yaml.importers))) importers.set(dir === '.' ? root : join(root, dir), dependenciesOf(map(entry)))
  const packages = new Map<string, YamlMap>()
  for (const [id, entry] of [...Object.entries(map(yaml.packages)), ...Object.entries(map(yaml.snapshots))]) {
    packages.set(clean(id), { ...packages.get(clean(id)), ...dependenciesOf(map(entry)) })
  }
  return {
    file,
    find(name, _range, from) {
      const deps = from.id ? packages.get(from.id) : importers.get(from.path ?? root)
      const value = deps?.[name]
      const raw = typeof value === 'object' ? value.version : value
      if (typeof raw !== 'string' || /^(link|file|workspace):/.test(raw)) return undefined
      const locked = clean(raw)
      const found = /^\d/.test(locked) ? { name, version: locked } : splitId(locked)
      return found && /^\d/.test(found.version) ? { ...found, isPublic: true } : undefined
    },
    versions: () =>
      versionsOf(
        [...packages.keys()].map(id => {
          // Older lockfiles separate the version with a slash
          const old = id.match(/^((?:@[^/]+\/)?[^/@]+)\/(\d[^/_]*)/)
          return old ? { name: old[1]!, version: old[2]! } : splitId(id)
        }),
      ),
  }
}

/** Parses a lockfile; undefined if it is not usable */
export function parseLockfile(file: string, content: string): Lockfile | undefined {
  try {
    if (file.endsWith('.json')) return npmLock(file, content)
    if (file.endsWith('.yaml')) return pnpmLock(file, content)
    return yarnLock(file, content)
  } catch (e) {
    console.warn(`Could not read ${file}`, e)
    return undefined
  }
}
