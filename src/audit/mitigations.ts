/**
 * Knowledge about how code can cope with an unsupported feature:
 * polyfills, feature detection, or features that browsers simply ignore.
 */

/** Packages (npm names) polyfilling caniuse features */
export const POLYFILL_PACKAGES: Record<string, string[]> = {
  // JS APIs
  'intersection-observer': ['intersectionobserver'],
  'resize-observer-polyfill': ['resizeobserver'],
  '@juggle/resize-observer': ['resizeobserver'],
  'whatwg-fetch': ['fetch'],
  unfetch: ['fetch'],
  'isomorphic-fetch': ['fetch'],
  'cross-fetch': ['fetch'],
  'abortcontroller-polyfill': ['abortcontroller'],
  'abort-controller': ['abortcontroller'],
  'dialog-polyfill': ['dialog'],
  'details-element-polyfill': ['details'],
  '@webcomponents/webcomponentsjs': ['custom-elementsv1', 'shadowdomv1', 'template'],
  '@webcomponents/custom-elements': ['custom-elementsv1'],
  '@webcomponents/shadydom': ['shadowdomv1'],
  'url-polyfill': ['url', 'urlsearchparams'],
  'url-search-params-polyfill': ['urlsearchparams'],
  'text-encoding': ['textencoder'],
  fastestsmallesttextencoderdecoder: ['textencoder'],
  'requestidlecallback-polyfill': ['requestidlecallback'],
  pepjs: ['pointer'],
  'web-streams-polyfill': ['streams'],
  'web-animations-js': ['web-animation'],
  'smoothscroll-polyfill': ['css-scroll-behavior'],
  'focus-visible': ['css-focus-visible'],
  '@js-temporal/polyfill': ['temporal'],
  'temporal-polyfill': ['temporal'],
  'broadcast-channel': ['broadcastchannel'],
  '@oddbird/popover-polyfill': ['wf-popover'],
  'wicg-inert': ['wf-inert'],
  '@ungap/structured-clone': ['wf-structured-clone'],
  // CSS (PostCSS plugins transform or polyfill at build time)
  'css-has-pseudo': ['css-has'],
  'postcss-logical': ['css-logical-props'],
  'postcss-nesting': ['css-nesting'],
  'postcss-nested': ['css-nesting'],
  'postcss-media-minmax': ['css-media-range-syntax'],
  'postcss-focus-visible': ['css-focus-visible'],
  'postcss-focus-within': ['css-focus-within'],
  'postcss-relative-color-syntax': ['css-relative-colors'],
  'postcss-lab-function': ['css-lch-lab'],
  'postcss-oklab-function': ['css-lch-lab'],
  'postcss-color-function': ['css-color-function'],
  'postcss-cascade-layers': ['css-cascade-layers'],
  'postcss-custom-properties': ['css-variables'],
  'css-vars-ponyfill': ['css-variables'],
  'postcss-is-pseudo-class': ['css-matches-pseudo'],
  'postcss-dir-pseudo-class': ['css-dir-pseudo'],
  'postcss-image-set-function': ['css-image-set'],
  'postcss-preset-env': [
    'css-nesting',
    'css-media-range-syntax',
    'css-logical-props',
    'css-lch-lab',
    'css-relative-colors',
    'css-color-function',
    'css-cascade-layers',
    'css-matches-pseudo',
    'css-dir-pseudo',
    'css-image-set',
    'css-rrggbbaa',
  ],
  lightningcss: ['css-nesting', 'css-media-range-syntax', 'css-lch-lab', 'css-color-function', 'css-rrggbbaa', 'css-logical-props'],
  'viewport-units-buggyfill': ['viewport-units'],
  picturefill: ['picture', 'srcset'],
  'object-fit-images': ['object-fit'],
  stickyfill: ['css-sticky'],
  stickybits: ['css-sticky'],
}

