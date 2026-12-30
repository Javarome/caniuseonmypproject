import { afterEach, describe, expect, it, vi } from 'vitest'
import { testDb } from '../test-db'
import type { CaniuseDb } from '../data/types'
import { computeReality, compareTargets } from './reality'
import { RULES } from './rules'
import { DETECTION_VERSION, detectTooling, isScannable, Scanner, stripComments, selectOccurrences } from './scan'
import { codeFirst, excludeFilter, excludePackageFilter, largestGroups } from './filter'
import { checkRepo, isDetectionOutdated } from './freshness'
import type { AuditRecord } from '../data/types'
import { parseGitHubUrl, runAudit, selectFiles } from './sources'
import { folderSource } from './folder'
import { rulesFromDb } from './bcd-rules'

const db: CaniuseDb = testDb()

const scan = (files: Record<string, string>, deps: string[] = []) => {
  const s = new Scanner()
  for (const [path, content] of Object.entries(files)) s.scan(path, content)
  return Object.fromEntries(s.results(deps).map(f => [f.feature, f]))
}

describe('rules', () => {
  it('only reference existing caniuse features', () => {
    expect(RULES.map(r => r.feature).filter(id => !db.features[id])).toEqual([])
  })
})

describe('lines of uses', () => {
  const linesOf = (path: string, content: string, feature: string) => {
    const s = new Scanner(rulesFromDb(db))
    s.scan(path, content)
    return s.results([]).find(f => f.feature === feature)?.occurrences.map(o => [o.line, o.snippet])
  }
  it('are those of the attribute, not of its tag', () => {
    expect(linesOf('a.mjs', 'const t = `<input id="input"\n  autocomplete="off" autocapitalize="off"\n  spellcheck="false">`', 'wf-autocapitalize'))
      .toEqual([[2, 'autocomplete="off" autocapitalize="off"']])
  })
  it('are those of the tag for an element', () => {
    expect(linesOf('a.html', '<p>\n<dialog\n  id="a"></dialog>', 'dialog')).toEqual([[2, '<dialog']])
  })
})

describe('polyfills', () => {
  it('only reference existing features', async () => {
    const { POLYFILL_PACKAGES } = await import('./mitigations')
    expect(Object.values(POLYFILL_PACKAGES).flat().filter(id => !db.features[id])).toEqual([])
  })
})

