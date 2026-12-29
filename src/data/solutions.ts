import { API_IDENTIFIERS, POLYFILL_PACKAGES } from '../audit/mitigations'
import type { RuleKind } from '../audit/rules'
import type { FeatureData } from './types'

/**
 * Ways to use a feature in browsers that do not support it. No single directory of polyfills exists, so this merges:
 * - the packages the audit knows about (POLYFILL_PACKAGES),
 * - cssdb: PostCSS plugins and libraries for CSS features,
 * - core-js-compat: the JavaScript built-ins (and a few web APIs) polyfilled by core-js,
 * - the polyfills listed by caniuse.
 */
export interface Solution {
  /** build: code transformed at build time; polyfill: code added in the browser; alternative: other way to write it */
  type: 'build' | 'polyfill' | 'alternative'
  label: string
  url?: string
  /** Who lists it */
  source?: 'core-js' | 'cssdb' | 'caniuse'
}

/** Polyfills found in live directories, by MDN browser-compat-data key or web-features id */
export interface PolyfillDirectory {
  coreJs: Set<string>
  css: { key?: string; webFeatures: string[]; polyfills: { type: string; link: string }[] }[]
}

interface CssdbEntry {
  id: string
  docs?: { mdn?: string }
  polyfills?: { type: string; link: string }[]
  'web-feature'?: string | string[]
}

const CORE_JS_URL = 'https://cdn.jsdelivr.net/npm/core-js-compat/data.json'
const CSSDB_URL = 'https://cdn.jsdelivr.net/npm/cssdb/cssdb.json'

/** Plugins about a detail (a keyword, a shorthand…) of what their MDN page documents: they do not bring the whole feature */
const CSSDB_DETAILS =
  /postcss-(content-alt-text|attribute-case-insensitive|color-functional-notation|nested-calc|position-area-property|gap-properties|logical-(overflow|overscroll-behavior|resize|viewport-units)|media-queries-aspect-ratio-number-values|opacity-percentage|overflow-shorthand|place|font-format-keywords|text-decoration-shorthand|double-position-gradients|gradients-interpolation-method|font-family-fangsong|system-ui-font-family|font-variant|replace-overflow-wrap)$|autoprefixer$/