/** JavaScript built-ins polyfilled by core-js (and tools bundling it) */
const CORE_JS = ['promises', 'promise-finally', 'array-flat', 'object-entries', 'object-values', 'pad-start-end', 'url', 'urlsearchparams', 'wf-structured-clone', 'wf-array-by-copy', 'wf-array-findlast', 'wf-array-group', 'wf-promise-withresolvers', 'wf-set-methods', 'wf-iterator-methods', 'wf-array-fromasync']
for (const name of ['core-js', 'core-js-pure', 'core-js-bundle', '@babel/polyfill', '@vitejs/plugin-legacy', 'babel-plugin-polyfill-corejs3']) {
  POLYFILL_PACKAGES[name] = CORE_JS
}

/** Features of polyfill services (polyfill.io-like URLs), by the names they use in `features=` */
const POLYFILL_SERVICE_FEATURES: Record<string, string[]> = {
  fetch: ['fetch'],
  promise: ['promises'],
  'promise.prototype.finally': ['promise-finally'],
  intersectionobserver: ['intersectionobserver'],
  resizeobserver: ['resizeobserver'],
  abortcontroller: ['abortcontroller'],
  url: ['url', 'urlsearchparams'],
  urlsearchparams: ['urlsearchparams'],
  textencoder: ['textencoder'],
  'array.prototype.flat': ['array-flat'],
  'array.prototype.flatmap': ['array-flat'],
  'object.entries': ['object-entries'],
  'object.values': ['object-values'],
  requestidlecallback: ['requestidlecallback'],
  smoothscroll: ['css-scroll-behavior'],
}
const POLYFILL_SERVICE_DEFAULT = ['promises', 'url', 'urlsearchparams', 'object-entries', 'object-values', 'array-flat']