describe('rules generated from MDN data', () => {
  const scanWith = (files: Record<string, string>) => {
    const s = new Scanner(rulesFromDb(db))
    for (const [path, content] of Object.entries(files)) s.scan(path, content)
    return Object.fromEntries(s.results().map(f => [f.feature, f]))
  }
  it('detects CSS, JS and HTML features missing from caniuse', () => {
    const found = scanWith({
      'a.css': '.a { color: color-mix(in srgb, red, blue); field-sizing: content; }',
      'b.ts': 'const c = structuredClone(x)\nconst s = arr.toSorted()\nel.showPopover()',
      'c.html': '<main inert></main><dialog closedby="any"></dialog>',
    })
    for (const id of ['wf-color-mix', 'wf-field-sizing', 'wf-structured-clone', 'wf-array-by-copy', 'wf-popover', 'wf-inert', 'wf-dialog-closedby']) {
      expect(found[id], id).toBeTruthy()
    }
  })
  it('avoids false positives from generic names, CSS selectors and attribute values', () => {
    const found = scanWith({
      'a.ts': [
        "store.addEventListener('change', f)",
        'list.includes(x)',
        'p.finally(done)',
        'scanner.results(deps)',
        'e.newValue',
        'URL.createObjectURL(blob)',
        'const css = `td.actions { gap: 0 } .summary { color: red } .layout { display: grid }`',
      ].join('\n'),
      'b.html': '<meta name="description" content="this is a test">',
    })
    expect(Object.keys(found).filter(id => id.startsWith('wf-'))).toEqual([])
  })
  it('does not mistake declarations for selectors', () => {
    expect(Object.keys(scanWith({ 'a.css': '.a { float:right; }' })).filter(id => id.startsWith('wf-'))).toEqual([])
  })
  it('tells standard features from what libraries and preprocessors name the same way', () => {
    const wf = (files: Record<string, string>) => Object.keys(scanWith(files)).filter(id => id.startsWith('wf-'))
    expect(wf({ 'a.js': 'const C = React.createContext(null)\nmap.getBounds()\nview.getViewport(x)\nuse(field.initialValue)\nconst t0_2 = t0_1', 'a.scss': '@mixin a { color: red }', 'a.css': '.a { @apply border; clip: rect(0,0,0,0) }' }).filter(id => id !== 'wf-clip')).toEqual([])
    expect(wf({ 'a.js': 'const n = 1_000' })).toEqual(['wf-numeric-separators'])
    expect(wf({ 'a.css': '.a { @apply --m }' })).toEqual(['wf-mixin'])
  })
  it('ignores what all browsers have long supported, even in features they do not fully support', () => {
    const found = scanWith({ 'a.html': '<table bgcolor="#330000" border="5" width="777"><tr><td bgcolor="red"></td></tr></table>', 'a.css': '.a { filter: alpha(opacity=50) } .b { color: red }' })
    expect(Object.keys(found).filter(id => id.startsWith('wf-'))).toEqual([])
    expect(scanWith({ 'a.css': '.a { color: alpha(from red / 50%) }' })['wf-alpha']).toBeTruthy()
  })
  it('keeps where features are, showing as many files as possible', () => {
    const at = (file: string, line: number, pkg?: string) => ({ file, line, snippet: '', package: pkg })
    const all = [at('a', 1), at('a', 2), at('a', 3), at('b', 1), at('p/x', 1, 'p'), at('p/y', 1, 'p'), at('q/x', 1, 'q')]
    expect(selectOccurrences(all, 3, 2).map(o => `${o.file}:${o.line}`)).toEqual(['a:1', 'a:2', 'b:1', 'p/x:1', 'q/x:1'])
    expect(selectOccurrences(all)).toEqual(all)
  })
  it('tells API members from the methods of the code that have the same name', () => {
    const wf = (files: Record<string, string>) => Object.keys(scanWith(files)).filter(id => id.startsWith('wf-'))
    // Own members, wherever they are defined
    expect(wf({ 'a.js': 'class A { b() { return this.getPose(0) } }' })).toEqual([])
    expect(wf({ 'a.js': 'class A { getSize(t) { return t } }', 'b.js': 'const s = map.getSize()' })).toEqual([])
    expect(wf({ 'a.js': 'const A = { isValid: function () {} }\nif (!a.isValid()) b()' })).toEqual([])
    // Nothing else tells about WebXR
    expect(wf({ 'a.js': 'const s = shadow.requestReferenceSpace(x)' })).toEqual([])
    expect(wf({ 'a.js': 'const s = await session.requestReferenceSpace("local")\nsession.updateRenderState(s)' })).toEqual(['wf-webxr-device'])
    expect(wf({ 'a.js': '/** @type {XRFrame} */ let f\nlet x = XRHand\nconst p = frame.getJointPose(j)' })).toEqual(['wf-webxr-hand-input'])
    // Elements are used without naming their API
    expect(wf({ 'a.js': 'menu.showPopover()' })).toEqual(['wf-popover'])
    expect(wf({ 'a.js': 'class A extends HTMLElement { open() { this.showPopover() } }' })).toEqual(['wf-popover'])
    expect(wf({ 'a.js': 'class A { showPopover() {} open() { this.showPopover() } }' })).toEqual([])
    expect(wf({ 'a.js': 'const r = response.body.getReader()' })).toEqual(['wf-streams'])
  })
  it('knows the methods defined by other audited code', () => {
    const s = new Scanner(rulesFromDb(db))
    s.scan('a.js', 'const d = w.requestSession("x")\nw.updateRenderState()')
    expect(s.results([], [], new Set(['updateRenderState', 'requestSession']))).toEqual([])
  })
  it('tells the API recognized, and that its members are checked before use', () => {
    const use = 'canvas.requestPaint()\nconst size = canvas.getElementImageDefaultSize(image)'
    const found = scanWith({ 'a.js': use })['wf-canvas-html']!
    expect(found.occurrences.map(o => o.api)).toEqual(expect.arrayContaining(['HTMLCanvasElement.requestPaint', 'HTMLCanvasElement.getElementImageDefaultSize']))
    expect(found.mitigations).toBeUndefined()
    for (const check of ["if (typeof gl.texElementSubImage2D === 'function') {}", "if ('requestPaint' in canvas) {}", 'if (canvas.requestPaint) {}', 'canvas.requestPaint?.()']) {
      const checked = scanWith({ 'a.js': `${check}\n${use}` })['wf-canvas-html']!
      expect([check, checked.mitigations?.[0]?.type]).toEqual([check, 'guard'])
    }
    // Checking a part of an API does not tell that the rest is
    const observer = scanWith({ 'a.js': 'new ResizeObserver(([entry]) => { if (entry.devicePixelContentBoxSize) use(entry.devicePixelContentBoxSize) })' })
    expect(Object.values(observer).filter(f => /resize/.test(f.feature) && f.mitigations)).toEqual([])
  })
  it('sees the usual ways to check an API before using it', () => {
    const use = 'list.moveBefore(a, b)'
    const guardOf = (code: string) => scanWith({ 'a.ts': code })['wf-move-before']!.mitigations?.map(m => m.detail)
    for (const [code, detail] of [
      [`if (typeof list.moveBefore === "function" && a.isConnected) ${use}`, 'typeof list.moveBefore'],
      [`if (a.isConnected && list.moveBefore) ${use}`, 'list.moveBefore'],
      [`list.moveBefore ? ${use} : list.insertBefore(a, b)`, 'list.moveBefore'],
      [`if (list.moveBefore !== undefined) ${use}`, 'list.moveBefore'],
      [`const ok = !!list.moveBefore\nif (ok) ${use}`, 'list.moveBefore'],
      [`if (typeof (list as any).moveBefore === 'function') ${use}`, 'typeof (list as any).moveBefore'],
      [`"function"==typeof e.moveBefore?e.moveBefore(t,n):e.insertBefore(t,n)`, 'typeof e.moveBefore'],
      [`if ((list as any).moveBefore) ${use}`, '(list as any).moveBefore'],
      [`if (Reflect.has(list, 'moveBefore')) ${use}`, "Reflect.has(list, 'moveBefore')"],
      [`if ('moveBefore' in Element.prototype) ${use}`, "'moveBefore' in Element.prototype"],
    ]) expect([code, guardOf(code!)]).toEqual([code, [detail]])
    for (const code of [use, `if (${use}) x()`, `const r = a ? ${use} : c`, `if (names.has('moveBefore')) ${use}`]) expect([code, guardOf(code)]).toEqual([code, undefined])
    const vt = (code: string) => scanWith({ 'a.ts': code })['view-transitions']!.mitigations
    expect(vt('if (!document.startViewTransition) f()\nelse document.startViewTransition(f)')?.[0]?.type).toBe('guard')
    expect(vt('document.startViewTransition(f)')).toBeUndefined()
    // navigator.scheduling?.isInputPending, once compiled
    for (const code of [
      '(_a = navigator.scheduling) === null || _a === void 0 ? void 0 : _a.isInputPending',
      '(_a = navigator.scheduling) != null && _a.isInputPending',
      'null===(e=navigator.scheduling)||void 0===e?void 0:e.isInputPending',
      '(e=navigator.scheduling)?.isInputPending',
      'null!=navigator.scheduling&&navigator.scheduling.isInputPending()',
    ]) expect([code, scanWith({ 'a.js': code })['wf-is-input-pending']!.mitigations?.map(m => m.detail)]).toEqual([code, ['navigator.scheduling']])
    expect(scanWith({ 'a.js': 's = navigator.scheduling\nf(s = navigator.scheduling)' })['wf-is-input-pending']!.mitigations).toBeUndefined()
    expect(scanWith({ 'a.ts': 'const g = Object.groupBy ? Object.groupBy(a, f) : mine(a, f)' })['wf-array-group']!.mitigations?.[0]?.detail).toBe('Object.groupBy')
    expect(scanWith({ 'a.ts': 'const r = x instanceof Promise ? x : new Promise(f)\nlet g: typeof Promise' })['promises']!.mitigations).toBeUndefined()
  })
  it('does not take the events of other code for standard ones of the same name', () => {
    const nav = (code: string) => scanWith({ 'a.js': code })['wf-navigation']?.count
    expect(nav("texture.addEventListener('dispose', f)\nmap.addEventListener('navigate', f)\nx.onnavigate = f")).toBeUndefined()
    expect(nav("navigation.addEventListener('navigate', f)")).toBe(1)
    expect(nav('navigation.onnavigate = f')).toBe(1)
    expect(scanWith({ 'a.js': 'window.onbeforeinstallprompt = f' })['wf-beforeinstallprompt']).toBeTruthy()
    expect(nav("const nav = window.navigation\nnav.addEventListener('navigate', f)")).toBeTruthy()
    expect(scanWith({ 'a.js': "document.addEventListener('freeze', f)" })['wf-page-lifecycle']).toBeTruthy()
    expect(scanWith({ 'a.js': 'canvas.onpaint = f\ncanvas.requestPaint()' })['wf-canvas-html']?.count).toBe(2)
    expect(scanWith({ 'a.js': "editor.addEventListener('command', f)\nif (x instanceof HTMLElement) f()" })['wf-invoker-commands']).toBeUndefined()
  })
  it('does not take scripts for styles, nor keywords for functions', () => {
    const script = 'const x = Math.round(2)\nlist.filter(y).path(z)\nconst o = { hyphens: 1 }'
    for (const file of ['a.html', 'a.vue']) expect(Object.keys(scanWith({ [file]: `<script>\n${script}\n</script>` })).filter(f => /corner|css|filter|shape|hyphens/.test(f))).toEqual([])
    expect(scanWith({ 'a.css': 'a { width: round(up, 10px, 3px) }' })['wf-corner-shape']).toBeUndefined()
    const found = scanWith({ 'a.html': '<style>\na { corner-shape: round }\n</style>\n<p style="corner-shape: bevel">' })['wf-corner-shape']
    expect(found?.occurrences.map(o => o.line)).toEqual([2, 4])
    expect(scanWith({ 'a.html': '<link rel="preload" href="/a.woff2">' })['woff2']).toBeTruthy()
  })
  it('detects feature detection of generated API rules', () => {
    const found = scanWith({ 'a.js': "if (typeof structuredClone === 'function') structuredClone(x)" })
    expect(found['wf-structured-clone']!.mitigations?.[0]?.type).toBe('guard')
  })
})

