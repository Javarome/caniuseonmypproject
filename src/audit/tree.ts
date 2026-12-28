/** A package, with the packages that only it uses */
export interface PackageNode<T> {
  item: T
  children: PackageNode<T>[]
}

/**
 * Nests each package used by a single other listed package under that one.
 * The others (imported by the project, shared, or used by a package that is not listed) stay at the top.
 */
export function nestPackages<T extends { id: string; usedBy?: string[] }>(items: T[]): PackageNode<T>[] {
  const nodes = new Map(items.map(item => [item.id, { item, children: [] } as PackageNode<T>]))
  const parentOf = (id: string) => {
    const users = nodes.get(id)?.item.usedBy
    return users?.length === 1 && nodes.has(users[0]!) ? users[0] : undefined
  }
  const inCycle = (id: string) => {
    const seen = new Set<string>()
    let parent = parentOf(id)
    while (parent && parent !== id && !seen.has(parent)) {
      seen.add(parent)
      parent = parentOf(parent)
    }
    return parent === id
  }
  const roots: PackageNode<T>[] = []
  for (const [id, node] of nodes) {
    const parent = inCycle(id) ? undefined : parentOf(id)
    ;(parent ? nodes.get(parent)!.children : roots).push(node)
  }
  return roots
}

/** The packages nested under a node, at any depth */
export function descendants<T>(node: PackageNode<T>): T[] {
  return node.children.flatMap(c => [c.item, ...descendants(c)])
}
