import { describe, expect, it } from 'vitest'
import { isNodeOnly, recount, remaining, suggestFromPaths, suggestNodeFiles } from './suggest'
import { excludeFilter } from './filter'
import { runAudit } from './sources'

const patterns = (list: { patterns: string[] }[]) => list.map(s => s.patterns)

describe('exclusion suggestions', () => {
  it('finds saved pages, Git ignored, compiled and side files', () => {
    expect(patterns(suggestFromPaths(['a/Page_files/x.js', 'b.js'], ['a/Page_files/x.js', 'a/Page.htm', 'b.js']))).toEqual([['*_files/']])
    expect(suggestFromPaths(['my_files/x.js', 'b.js'])).toEqual([])
    expect(patterns(suggestFromPaths(['gen/x.js', 'b.js'], undefined, '# c\n/gen/\n!x\nnode_modules\n*.log'))).toEqual([['/gen/']])
    const ts = ['a', 'b', 'c'].flatMap(n => [`${n}.ts`, `${n}.js`])
    expect(suggestFromPaths(ts)).toMatchObject([{ patterns: ['*.js'], count: 3 }])
    expect(patterns(suggestFromPaths(['pkg/examples/x.js', 'a.js', 'b.js']))).toEqual([['/pkg/examples/']])
    expect(suggestFromPaths(['docs/x.js', 'docs/y.js', 'a.js'])).toEqual([])
  })
  it('tells code for Node.js from code for both', () => {
    expect(isNodeOnly([{ specifier: 'node:fs', via: 'import' }])).toBe(true)
    expect(isNodeOnly([{ specifier: 'fs', via: 'require' }])).toBe(false)
    expect(isNodeOnly([{ specifier: 'fs', via: 'require' }, { specifier: 'net', via: 'require' }])).toBe(true)
    expect(isNodeOnly([{ specifier: 'path', via: 'import' }, { specifier: './fs', via: 'import' }])).toBe(false)
  })
  it('groups Node.js files by folder', () => {
    const list = suggestNodeFiles(['build/a.ts', 'build/x/b.ts', 'src/[c].ts'], ['build/a.ts', 'build/x/b.ts', 'src/[c].ts', 'src/d.ts', 'src/e.ts'])
    expect(patterns(list)).toEqual([['/build/'], ['/src/[c].ts']])
    expect(excludeFilter('/src/[c].ts')('src/[c].ts')).toBe(true)
    expect(remaining(list, '/build/\n*.css')).toHaveLength(1)
  })
  it('counts again what is left', () => {
    const list = suggestNodeFiles(['build/a.ts', 'build/b.ts', 'c.ts'], ['build/a.ts', 'build/b.ts', 'c.ts'])
    expect(recount(list, ['build/a.ts', 'd.ts'])).toMatchObject([{ patterns: ['/build/'], count: 1 }])
  })
  it('comes with audits', async () => {
    const files: Record<string, string> = {
      'package.json': '{"dependencies":{"srv":"1","ui":"1"}}',
      'gen.ts': "import { readFile } from 'node:fs/promises'",
      'a.ts': "import 'srv'\nimport 'ui'",
      'node_modules/srv/package.json': '{"name":"srv","version":"1.0.0","main":"i.js","dependencies":{"low":"1"}}',
      'node_modules/srv/i.js': "import 'fs'; import 'low'",
      'node_modules/low/package.json': '{"name":"low","version":"1.0.0","main":"i.js"}',
      'node_modules/low/i.js': "import 'net'",
      'node_modules/ui/package.json': '{"name":"ui","version":"1.0.0","main":"i.js","browser":{"fs":false}}',
      'node_modules/ui/i.js': "import 'fs'",
    }
    const source = { label: 'x', files: Object.keys(files).map(path => ({ path, size: 9 })), read: async (p: string) => files[p]! }
    const { suggestions } = await runAudit(source, () => {}, [], { dependencies: true })
    expect(patterns(suggestions)).toEqual([['/gen.ts'], ['node_modules/srv/']])
  })
})