describe('scanner', () => {
  it('detects CSS features with their location', () => {
    const found = scan({
      'src/a.css': '.a {\n  display: grid;\n}\n.b:has(> img) { container-type: inline-size; }\n.c { display: flex; gap: 1rem }',
    })
    expect(found['css-grid']!.occurrences[0]).toMatchObject({ file: 'src/a.css', line: 2 })
    expect(found['css-has']).toBeTruthy()
    expect(found['css-container-queries']).toBeTruthy()
    expect(found['flexbox-gap']).toBeTruthy()
  })
  it('does not confuse grid-template-columns with multi-column layout', () => {
    expect(scan({ 'a.css': '.a { grid-template-columns: 1fr 1fr }' })['multicolumn']).toBeUndefined()
    expect(scan({ 'a.css': '.a { columns: 2 }' })['multicolumn']).toBeTruthy()
  })
  it('does not report flex gap when gap is in a grid block', () => {
    const found = scan({ 'a.css': '.a { display: grid; gap: 1rem } .b { display: flex }' })
    expect(found['flexbox-gap']).toBeUndefined()
  })
  it('ignores comments', () => {
    const found = scan({ 'a.css': '/* display: grid */ .a { color: red }', 'b.js': '// new ResizeObserver()\nconst url = "http://x"' })
    expect(found['css-grid']).toBeUndefined()
    expect(found['resizeobserver']).toBeUndefined()
  })
  it('keeps URLs while stripping JS comments', () => {
    expect(stripComments('fetch("http://a.b/c") // call', 'js')).toContain('http://a.b/c')
  })
  it('detects JS APIs and syntax', () => {
    const found = scan({ 'src/x.ts': 'const o = new IntersectionObserver(cb)\nexport async function f() { await fetch(u) }' })
    expect(found['intersectionobserver']!.kind).toBe('api')
    expect(found['fetch']).toBeTruthy()
    expect(found['async-functions']!.kind).toBe('syntax')
  })
  it('does not report nesting in preprocessed styles', () => {
    expect(scan({ 'a.scss': '.a {\n  &:hover { color: red }\n}' })['css-nesting']).toBeUndefined()
    expect(scan({ 'a.css': '.a {\n  &:hover { color: red }\n}' })['css-nesting']).toBeTruthy()
  })
  it('selects shipped source files only', () => {
    expect(isScannable('src/app.ts')).toBe(true)
    expect(isScannable('node_modules/x/index.js')).toBe(false)
    expect(isScannable('src/app.test.ts')).toBe(false)
    expect(isScannable('vite.config.ts')).toBe(false)
    expect(isScannable('dist/app.min.js')).toBe(false)
    expect(isScannable('README.md')).toBe(false)
  })
  it('detects tooling', () => {
    const t = detectTooling(JSON.stringify({ devDependencies: { vite: '1', autoprefixer: '1' }, dependencies: { 'core-js': '3' } }))
    expect(t).toEqual({ transpilers: ['vite'], dependencyTranspilers: ['vite'], prefixers: ['autoprefixer'], polyfills: ['core-js'] })
  })
})