/** ".../CSS/Reference/Properties/all" → "css.properties.all", ".../Values/color_value/color-mix" → "css.types.color-mix" */
export function cssKeyOf(mdnUrl = ''): string | undefined {
  const m = mdnUrl.match(/\/CSS\/Reference\/(Properties|Selectors|At-rules|Values)\/(?:.*\/)?([^/#]+)$/)
  if (!m) return undefined
  const group = { Properties: 'properties', Selectors: 'selectors', 'At-rules': 'at-rules', Values: 'types' }[m[1]!]
  return `css.${group}.${m[2]!.replace(/^[:@]+/, '')}`
}

export function polyfillDirectory(coreJs: Record<string, unknown> = {}, cssdb: CssdbEntry[] = []): PolyfillDirectory {
  return {
    coreJs: new Set(Object.keys(coreJs)),
    css: cssdb
      .map(e => ({
        key: cssKeyOf(e.docs?.mdn),
        webFeatures: [e['web-feature'] ?? []].flat(),
        polyfills: (e.polyfills ?? []).filter(p => !CSSDB_DETAILS.test(p.link.replace(/\/$/, ''))),
      }))
      .filter(e => e.polyfills.length),
  }
}

let loading: Promise<PolyfillDirectory> | undefined
/** Fetches the directories once; those unavailable are left out */
export function loadPolyfillDirectory(): Promise<PolyfillDirectory> {
  const get = async <T>(url: string): Promise<T | undefined> => {
    try {
      const res = await fetch(url)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return (await res.json()) as T
    } catch (e) {
      console.warn(`${url} unavailable`, e)
      return undefined
    }
  }
  return (loading ??= Promise.all([get<Record<string, unknown>>(CORE_JS_URL), get<CssdbEntry[]>(CSSDB_URL)]).then(([js, css]) => {
    if (!js || !css) loading = undefined
    return polyfillDirectory(js, css)
  }))
}

const kebab = (s: string) =>
  s
    .replace(/([a-z\d])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .toLowerCase()

/** core-js modules implementing a browser-compat-data key: "javascript.builtins.Array.findLast" → "es.array.find-last" */
function coreJsModule(key: string, modules: Set<string>): string | undefined {
  const p = key.split('.')
  const names = (p[1] === 'builtins' ? p.slice(2) : p.slice(1)).map(n => kebab(n.replace(/_static$/, '')))
  if (!names.length || names.length > 2) return undefined
  // "Promise.Promise" is the constructor
  const path = names[0] === names[1] ? names[0]! : names.join('.')
  const prefixes = p[0] === 'api' ? ['web.'] : ['es.', 'esnext.']
  return prefixes.flatMap(x => [`${x}${path}`, `${x}${path}.constructor`]).find(m => modules.has(m))
}

/** Packages that are obsolete, or that only bundle others */
const NOT_SUGGESTED = new Set(['@babel/polyfill', 'core-js-pure', 'core-js-bundle', 'babel-plugin-polyfill-corejs3', '@vitejs/plugin-legacy', 'postcss-nested', 'isomorphic-fetch', 'pepjs'])
const isBuildPackage = (name: string) => /postcss|^css-has-pseudo$|^lightningcss$/.test(name)

/** JavaScript syntax that compilers cannot (or not simply) turn into older syntax */
const SYNTAX: Record<string, Solution[]> = {
  bigint: [{ type: 'alternative', label: 'Compilers cannot convert BigInt: write the code with JSBI, which babel-plugin-transform-jsbi-to-bigint turns into native BigInt', url: 'https://github.com/GoogleChromeLabs/jsbi' }],
  'js-regexp-lookbehind': [{ type: 'alternative', label: 'Compilers cannot convert lookbehind, which is a syntax error where unsupported: capture the preceding text in a group instead' }],
  'es6-module': [{ type: 'build', label: 'Also ship a classic bundle in <script nomodule>, e.g. with @vitejs/plugin-legacy', url: 'https://www.npmjs.com/package/@vitejs/plugin-legacy' }],
  'es6-module-dynamic-import': [{ type: 'build', label: 'Let the bundler load the chunks itself (webpack, or @vitejs/plugin-legacy for Vite)', url: 'https://www.npmjs.com/package/@vitejs/plugin-legacy' }],
}
const TRANSPILE: Solution = { type: 'build', label: 'Compile it to older syntax with Babel, SWC, esbuild or TypeScript, set to these targets', url: 'https://babeljs.io/docs/babel-preset-env' }

/** Other ways to get the same result, for common features */
const ALTERNATIVES: Record<string, string> = {
  'flexbox-gap': 'Use margins on the children, or a grid layout, where gap is supported earlier',
  'css-has': 'Set a class on the parent, from the server or JavaScript',
  'css-container-queries': 'Use media queries as a base, and container queries as an enhancement',
  'css-subgrid': 'Repeat the column sizes of the parent grid, in @supports not (grid-template-columns: subgrid)',
  'css-nesting': 'Write flat selectors, or use Sass',
  'viewport-unit-variants': 'Declare the same value in vh just before the one in dvh, svh or lvh',
  'async-clipboard': "Fall back to document.execCommand('copy')",
  'web-share': 'Show a copy button or share links instead',
  avif: 'Offer a JPEG, PNG or WebP version in <picture> or image-set()',
  webp: 'Offer a JPEG or PNG version in <picture>',
  webgl2: 'Fall back to a WebGL 1 context',
  'view-transitions': 'Update the page directly when document.startViewTransition is missing',
}

const alternative = (label: string): Solution => ({ type: 'alternative', label })

function genericAlternative(id: string, kind: RuleKind | undefined): Solution | undefined {
  if (kind === 'css') return alternative('Declare a simpler value before it, or keep it in @supports with a working base style')
  if (kind === 'format') return alternative(id === 'woff2' ? 'Offer another format in the src of @font-face' : 'Offer another format in <picture> or <source>')
  if (kind === 'html') return alternative('Make sure the page works when browsers ignore this markup')
  if (kind !== 'api') return undefined
  const ident = API_IDENTIFIERS[id]?.[0]
  const owner = ident?.includes('.') ? ident.slice(0, ident.lastIndexOf('.')) : 'window'
  return alternative(ident && !/^(attachShadow|showModal|requestFullscreen|startViewTransition)$/.test(ident) ? `Only use it if ('${ident.split('.').pop()}' in ${owner}), and do without it otherwise` : 'Test that it exists before using it, and do without it otherwise')
}

/** Best guess of what a feature is, when no audit found it */
function kindOf(feature: FeatureData, keys: string[]): RuleKind | undefined {
  if (keys.length && keys.every(k => k.startsWith('javascript.') && !k.startsWith('javascript.builtins.'))) return 'syntax'
  if (keys.some(k => k.startsWith('css.')) || feature.categories.some(c => /^CSS/.test(c))) return 'css'
  if (keys.some(k => /^(api|javascript\.builtins)\./.test(k)) || feature.categories.some(c => /JS/.test(c))) return 'api'
  if (keys.some(k => k.startsWith('html.'))) return 'html'
  return undefined
}

export function solutionsFor(id: string, feature: FeatureData, directory?: PolyfillDirectory, detected?: RuleKind): Solution[] {
  const keys = feature.compat ?? feature.bcd ?? []
  const kind = SYNTAX[id] ? 'syntax' : detected ?? kindOf(feature, keys)
  if (kind === 'syntax') return SYNTAX[id] ?? [TRANSPILE]

  const list: Solution[] = []
  const seen = new Set<string>()
  const add = (s: Solution) => {
    // The same project may be listed as a package and as a repository
    const name = (s.url ?? s.label).replace(/[#?].*$/, '').replace(/\/$/, '').split('/').pop()!.toLowerCase()
    if (seen.has(name)) return
    seen.add(name)
    list.push(s)
  }
  for (const [name, features] of Object.entries(POLYFILL_PACKAGES)) {
    if (!features.includes(id) || NOT_SUGGESTED.has(name)) continue
    add({ type: isBuildPackage(name) ? 'build' : 'polyfill', label: name, url: `https://www.npmjs.com/package/${name}`, ...(name === 'core-js' ? { source: 'core-js' as const } : {}) })
  }
  if (directory) {
    const own = keys.filter(k => /^(javascript\.builtins|api)\.\w+(\.\w+)?$/.test(k))
    const modules = [...new Set(own.flatMap(k => coreJsModule(k, directory.coreJs) ?? []))]
    if (modules.length) {
      const covered = own.filter(k => coreJsModule(k, directory.coreJs)).length
      const partly = covered < own.length ? ' (part of the feature)' : ''
      add({ type: 'polyfill', label: `core-js: ${modules.slice(0, 3).join(', ')}${modules.length > 3 ? ` and ${modules.length - 3} more` : ''}${partly}`, url: 'https://www.npmjs.com/package/core-js', source: 'core-js' })
    }
    const wfId = id.replace(/^wf-/, '')
    for (const entry of directory.css) {
      const [, , leaf] = entry.key?.split('.') ?? []
      const matches = entry.webFeatures.includes(wfId) || (entry.key && keys.some(k => k === entry.key || (entry.key!.startsWith('css.types.') && k.startsWith('css.types.color.') && k.split('.').pop() === leaf)))
      if (!matches) continue
      for (const p of entry.polyfills) add({ type: /postcss/i.test(p.type) ? 'build' : 'polyfill', label: p.link.replace(/\/$/, '').split('/').pop()!, url: p.link, source: 'cssdb' })
    }
  }
  for (const l of feature.links) {
    if (!/polyfill|ponyfill|\bshim\b/i.test(l.title) || /polyfill\.io/.test(l.url)) continue
    if (/core-js/.test(l.url)) add({ type: 'polyfill', label: 'core-js', url: 'https://www.npmjs.com/package/core-js', source: 'core-js' })
    else add({ type: /postcss/i.test(l.title) ? 'build' : 'polyfill', label: `${l.title.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim()} (${l.url.replace(/\/$/, '').split('/').pop()})`, url: l.url, source: 'caniuse' })
  }
  const other = ALTERNATIVES[id] ? alternative(ALTERNATIVES[id]) : genericAlternative(id, kind)
  if (other) list.push(other)
  return list
}

/** Page searching for polyfills where no directory lists any */
export const searchUrl = (feature: FeatureData) => `https://www.npmjs.com/search?q=${encodeURIComponent(`${feature.title.replace(/[^\w\s@:.-]/g, ' ').trim()} polyfill`)}`
