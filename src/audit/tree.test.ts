import { describe, expect, it } from 'vitest'
import { descendants, nestPackages, type PackageNode } from './tree'

type Item = { id: string; usedBy?: string[] }
const show = (nodes: PackageNode<Item>[]): unknown[] => nodes.map(n => (n.children.length ? [n.item.id, show(n.children)] : n.item.id))

describe('package tree', () => {
  it('nests packages used by a single other one, at any depth', () => {
    const tree = nestPackages<Item>([{ id: 'c', usedBy: ['b'] }, { id: 'a' }, { id: 'b', usedBy: ['a'] }])
    expect(show(tree)).toEqual([['a', [['b', ['c']]]]])
    expect(descendants(tree[0]!).map(i => i.id)).toEqual(['b', 'c'])
  })
  it('keeps shared packages, and those of unlisted ones, at the top', () => {
    expect(show(nestPackages<Item>([{ id: 'a' }, { id: 'b' }, { id: 'shared', usedBy: ['a', 'b'] }, { id: 'x', usedBy: ['gone'] }, { id: 'old' }]))).toEqual(['a', 'b', 'shared', 'x', 'old'])
  })
  it('never loses packages that only use each other', () => {
    expect(show(nestPackages<Item>([{ id: 'a', usedBy: ['b'] }, { id: 'b', usedBy: ['a'] }, { id: 'c', usedBy: ['a'] }]))).toEqual([['a', ['c']], 'b'])
  })
})