describe('mitigations', () => {
  it('detects polyfills from dependencies and imports', () => {
    const found = scan({ 'src/a.ts': "import 'intersection-observer'\nnew IntersectionObserver(cb)\nfetch(u)" }, ['whatwg-fetch'])
    expect(found['intersectionobserver']!.mitigations).toEqual([{ type: 'polyfill', detail: 'intersection-observer', file: 'src/a.ts', line: 1 }])
    expect(found['fetch']!.mitigations![0]).toMatchObject({ type: 'polyfill', detail: 'whatwg-fetch' })
  })
  it('detects polyfill services', () => {
    const found = scan({ 'index.html': '<script src="https://cdnjs.cloudflare.com/polyfill/v3/polyfill.min.js?features=ResizeObserver"></script><script>new ResizeObserver(f)</script>' })
    expect(found['resizeobserver']!.mitigations![0]!.type).toBe('polyfill')
  })
  it('detects JS feature detection', () => {
    for (const code of [
      "if ('IntersectionObserver' in window) new IntersectionObserver(cb)",
      "if (typeof IntersectionObserver !== 'undefined') new IntersectionObserver(cb)",
      'if (window.IntersectionObserver) { new IntersectionObserver(cb) }',
    ]) {
      expect(scan({ 'a.js': code })['intersectionobserver']!.mitigations?.[0]?.type, code).toBe('guard')
    }
    expect(scan({ 'a.js': 'navigator.share?.({ url })' })['web-share']!.mitigations?.[0]?.type).toBe('guard')
    expect(scan({ 'a.js': 'new IntersectionObserver(cb)' })['intersectionobserver']!.mitigations).toBeUndefined()
  })
  it('detects @supports and CSS.supports guards', () => {
    expect(scan({ 'a.css': '@supports selector(:has(a)) { .a:has(img) { color: red } }' })['css-has']!.mitigations?.[0]?.type).toBe('guard')
    expect(scan({ 'a.css': '.a { display: grid }', 'b.js': "if (CSS.supports('display', 'grid')) {}" })['css-grid']!.mitigations?.[0]?.type).toBe('guard')
    expect(scan({ 'a.css': '@supports (display: flex) { .a:has(img) { color: red } }' })['css-has']!.mitigations).toBeUndefined()
  })
  it('knows CSS features that degrade gracefully', () => {
    expect(scan({ 'a.css': 'html { scrollbar-color: red blue }' })['css-scrollbar']!.mitigations?.[0]?.type).toBe('graceful')
    expect(scan({ 'a.js': 'document.startViewTransition(f)' })['view-transitions']!.mitigations).toBeUndefined()
  })
})

