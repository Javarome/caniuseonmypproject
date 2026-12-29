import type { CaniuseDb } from '../data/types'
import { memberName, OLD } from '../data/webfeatures'
import type { Lang, Member, Rule, RuleKind } from './rules'

/**
 * Detection rules generated from the MDN browser-compat-data keys of web-features
 * (e.g. "css.properties.field-sizing", "api.HTMLElement.showPopover", "html.global_attributes.inert").
 */
export interface DynamicRule extends Rule {
  /** A word that must appear in the file for the rule to be worth running (fast pre-filter) */
  needle?: string
  /** Global that the rule looks for: it does not apply to files declaring their own */
  ownable?: string
  /** Global names whose feature detection (`'X' in window`…) mitigates the feature */
  idents?: string[]
}

const CSS: Lang[] = ['css', 'html']
const JS: Lang[] = ['js', 'html']
const HTML: Lang[] = ['html', 'js']

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const isCssIdent = (s: string) => /^[a-z][a-z0-9-]*$/.test(s)
const isJsIdent = (s: string) => /^[A-Za-z_$][\w$]*$/.test(s)
/** Names distinctive enough to be searched alone: camelCase like "showPopover", not "results" or "layout" */
const isDistinctive = (s: string, min: number) => s.length >= min && /[a-z][A-Z]/.test(s)
/** An opening tag, walking its attributes so that words inside attribute values are not taken for attributes */
const TAG_ATTRS = `(?:\\s+[^\\s=>/"']+(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>"']+))?)*`