/** Polyfill services in <script src>: returns the features they cover */
export function polyfillServiceFeatures(src: string): string[] | undefined {
  if (!/polyfill\.io|polyfill-fastly|cdnjs\.cloudflare\.com\/polyfill|polyfill\.alicdn|\/polyfill(\.min)?\.js\?features=/.test(src)) return undefined
  const m = src.match(/[?&]features=([^&"'\s]+)/)
  if (!m) return POLYFILL_SERVICE_DEFAULT
  const names = decodeURIComponent(m[1]!).toLowerCase().split(/[,|]/)
  const features = new Set<string>()
  for (const n of names) {
    if (n === 'default' || n.startsWith('es20') || n === 'es6') POLYFILL_SERVICE_DEFAULT.forEach(f => features.add(f))
    POLYFILL_SERVICE_FEATURES[n.replace(/\|.*$/, '')]?.forEach(f => features.add(f))
  }
  return [...features]
}

/**
 * CSS features that browsers without support just ignore, leaving a working (if less polished) page:
 * cosmetic properties, pseudo-elements, and media features that evaluate to false.
 * Only their CSS usages degrade gracefully (e.g. JS view transitions still need feature detection).
 */
export const GRACEFUL_CSS = new Set([
  'css-scrollbar',
  'css-selection',
  'css-marker-pseudo',
  'css-placeholder',
  'css-touch-action',
  'css-text-wrap-balance',
  'css-hyphens',
  'css-initial-letter',
  'css-backdrop-filter',
  'css-mixblendmode',
  'css-backgroundblendmode',
  'css-overscroll-behavior',
  'css-scroll-behavior',
  'css-snappoints',
  'css-content-visibility',
  'css-font-rendering-controls',
  'prefers-color-scheme',
  'prefers-reduced-motion',
  'css-media-interaction',
  'view-transitions',
  'cross-document-view-transitions',
  'css-image-set',
  'loading-lazy-attr',
  'srcset',
  'css-appearance',
  'wf-scrollbar-width',
  'wf-print-color-adjust',
  'wf-color-adjust',
])

/** APIs that are only hints or information: without support, setting or reading them has no harmful effect */
export const GRACEFUL_API = new Set(['wf-fetch-priority', 'wf-resource-size', 'wf-with'])

/** Global names used to feature-detect JS APIs (`'X' in window`, `typeof X`, `if (navigator.x)`…) */
/** Methods of page elements or built-in objects by caniuse feature, looked for on any object */
export const API_MEMBERS: Record<string, string[]> = {
  shadowdomv1: ['attachShadow'],
  fullscreen: ['requestFullscreen'],
  'view-transitions': ['startViewTransition'],
  dialog: ['showModal'],
  'web-animation': ['animate'],
  'array-flat': ['flat', 'flatMap'],
  'promise-finally': ['finally'],
  'pad-start-end': ['padStart', 'padEnd'],
}

export const API_IDENTIFIERS: Record<string, string[]> = {
  fetch: ['fetch'],
  promises: ['Promise'],
  abortcontroller: ['AbortController'],
  intersectionobserver: ['IntersectionObserver'],
  resizeobserver: ['ResizeObserver'],
  mutationobserver: ['MutationObserver'],
  broadcastchannel: ['BroadcastChannel'],
  serviceworkers: ['navigator.serviceWorker'],
  webworkers: ['Worker'],
  sharedworkers: ['SharedWorker'],
  websockets: ['WebSocket'],
  webgl: ['WebGLRenderingContext'],
  webgl2: ['WebGL2RenderingContext'],
  webgpu: ['navigator.gpu'],
  wasm: ['WebAssembly'],
  'async-clipboard': ['navigator.clipboard'],
  'custom-elementsv1': ['customElements'],
  shadowdomv1: ['attachShadow'],
  notifications: ['Notification'],
  geolocation: ['navigator.geolocation'],
  indexeddb: ['indexedDB'],
  urlsearchparams: ['URLSearchParams'],
  textencoder: ['TextEncoder', 'TextDecoder'],
  requestidlecallback: ['requestIdleCallback'],
  'web-share': ['navigator.share', 'navigator.canShare'],
  'payment-request': ['PaymentRequest'],
  webauthn: ['navigator.credentials', 'PublicKeyCredential'],
  pointer: ['PointerEvent'],
  'permissions-api': ['navigator.permissions'],
  'screen-orientation': ['screen.orientation'],
  fullscreen: ['requestFullscreen', 'fullscreenEnabled'],
  'wake-lock': ['navigator.wakeLock'],
  'web-bluetooth': ['navigator.bluetooth'],
  webusb: ['navigator.usb'],
  'web-serial': ['navigator.serial'],
  streams: ['ReadableStream', 'TransformStream'],
  'view-transitions': ['startViewTransition'],
  dialog: ['showModal', 'HTMLDialogElement'],
  temporal: ['Temporal'],
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Patterns revealing feature detection of a global name such as `IntersectionObserver` or `navigator.share` */
export function guardPatterns(ident: string): RegExp[] {
  const last = escapeRe(ident.split('.').pop()!)
  return [
    // 'IntersectionObserver' in window, 'share' in navigator
    new RegExp(`['"\`]${last}['"\`]\\s*\\bin\\s+(?:[\\w$.]+|\\()`),
    ...checksOf(`(?<![\\w$.])(?:(?:window|self|globalThis)\\??\\.)?${escapeRe(ident).replace(/\\\./g, '\\??\\.')}(?![\\w$])`),
    // navigator.clipboard?.writeText()
    new RegExp(`(?<![\\w$.])(?:(?:window|self|globalThis)\\.)?${escapeRe(ident)}\\?\\.`),
  ]
}

/** Same for a member of an object whose type is unknown: `list.moveBefore`, `(el as any).showPopover`, `el['x']` */
export function memberGuardPatterns(name: string): RegExp[] {
  const id = escapeRe(name)
  const object = `(?<![\\w$.])(?:\\([^()\\n]{1,60}\\)|[\\w$]+)(?:\\??\\.[\\w$]+|!(?=[.[])|\\[[^\\]\\n]{1,40}\\]|\\([^()\\n]{0,40}\\)){0,6}?`
  return [
    new RegExp(`['"\`]${id}['"\`]\\s*\\bin\\s+(?:[\\w$.]+|\\()`),
    new RegExp(`(?:\\bReflect\\.has|\\bObject\\.hasOwn|\\bhasOwnProperty(?:\\.call)?)\\((?:[^()'"\`\\n]{1,60},\\s*)?['"\`]${id}['"\`]\\s*\\)`),
    ...checksOf(`${object}!?(?:\\??\\.${id}(?![\\w$])|\\[['"\`]${id}['"\`]\\])`),
  ]
}

/** A check found by these patterns, without what only surrounds it: "typeof x", "x", "'x' in y" */
export function checkText(match: string): string {
  // The object of a compiled x?.y
  const compiled = /\(\s*[\w$]+\s*=\s*([^=]+?)\s*\)\s*(?:[!=]==?.*|\?\.?|&&)?$/.exec(match)
  if (compiled) return compiled[1]!
  const text = match
    .replace(/\s+/g, ' ')
    .replace(/^['"`] ?(?:[!=]==?|[<>]) ?(?=typeof\b)/, '')
    .replace(/^(?:undefined|null|void 0) ?[!=]==? ?(?!\()/, '')
    .replace(/^(?:(?:&&|\|\||if ?\(|!) ?)+/, '')
    .replace(/ ?(?:&&|\|\||\?\?|\?\.\(?|\?|\)? ?[!=]==?(?: ?(?:undefined|null|void))?|\)? ?[<>] ?['"`])$/, '')
    .replace(/ in \($/, ' in …')
    .trim()
  // The end of the condition
  return text.endsWith(')') && text.split(')').length > text.split('(').length ? text.slice(0, -1).trim() : text
}

/** What tells that a value is checked, not used: a comparison with its type or undefined, a negation, a condition */
function checksOf(ref: string): RegExp[] {
  return [
    // typeof x !== 'undefined' or, in minified code, typeof x<"u" and "function"==typeof x (but not the type "typeof x")
    new RegExp(`\\btypeof\\s*\\(?\\s*${ref}\\s*\\)?\\s*(?:[!=]==?|[<>]\\s*['"\`])`),
    new RegExp(`['"\`]\\s*(?:[!=]==?|[<>])\\s*typeof\\s+${ref}`),
    // if (!x), !!x
    new RegExp(`!\\s*${ref}(?=\\s*(?:[);,&|?:}\\n]|$))`),
    // x && …, x || other, x ?? other, x ? … : …, x?.(), x !== undefined
    new RegExp(`(?<!\\binstanceof\\s+)${ref}\\s*(?:&&|\\|\\||\\?\\?|\\?\\.\\(|\\?(?!\\s*[.?:;,)=])|[!=]==?\\s*(?:undefined|null|void)\\b)`),
    // null != x, void 0 === x
    new RegExp(`(?:\\bundefined|\\bnull|\\bvoid 0)\\s*[!=]==?\\s*${ref}(?!\\s*[.([])`),
    // x?.y compiled by TypeScript, Babel or a minifier: (_a = x) === null || …, null == (e = x) ? …, (e = x)?.y
    new RegExp(`\\(\\s*[\\w$]+\\s*=\\s*${ref}\\s*\\)\\s*(?:[!=]==?\\s*(?:null|undefined|void)\\b|\\?\\.|&&|\\?(?!\\s*[.?:;,)=]))`),
    new RegExp(`(?:\\bundefined|\\bnull|\\bvoid 0)\\s*[!=]==?\\s*\\(\\s*[\\w$]+\\s*=\\s*${ref}\\s*\\)`),
    // if (x), if (… && x)
    new RegExp(`(?:&&|\\|\\||\\bif\\s*\\()\\s*${ref}\\s*\\)`),
  ]
}