describe('file filter', () => {
  const kept = (patterns: string, ...paths: string[]) => paths.filter(p => !excludeFilter(patterns)(p))
  it('excludes nothing by default', () => {
    expect(kept('', 'a.html')).toEqual(['a.html'])
    expect(kept('\n# comment\n/\n!', 'a.html')).toEqual(['a.html'])
  })
  it('supports the .gitignore syntax', () => {
    expect(kept('*.html', 'a.html', 'x/y/b.html', 'a.html.js', 'a.css')).toEqual(['a.html.js', 'a.css'])
    expect(kept('/time/', 'time/1/a.js', 'src/time/a.js', 'time')).toEqual(['src/time/a.js', 'time'])
    expect(kept('time', 'time/1/a.js', 'src/time/a.js', 'src/timer/a.js')).toEqual(['src/timer/a.js'])
    expect(kept('src/*/gen', 'src/a/gen/x.js', 'src/a/b/gen/x.js', 'x/src/a/gen/x.js')).toEqual(['src/a/b/gen/x.js', 'x/src/a/gen/x.js'])
    expect(kept('src/**/*.js', 'src/a.js', 'src/b/c.js', 'src/c.css')).toEqual(['src/c.css'])
    expect(kept('[id].tsx', 'app/[id].tsx', 'app/i.tsx')).toEqual(['app/i.tsx'])
  })
  it('includes files back with "!", the last pattern winning', () => {
    expect(kept('*.html\r\n!/index.html', 'index.html', 'a/index.html')).toEqual(['index.html'])
    expect(kept('/time/\n!time/*.css', 'time/a.css', 'time/a.html')).toEqual(['time/a.css'])
  })
  it('excludes dependencies only when they are named as such', () => {
    const isExcluded = excludePackageFilter('time\n*.js\nnode_modules/@rr0/cms/\nnode_modules/codemirror-*')
    expect(['time', 'chart.js', '@rr0/cms', '@rr0/time', 'codemirror-vim'].filter(isExcluded)).toEqual(['@rr0/cms', 'codemirror-vim'])
  })
  it('suggests the largest groups, and scans pages last', () => {
    const paths = [...Array.from({ length: 30 }, (_, i) => `time/${i}.html`), 'a.js']
    expect(largestGroups(paths)).toEqual([{ pattern: '*.html', count: 30 }, { pattern: '/time/', count: 30 }])
    // Not the main code
    const code = [...Array.from({ length: 30 }, (_, i) => `src/${i}.ts`), ...Array.from({ length: 30 }, (_, i) => `legacy/${i}.js`)]
    expect(largestGroups(code)).toEqual([])
    expect(largestGroups(code, true)).toEqual([{ pattern: '/legacy/', count: 30 }])
    expect(codeFirst(paths.map(path => ({ path })))[0]!.path).toBe('a.js')
  })
  it('applies to audits', async () => {
    const files: Record<string, string> = { 'a.html': '<dialog></dialog>', 'b.js': 'fetch(u)' }
    const source = { label: 'x', files: Object.keys(files).map(path => ({ path, size: 9 })), read: async (p: string) => files[p]! }
    expect(await runAudit(source, () => {}, [], { exclude: '*.html' })).toMatchObject({ filesScanned: 1, excluded: 1, skipped: 0 })
    expect(await runAudit(source, () => {})).toMatchObject({ filesScanned: 2, excluded: 0 })
  })
})