/** Syntax that has no name to look for */
const SYNTAX: Record<string, RegExp> = {
  'javascript.operators.optional_chaining': /[\w$)\]]\?\.[\w$[(]/,
  'javascript.operators.nullish_coalescing': /\?\?(?!=)/,
  'javascript.operators.nullish_coalescing_assignment': /\?\?=/,
  'javascript.operators.logical_or_assignment': /\|\|=/,
  'javascript.operators.logical_and_assignment': /&&=/,
  'javascript.operators.exponentiation': /[\w$)\]]\s*\*\*\s*[\w$(]/,
  'javascript.operators.import_meta': /\bimport\.meta\b/,
  'javascript.classes.private_class_fields': /#[A-Za-z_$][\w$]*\s*[=;]/,
  'javascript.classes.private_class_methods': /^\s*(static\s+)?(async\s+)?#[A-Za-z_$][\w$]*\s*\(/m,
  'javascript.classes.static_class_fields': /^\s*static\s+[A-Za-z_$#][\w$]*\s*[=;]/m,
  'javascript.classes.static_initialization_blocks': /\bstatic\s*\{/,
  'javascript.statements.using': /\busing\s+[A-Za-z_$][\w$]*\s*=/,
  'javascript.statements.await_using': /\bawait\s+using\s+[A-Za-z_$]/,
  'javascript.statements.import.import_attributes': /\bimport\b[^;\n]*\bwith\s*\{\s*type\s*:/,
  'javascript.statements.for_await_of': /\bfor\s+await\s*\(/,
  'javascript.grammar.numeric_separators': /(?<![\w$])\d[\da-fA-FxXoObB]*_\d/,
  'javascript.grammar.hashbang_comments': /^#!/,
}

/** Web API names that libraries commonly use for something else (React.createContext, map.getBounds…) */
const AMBIGUOUS = new Set([
  'createContext', 'isActive', 'setPriority', 'getBounds', 'getIds', 'getProperties', 'projectionMatrix', 'scheduler', 'getContext',
  'getState', 'setState', 'getValue', 'setValue', 'getItem', 'setItem', 'getKey', 'hasNext', 'isEqual', 'getOptions', 'setOptions', 'updateSelection', 'containerType', 'containerName', 'updateUI', 'getStringValue', 'getViewport',
])

/** Standard events with names that other code commonly gives to its own, like the "dispose" of three.js */
const GENERIC_EVENTS = new Set(['command', 'connecting', 'dispose', 'freeze', 'interest', 'location', 'navigate', 'paint', 'redraw', 'squeeze', 'terminate'])

/** CSS types whose values are functions: the values of others are keywords, like the "round" of corner-shape */
const FUNCTION_TYPES = new Set(['color', 'gradient', 'image', 'basic-shape', 'easing-function', 'transform-function', 'filter-function'])
const UNIT_TYPES = new Set(['length', 'angle', 'time', 'frequency', 'resolution', 'flex'])

function rule(feature: string, kind: RuleKind, lang: Lang[], pattern: string, needle?: string, idents?: string[], ownable?: string): DynamicRule {
  return { feature, kind, lang, pattern: new RegExp(pattern), needle, idents, ownable }
}

/** Objects that code gets without naming their API: page elements, events… */
const COMMON_INTERFACE = /Element$|Event$|^(Node|Document|DocumentFragment|DocumentOrShadowRoot|ShadowRoot|EventTarget|Range|Selection|Window|CSSStyleDeclaration|DataTransfer|Response|Request|Blob|File|CanvasRenderingContext2D|WebGLRenderingContext|WebGL2RenderingContext)$/
/** Methods usually called without naming their API, like response.body.getReader() */
const COMMON_MEMBERS = new Set(['getReader', 'pipeThrough', 'pipeTo'])

/** Words telling that an interface is used: its name, or those with the same acronym (XRSession → XRFrame, XRView…) */
function contextOf(I: string): string[] {
  const acronym = I.match(/^[A-Z]{2,}(?=[A-Z][a-z])/)?.[0]
  return [I.toLowerCase(), ...(acronym && !['HTML', 'DOM'].includes(acronym) ? [acronym] : [])]
}

/**
 * Rules for one BCD key; `unique(name)` tells whether a member name identifies a single feature,
 * `introduced(key)` whether the feature brings that key (its elements are then not common ones)
 */
function keyRules(feature: string, key: string, unique: (name: string) => boolean, introduced: (key: string) => boolean): DynamicRule[] {
  const syntax = SYNTAX[key]
  if (syntax) return [{ feature, kind: 'syntax', lang: ['js'], pattern: syntax }]
  const p = key.split('.')
  const [area, group] = p
  if (area === 'css') {
    if (group === 'properties' && p.length === 3 && isCssIdent(p[2]!)) {
      return [rule(feature, 'css', CSS, `(^|[;{\\s])${esc(p[2]!)}\\s*:`, p[2])]
    }
    if (group === 'properties' && p.length === 4 && isCssIdent(p[3]!) && isCssIdent(p[2]!)) {
      return [rule(feature, 'css', CSS, `(^|[;{\\s])${esc(p[2]!)}\\s*:[^;{}]*(^|[^\\w-])${esc(p[3]!)}(?![\\w-])`, p[3])]
    }
    if (group === 'selectors' && p.length === 3 && isCssIdent(p[2]!) && p[2] !== 'nesting') {
      // A selector is followed by "{" before any ";" or "}" (unlike "float:right;")
      return [rule(feature, 'css', CSS, `::?${esc(p[2]!)}(?![\\w-])[^;{}]*\\{`, p[2])]
    }
    if (group === 'at-rules' && p.length === 3 && isCssIdent(p[2]!)) {
      // Tailwind has its own @apply, and Sass its own @mixin and @function: the standard ones take --dashed names
      const dashed = ['apply', 'mixin', 'function'].includes(p[2]!) ? '\\s+--' : '(?![\\w-])'
      return [rule(feature, 'css', CSS, `@${esc(p[2]!)}${dashed}`, p[2])]
    }
    if (group === 'at-rules' && p.length === 4 && (p[2] === 'media' || p[2] === 'container') && isCssIdent(p[3]!)) {
      return [rule(feature, 'css', CSS, `@(media|container)[^{]*\\(\\s*${esc(p[3]!)}\\s*[:)<>=]`, p[3])]
    }
    if (group === 'types' && p.length >= 4 && isCssIdent(p.at(-1)!)) {
      const last = p.at(-1)!
      // Unlike the old `clip: rect(…)`
      if (p[2] === 'basic-shape') return [rule(feature, 'css', CSS, `(clip-path|offset-path|shape-outside)\\s*:[^;{}]*[^\\w-]${esc(last)}\\(`, last)]
      if (UNIT_TYPES.has(p[2]!)) return [rule(feature, 'css', CSS, `\\d${esc(last)}(?![\\w-])`, last)]
      if (p.length !== 4 || !FUNCTION_TYPES.has(p[2]!)) return []
      // Unlike the old IE `filter: alpha(opacity=50)`
      return [rule(feature, 'css', CSS, `(^|[^\\w-])${esc(last)}\\(${last === 'alpha' ? '\\s*from\\b' : ''}`, last)]
    }
    return []
  }
  if (area === 'javascript' && group === 'builtins') {
    const X = p[2]!
    if (!isJsIdent(X)) return []
    if (p.length === 3) return [rule(feature, 'api', ['js'], `\\b${esc(X)}\\.[A-Za-z_$]|\\bnew\\s+${esc(X)}\\b`, X, [X], X)]
    if (p.length !== 4) return []
    const isStatic = p[3]!.endsWith('_static')
    const m = p[3]!.replace(/_static$/, '')
    if (!isJsIdent(m) || m === X) return []
    const rules = [rule(feature, 'api', ['js'], `\\b${esc(X)}\\.${esc(m)}\\b`, m, isStatic ? [`${X}.${m}`] : [`${X}.${m}`, `${X}.prototype.${m}`])]
    if (!isStatic && unique(m) && isDistinctive(m, 6)) {
      // Arrays have a trimStart(count) in some libraries: the standard one takes no argument
      const args = /^trim(Start|End)$/.test(m) ? '\\s*\\)' : ''
      rules.push({ ...rule(feature, 'api', ['js'], `\\.${esc(m)}\\(${args}`, m), member: { name: m, common: true, context: [] } })
    }
    return rules
  }
  if (area === 'api') {
    const I = group!
    if (!isJsIdent(I)) return []
    if (p.length === 2) {
      if (AMBIGUOUS.has(I)) return []
      if (/^[A-Z]/.test(I)) return [rule(feature, 'api', JS, `\\bnew\\s+${esc(I)}\\(|\\b${esc(I)}\\.[a-z]\\w*\\(|\\binstanceof\\s+${esc(I)}\\b`, I, [I], I)]
      return [rule(feature, 'api', JS, `(^|[^\\w$.])${esc(I)}\\(`, I, [I], I)]
    }
    if (p.length !== 3) return []
    const m = p[2]!
    if (m.endsWith('_event')) {
      const e = m.slice(0, -'_event'.length)
      if (e.length < 5 || !/^[a-z]+$/.test(e) || !unique(m)) return []
      const listens = `addEventListener\\(\\s*['"\`]${e}['"\`]`
      if (!GENERIC_EVENTS.has(e)) return [rule(feature, 'api', JS, `${listens}|\\.on${e}\\s*=|\\son${e}\\s*=`, e)]
      // Only sure on the object of the API (document, navigation…); elsewhere, something else has to tell that it is used
      const target = `\\b${I.toLowerCase()}\\.`
      const member: Member = { name: `${e} event`, common: false, context: COMMON_INTERFACE.test(I) ? [] : contextOf(I) }
      return [
        rule(feature, 'api', JS, `${target}(?:${listens}|on${e}\\s*=)`, e),
        { ...rule(feature, 'api', JS, `(?<!${target})(?:${listens}|(?<=\\.)on${e}\\s*=)|\\son${e}\\s*=`, e), member },
      ]
    }
    if (m.endsWith('_static')) {
      const name = m.replace(/_static$/, '')
      return isJsIdent(name) ? [rule(feature, 'api', JS, `\\b${esc(I)}\\.${esc(name)}\\b`, name, [`${I}.${name}`])] : []
    }
    if (!isJsIdent(m)) return []
    if (m === I) return [rule(feature, 'api', JS, `\\bnew\\s+${esc(I)}\\(`, I, [I], I)]
    if (I === 'Navigator' || I === 'WorkerNavigator') return [rule(feature, 'api', JS, `\\bnavigator\\.${esc(m)}\\b`, m, [`navigator.${m}`])]
    if (I === 'Document') return [rule(feature, 'api', JS, `\\bdocument\\.${esc(m)}\\b`, m, [`document.${m}`])]
    if (I === 'CSS') return [rule(feature, 'api', JS, `\\bCSS\\.${esc(m)}\\b`, m, [`CSS.${m}`])]
    if (I === 'Window') {
      const rules = [rule(feature, 'api', JS, `\\bwindow\\.${esc(m)}\\b`, m, [m])]
      if (unique(m) && isDistinctive(m, 6)) rules.push(rule(feature, 'api', JS, `(^|[^\\w$.])${esc(m)}\\(`, m, [m], m))
      return rules
    }
    // Members of CSSOM rules have generic names (initialValue…), and their CSS is detected anyway
    if (!unique(m) || /^CSS\w*(Rule|Descriptors|Declarations)$/.test(I)) return []
    // Method calls of distinctive names, or long distinctive property names (CSS class selectors look like properties)
    const rules: DynamicRule[] = []
    const member: Member = { name: m, common: (COMMON_INTERFACE.test(I) && !(I.endsWith('Element') && introduced(`api.${I}`))) || COMMON_MEMBERS.has(m), context: contextOf(I) }
    if (isDistinctive(m, 6)) rules.push({ ...rule(feature, 'api', JS, `\\.${esc(m)}\\(`, m), member })
    if (isDistinctive(m, 12)) rules.push({ ...rule(feature, 'api', JS, `[\\w$)\\]]\\.${esc(m)}(?![\\w$(-])`, m), member })
    return rules
  }
  if (area === 'html') {
    if (group === 'elements' && p.length === 3 && isCssIdent(p[2]!)) {
      return [rule(feature, 'html', HTML, `<${esc(p[2]!)}(?=[\\s>/])`, p[2])]
    }
    if (group === 'elements' && p.length === 4 && isCssIdent(p[2]!)) {
      const [el, attr] = [p[2]!, p[3]!]
      const type = attr.match(/^type_([a-z-]+)$/)
      if (type) return [rule(feature, 'html', HTML, `<${esc(el)}${TAG_ATTRS}\\s+type\\s*=\\s*["']?${esc(type[1]!)}\\b`, type[1])]
      if (isCssIdent(attr)) return [rule(feature, 'html', HTML, `<${esc(el)}${TAG_ATTRS}\\s+${esc(attr)}(?=[\\s=>/])`, attr)]
      return []
    }
    if (group === 'global_attributes' && p.length === 3 && isCssIdent(p[2]!)) {
      return [rule(feature, 'html', HTML, `<[a-zA-Z][\\w-]*${TAG_ATTRS}\\s+${esc(p[2]!)}(?=[\\s=>/])`, p[2])]
    }
  }
  return []
}

/** Name of the API of a BCD key, to tell what a line of code was recognized as */
function apiName(key: string): string | undefined {
  const [area, group, ...rest] = key.split('.')
  const path = area === 'api' ? [group!, ...rest] : area === 'javascript' && group === 'builtins' ? rest : []
  return path.length ? path.join('.').replace(/_static$/, '').replace(/_event$/, ' event') : undefined
}

const cache = new WeakMap<CaniuseDb, DynamicRule[]>()

/** Detection rules for the web-features of the db, generated from their BCD keys */
export function rulesFromDb(db: CaniuseDb): DynamicRule[] {
  const cached = cache.get(db)
  if (cached) return cached
  const owners = db.memberOwners ?? {}
  const unique = (key: string) => !AMBIGUOUS.has(key) && (owners[memberName(`api.x.${key}`)!] ?? 0) <= 1
  const rules: DynamicRule[] = []
  for (const [id, f] of Object.entries(db.features)) {
    if (!f.compat || (f.baseline?.lowDate && f.baseline.lowDate < OLD)) continue
    const seen = new Set<string>()
    const old = new Set(f.oldKeys)
    const keys = new Set(f.compat)
    for (const key of f.compat) {
      if (old.has(key)) continue
      for (const r of keyRules(id, key, unique, k => keys.has(k))) {
        if (seen.has(r.pattern.source)) continue
        seen.add(r.pattern.source)
        rules.push({ ...r, api: apiName(key) })
      }
    }
  }
  cache.set(db, rules)
  return rules
}