describe('files to scan', () => {
  type Tree = { [name: string]: string | Tree }
  const opened: string[] = []
  const folder = (name: string, tree: Tree): FileSystemDirectoryHandle =>
    ({
      kind: 'directory',
      name,
      async *values() {
        opened.push(name)
        for (const [n, c] of Object.entries(tree)) yield typeof c === 'string' ? { kind: 'file', name: n, getFile: async () => new File([c], n) } : folder(n, c)
      },
      async getDirectoryHandle(n: string) {
        if (typeof tree[n] !== 'object') throw new Error('NotFoundError')
        return folder(n, tree[n] as Tree)
      },
    }) as unknown as FileSystemDirectoryHandle
  const tree: Tree = {
    'package.json': '{"dependencies":{"lib":"1"}}',
    'README.md': '',
    'index.html': '<dialog></dialog>',
    src: { 'a.js': "import 'lib'" },
    node_modules: { lib: { 'package.json': '{"name":"lib","version":"1.0.0","main":"i.js"}', 'i.js': 'fetch(u)' }, unused: { 'package.json': '{}' } },
  }

  it('lists a folder without opening node_modules', async () => {
    opened.length = 0
    const source = await folderSource(folder('app', tree))
    expect(source.files.map(f => f.path)).toEqual(['index.html', 'package.json', 'src/a.js'])
    expect(opened).toEqual(['app', 'src'])
    expect(selectFiles(source, '*.html')).toMatchObject({ files: [{ path: 'src/a.js' }], excluded: 1, skipped: 0 })
  })
  it('opens only the packages imported', async () => {
    const source = await folderSource(folder('app', tree))
    opened.length = 0
    const result = await runAudit(source, () => {}, [], { dependencies: true })
    expect(result.dependencies?.packages.map(p => p.name)).toEqual(['lib'])
    expect(opened).toEqual(['lib'])
  })
})

describe('repository changes', () => {
  it('tells that the detection improved since an audit', () => {
    expect(isDetectionOutdated({})).toBe(true)
    expect(isDetectionOutdated({ detection: DETECTION_VERSION - 1 })).toBe(true)
    expect(isDetectionOutdated({ detection: DETECTION_VERSION })).toBe(false)
  })
  const audit = (extra: object) => ({ source: 'github.com/a/b', date: 1000, commit: 'old', filesScanned: 1, skipped: 0, findings: [], tooling: { transpilers: [], prefixers: [], polyfills: [] }, ...extra }) as AuditRecord
  /** `contents` gives files by "commit/path" */
  const answer = (sha: string, compare?: object, trees: Record<string, Record<string, string>> = {}, contents: Record<string, unknown> = {}) =>
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.startsWith('https://raw.')) {
        const content = contents[url.split('/a/b/')[1]!]
        return content === undefined ? new Response('', { status: 404 }) : new Response(typeof content === 'string' ? content : JSON.stringify(content))
      }
      const tree = trees[url.match(/trees\/(\w+)/)?.[1] ?? '']
      const body = url.includes('/compare/')
        ? compare
        : url.includes('/trees/')
          ? tree && { tree: Object.entries(tree).map(([path, sha]) => ({ path, sha, type: 'blob' })) }
          : url.includes('/commits?')
            ? [{ sha: 'old' }]
            : { sha, commit: { tree: { sha: 't' }, committer: { date: new Date(5000).toISOString() } } }
      return new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 404 })
    })
  const ahead = (...names: string[]) => ({ status: 'ahead', total_commits: 2, files: names.map(filename => ({ filename })) })
  afterEach(() => vi.unstubAllGlobals())

  it('tells the changed files that an audit reads', async () => {
    answer('new', ahead('src/a.ts', 'README.md', 'package-lock.json', 'old/b.html'))
    expect(await checkRepo(audit({}), '*.html')).toEqual({ commit: 'new', base: 'old', commits: 2, files: ['src/a.ts'], dependencies: [] })
  })
  const npm = (versions: Record<string, string>) => ({ packages: Object.fromEntries(Object.entries(versions).map(([path, version]) => [`node_modules/${path}`, { version }])) })
  const packages = [{ name: 'lib', version: '1.0.0', direct: true, files: 1 }, { name: 'sub', version: '2.0.0', direct: false, usedBy: ['lib@1.0.0'], files: 1 }]
  it('tells the audited dependencies whose locked version changed', async () => {
    const locked = audit({ dependencies: { packages, unresolved: [], notImported: [], lockfile: 'package-lock.json' } })
    const old = npm({ lib: '1.0.0', sub: '2.0.0', eslint: '8.0.0' })
    const check = async (now: Record<string, string>) => {
      answer('new', ahead('package-lock.json', 'package.json'), {}, { 'old/package-lock.json': old, 'new/package-lock.json': npm(now) })
      return checkRepo(locked)
    }
    expect(await check({ lib: '1.0.0', sub: '2.0.0', eslint: '9.0.0' })).toBeUndefined()
    expect(await check({ lib: '1.0.0', sub: '2.1.0', eslint: '8.0.0' })).toEqual({ commit: 'new', base: 'old', commits: 2, files: [], dependencies: [{ name: 'sub', from: '2.0.0', to: '2.1.0' }] })
    expect((await check({ lib: '1.0.0', 'lib/node_modules/sub': '3.0.0', sub: '2.0.0' }))?.dependencies).toEqual([{ name: 'sub', from: '2.0.0', to: '3.0.0' }])
    expect((await check({ lib: '1.0.0' }))?.dependencies).toEqual([{ name: 'sub', from: '2.0.0', to: undefined }])
  })
  it('compares the ranges of package.json without lockfile', async () => {
    const unlocked = audit({ dependencies: { packages, unresolved: [], notImported: [] } })
    const check = async (now: object) => {
      answer('new', ahead('package.json'), {}, { 'old/package.json': { version: '1', dependencies: { lib: '^1.0.0', other: '1' } }, 'new/package.json': now })
      return checkRepo(unlocked)
    }
    expect(await check({ version: '2', scripts: { a: 'b' }, dependencies: { lib: '^1.0.0', other: '2' } })).toBeUndefined()
    expect((await check({ dependencies: { lib: '^2.0.0' } }))?.dependencies).toEqual([{ name: 'lib', from: '^1.0.0', to: '^2.0.0' }])
  })
  it('tells configuration changes that matter only', async () => {
    const files = { 'old/package.json': { browserslist: 'defaults' }, 'old/.browserslistrc': 'chrome 100', 'new/.browserslistrc': '# note\nchrome 100' }
    answer('new', ahead('package.json', '.browserslistrc'), {}, { ...files, 'new/package.json': { name: 'x', browserslist: 'defaults' } })
    expect(await checkRepo(audit({}))).toBeUndefined()
    answer('new', ahead('package.json', '.browserslistrc'), {}, { ...files, 'new/package.json': { browserslist: 'chrome 120' } })
    expect((await checkRepo(audit({})))?.files).toEqual(['package.json'])
  })
  it('stays quiet when nothing relevant changed', async () => {
    answer('old')
    expect(await checkRepo(audit({}))).toBeUndefined()
    answer('new', ahead('README.md'))
    expect(await checkRepo(audit({}))).toBeUndefined()
    answer('new', ahead('docs/a.ts'))
    expect(await checkRepo(audit({ source: 'github.com/a/b/tree/dev/web' }))).toBeUndefined()
  })
  it('filters the files of audits without a recorded commit', async () => {
    const old = audit({ commit: undefined })
    answer('new', ahead('README.md', 'a.html'))
    expect(await checkRepo(old, '*.html')).toBeUndefined()
    answer('new', ahead('README.md', 'a.ts'))
    expect((await checkRepo(old, '*.html'))?.files).toEqual(['a.ts'])
    expect(await checkRepo(audit({ commit: undefined, date: 9000 }))).toBeUndefined()
  })
  it('filters the files of large changes and of rewritten histories', async () => {
    const large = ahead(...Array.from({ length: 300 }, (_, i) => `${i}.html`))
    for (const compare of [large, { ...ahead('a.html'), status: 'diverged' }]) {
      answer('new', compare, { old: { 'a.html': '1', 'b.ts': '1' }, new: { 'a.html': '2', 'b.ts': '1' } })
      expect(await checkRepo(audit({}), '*.html')).toBeUndefined()
      answer('new', compare, { old: { 'a.html': '1', 'b.ts': '1' }, new: { 'a.html': '2', 'c.ts': '1' } })
      expect((await checkRepo(audit({}), '*.html'))?.files).toEqual(['b.ts', 'c.ts'])
    }
  })
  it('tells a change without details when the audited commit is gone', async () => {
    answer('new')
    expect(await checkRepo(audit({}))).toEqual({ commit: 'new' })
  })
  it('ignores local folders', async () => {
    expect(await checkRepo(audit({ source: 'folder' }))).toBeUndefined()
  })
})

describe('github urls', () => {
  it('parses repository URLs', () => {
    expect(parseGitHubUrl('https://github.com/a/b')).toMatchObject({ owner: 'a', repo: 'b' })
    expect(parseGitHubUrl('github.com/a/b.git')).toMatchObject({ owner: 'a', repo: 'b' })
    expect(parseGitHubUrl('a/b')).toMatchObject({ owner: 'a', repo: 'b' })
    expect(parseGitHubUrl('https://github.com/a/b/tree/dev/packages/web')).toMatchObject({ ref: 'dev', path: 'packages/web' })
    expect(parseGitHubUrl('not a url')).toBeUndefined()
  })
})

describe('reality', () => {
  it('finds targeted versions broken by a feature', () => {
    const r = computeReality(db, ['css-has'], [{ agent: 'firefox', version: '115' }, { agent: 'chrome', version: '120' }])
    const ff = r.agents.find(a => a.agent === 'firefox')!
    expect(ff.broken.map(v => v.version)).toEqual(['115'])
    expect(ff.broken[0]!.missing).toEqual(['css-has'])
    expect(r.agents.find(a => a.agent === 'chrome')!.broken).toEqual([])
    expect(ff.worksFrom).toBe('121')
    expect(r.declaredWorkingUsage).toBeLessThan(r.declaredUsage)
  })
  it('counts partial support as working, not as full support', () => {
    const r = computeReality(db, ['flexbox'], [{ agent: 'ie', version: '11' }])
    expect(r.agents.find(a => a.agent === 'ie')!.degraded).toHaveLength(1)
    expect(r.declaredWorkingUsage).toBe(r.declaredUsage)
    expect(r.declaredFullUsage).toBe(0)
  })
  it('tells acknowledged gaps apart', () => {
    const targets = [{ agent: 'firefox', version: '115' }]
    const ff = (features: string[], mitigated: string[] = []) => computeReality(db, features, targets, false, new Set(mitigated), new Set(['css-has'])).agents.find(a => a.agent === 'firefox')!
    const alone = ff(['css-has'], ['css-has'])
    expect([alone.broken.length, alone.degraded.length, alone.settled.length]).toEqual([0, 0, 1])
    expect(alone.settled[0]).toMatchObject({ level: 'k', acknowledged: ['css-has'], mitigated: [], missing: [] })
  })
  it('does not count mitigated features as breaking', () => {
    const r = computeReality(db, ['css-has'], [{ agent: 'firefox', version: '115' }], false, new Set(['css-has']))
    const ff = r.agents.find(a => a.agent === 'firefox')!
    expect(ff.broken).toEqual([])
    expect(ff.degraded[0]!.mitigated).toEqual(['css-has'])
    expect(r.declaredWorkingUsage).toBe(r.declaredUsage)
  })
  it('works everywhere with no features', () => {
    const r = computeReality(db, [], [{ agent: 'chrome', version: '120' }])
    expect(r.declaredWorkingUsage).toBe(r.declaredUsage)
  })
  it('compares target sets', () => {
    const d = compareTargets([{ agent: 'ie', version: '11' }, { agent: 'chrome', version: '1' }], [{ agent: 'chrome', version: '1' }])
    expect(d).toEqual({ onlyA: [{ agent: 'ie', version: '11' }], onlyB: [] })
  })
})
