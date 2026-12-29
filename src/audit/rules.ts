/**
 * Heuristic detection rules mapping source code patterns to caniuse feature ids.
 *
 * - `lang`: which kind of file the rule applies to.
 * - `kind`: "syntax" features are usually transpiled by build tools (Babel, TypeScript, esbuild,
 *   PostCSS…), so their presence in sources does not necessarily reach browsers as-is.
 * - `block`: for CSS, the pattern is tested on each rule block `{…}` instead of each line,
 *   and every pattern of `all` must match the same block.
 */
export type Lang = 'css' | 'js' | 'html'
export type RuleKind = 'syntax' | 'api' | 'css' | 'html' | 'format'

export interface Rule {
  feature: string
  lang: Lang[]
  kind: RuleKind
  pattern: RegExp
  /** Additional patterns that must all match the same CSS block */
  all?: RegExp[]
  block?: boolean
  /** Set when the rule only knows the name of an API member, which other code may use for something else */
  member?: Member
  /** Standard API looked for, e.g. "HTMLCanvasElement.requestPaint" */
  api?: string
}

/** Name of an API member, called on an object whose type is unknown */
export interface Member {
  name: string
  /** Member of page elements, events or built-in objects, which are used without naming their API */
  common: boolean
  /** Lowercase start of words that tell the API is used ("xr" for XRSession, "filesystem"…) */
  context: string[]
}

const CSS: Lang[] = ['css']
const CSS_HTML: Lang[] = ['css', 'html']
const JS: Lang[] = ['js']
const JS_HTML: Lang[] = ['js', 'html']
const HTML: Lang[] = ['html']
const ANY: Lang[] = ['css', 'js', 'html']

const css = (feature: string, pattern: RegExp, lang = CSS_HTML): Rule => ({ feature, lang, kind: 'css', pattern })
const api = (feature: string, pattern: RegExp, lang = JS_HTML): Rule => ({ feature, lang, kind: 'api', pattern })
const syntax = (feature: string, pattern: RegExp, lang = JS): Rule => ({ feature, lang, kind: 'syntax', pattern })
const html = (feature: string, pattern: RegExp): Rule => ({ feature, lang: HTML, kind: 'html', pattern })

export const RULES: Rule[] = [
  // ---- CSS layout ----
  css('flexbox', /display\s*:\s*(inline-)?flex\b/),
  { feature: 'flexbox-gap', lang: CSS, kind: 'css', block: true, pattern: /display\s*:\s*(inline-)?flex\b/, all: [/(^|[;{\s])(row-|column-)?gap\s*:/] },
  css('css-grid', /display\s*:\s*(inline-)?grid\b|grid-template(-areas|-columns|-rows)?\s*:/),
  css('css-subgrid', /grid-template-(columns|rows)\s*:\s*subgrid/),
  css('css-sticky', /position\s*:\s*sticky/),
  css('css-container-queries', /@container\b|container(-type)?\s*:\s*[\w-]*\s*(inline-size|size)\b/),
  css('css-container-query-units', /\d(cqw|cqh|cqi|cqb|cqmin|cqmax)\b/),
  css('css-logical-props', /(margin|padding|border|inset)-(inline|block)(-start|-end)?\s*:|(min-|max-)?(inline|block)-size\s*:/),
  css('intrinsic-width', /:\s*[^;{}]*\b(min-content|max-content|fit-content)\b/),
  css('css-display-contents', /display\s*:\s*contents\b/),
  css('multicolumn', /(^|[;{\s])(column-(count|width)|columns)\s*:/),
  css('object-fit', /object-(fit|position)\s*:/),

  // ---- CSS selectors ----
  css('css-has', /:has\(/),
  css('css-matches-pseudo', /:is\(/),
  css('css-not-sel-list', /:not\([^)]*,/),
  css('css-focus-visible', /:focus-visible\b/),
  css('css-focus-within', /:focus-within\b/),
  css('css-placeholder', /::placeholder\b/),
  css('css-placeholder-shown', /:placeholder-shown\b/),
  css('css-selection', /::selection\b/),
  css('css-dir-pseudo', /:dir\(/),
  css('css-marker-pseudo', /::marker\b/),
  css('css-optional-pseudo', /:(optional|required)\b/),
  css('css-in-out-of-range', /:(in|out-of)-range\b/),
  css('css-default-pseudo', /:default\b/),
  css('css-indeterminate-pseudo', /:indeterminate\b/),
  css('css-first-letter', /::?first-letter\b/),

  // ---- CSS at-rules & cascade ----
  // Nesting: a selector starting with & inside a plain .css file (preprocessors compile it away)
  { feature: 'css-nesting', lang: CSS, kind: 'css', pattern: /^\s*&\s*[.:#[>+~\w]/m },
  css('css-cascade-layers', /@layer\b/),
  css('css-cascade-scope', /@scope\b/),
  css('css-at-counter-style', /@counter-style\b/),
  css('css-media-range-syntax', /@media[^{]*\(\s*[\w-]+\s*[<>]=?|@media[^{]*[<>]=?\s*[\w-]+\s*\)/),
  css('prefers-color-scheme', /prefers-color-scheme/, ANY),
  css('prefers-reduced-motion', /prefers-reduced-motion/, ANY),
  css('css-media-interaction', /\((any-)?(hover|pointer)\s*:/),
  css('css-featurequeries', /@supports\b/),
  css('css-unset-value', /:\s*unset\s*[;}!]/),
  css('css-revert-value', /:\s*revert\s*[;}!]/),
  css('css-all', /(^|[;{\s])all\s*:\s*(initial|inherit|unset|revert)/),

  // ---- CSS values & units ----
  css('css-variables', /var\(--|(^|[;{\s])--[\w-]+\s*:/),
  css('calc', /calc\(/),
  css('css-math-functions', /\b(clamp|min|max)\(/, CSS),
  css('viewport-units', /\d(vh|vw|vmin|vmax)\b/),
  css('viewport-unit-variants', /\d(dvh|svh|lvh|dvw|svw|lvw|dvb|svb|lvb|dvi|svi|lvi)\b/),
  css('css-env-function', /env\(\s*safe-area/),
  css('css-rrggbbaa', /#([0-9a-fA-F]{4}|[0-9a-fA-F]{8})\b(?![\w-])/, CSS),
  css('css-lch-lab', /\b(ok)?(lab|lch)\(/),
  css('css-color-function', /[:\s]color\(\s*(srgb|display-p3|rec2020|a98-rgb|prophoto-rgb|xyz)/),
  css('css-relative-colors', /\b(rgb|hsl|hwb|lab|lch|oklab|oklch|color)\(\s*from\s/),
  css('css-conic-gradients', /conic-gradient\(/),
  css('css-image-set', /image-set\(/),

  // ---- CSS visual ----
  css('css-backdrop-filter', /backdrop-filter\s*:/),
  css('css-filters', /(^|[;{\s])filter\s*:\s*[a-z-]+\(/),
  css('css-clip-path', /clip-path\s*:/),
  css('css-masks', /(^|[;{\s])mask(-image|-size|-position|-repeat)?\s*:/),
  css('css-mixblendmode', /mix-blend-mode\s*:/),
  css('css-backgroundblendmode', /background-blend-mode\s*:/),
  css('css-shapes', /shape-outside\s*:/),
  css('css-scrollbar', /scrollbar-(width|color)\s*:/),
  css('css-appearance', /(^|[;{\s])appearance\s*:/),
  css('css-text-wrap-balance', /text-wrap(-style)?\s*:\s*(balance|pretty)/),
  css('css-line-clamp', /line-clamp\s*:/),
  css('css-hyphens', /hyphens\s*:\s*auto/),
  css('css-initial-letter', /initial-letter\s*:/),
  css('css-content-visibility', /content-visibility\s*:/),
  css('css-overscroll-behavior', /overscroll-behavior(-[xy]|-inline|-block)?\s*:/),
  css('css-scroll-behavior', /scroll-behavior\s*:\s*smooth/),
  css('css-snappoints', /scroll-snap-(type|align)\s*:/),
  css('css-anchor-positioning', /anchor-name\s*:|position-anchor\s*:|anchor\(/),
  css('css-touch-action', /touch-action\s*:/),
  css('css-font-rendering-controls', /font-display\s*:/),
  css('font-unicode-range', /unicode-range\s*:/),
  css('variable-fonts', /font-variation-settings\s*:/),
  { feature: 'woff2', lang: CSS_HTML, kind: 'format', pattern: /\.woff2\b/ },
  css('view-transitions', /view-transition-name\s*:|::view-transition/),
  css('cross-document-view-transitions', /@view-transition\b/),

  // ---- JavaScript syntax (often transpiled) ----
  syntax('es6-module', /^\s*(import\s[^(]|export\s+(default|const|function|class|\{))/m),
  syntax('es6-module-dynamic-import', /\bimport\(\s*['"`]/),
  syntax('async-functions', /\basync\s+(function\b|\(|[\w$]+\s*=>)|\bawait\s/),
  syntax('arrow-functions', /=>\s*[{(\w$]/),
  syntax('es6-class', /^\s*(export\s+(default\s+)?)?class\s+[\w$]+/m),
  syntax('bigint', /\bBigInt\(|\b\d+n\b/),
  syntax('js-regexp-lookbehind', /\(\?<[=!]/),
  syntax('template-literals', /`[^`]*\$\{/),

  // ---- JavaScript APIs (need native support or polyfills) ----
  api('fetch', /\bfetch\(/, JS_HTML),
  api('promises', /\bnew Promise\b|\bPromise\.(all|resolve|reject|race)\b/),
  api('promise-finally', /\.finally\(/),
  api('abortcontroller', /\bAbortController\b/),
  api('intersectionobserver', /\bIntersectionObserver\b/),
  api('resizeobserver', /\bResizeObserver\b/),
  api('mutationobserver', /\bMutationObserver\b/),
  api('broadcastchannel', /\bBroadcastChannel\b/),
  api('serviceworkers', /serviceWorker\.register\(/),
  api('webworkers', /new\s+Worker\(/),
  api('sharedworkers', /new\s+SharedWorker\(/),
  api('websockets', /new\s+WebSocket\(/),
  api('webgl', /getContext\(\s*['"](experimental-)?webgl['"]/),
  api('webgl2', /getContext\(\s*['"]webgl2['"]/),
  api('webgpu', /navigator\.gpu\b/),
  api('wasm', /\bWebAssembly\./),
  api('async-clipboard', /navigator\.clipboard\b/),
  api('custom-elementsv1', /customElements\.define\(/),
  api('shadowdomv1', /\.attachShadow\(/),
  api('notifications', /Notification\.requestPermission|new\s+Notification\(/),
  api('geolocation', /navigator\.geolocation\b/),
  api('indexeddb', /\bindexedDB\./),
  api('namevalue-storage', /\b(localStorage|sessionStorage)\b/),
  api('url', /new\s+URL\(/),
  api('urlsearchparams', /\bURLSearchParams\b/),
  api('textencoder', /\bText(En|De)coder\b/),
  api('requestidlecallback', /\brequestIdleCallback(\?\.)?\(/),
  api('web-share', /navigator\.share(\?\.)?\(/),
  api('payment-request', /\bPaymentRequest\b/),
  api('webauthn', /navigator\.credentials\.(create|get)\(/),
  api('pointer', /\bPointerEvent\b|['"]pointer(down|up|move|enter|leave|cancel)['"]|onpointer(down|up|move)/),
  api('permissions-api', /navigator\.permissions\b/),
  api('screen-orientation', /screen\.orientation\b/),
  api('fullscreen', /\.requestFullscreen(\?\.)?\(/),
  api('wake-lock', /navigator\.wakeLock\b/),
  api('web-bluetooth', /navigator\.bluetooth\b/),
  api('webusb', /navigator\.usb\b/),
  api('web-serial', /navigator\.serial\b/),
  api('streams', /\b(Readable|Writable|Transform)Stream\b/),
  api('web-animation', /\.animate\(\s*\[/),
  api('view-transitions', /\.startViewTransition(\?\.)?\(/),
  api('array-flat', /\.flat(Map)?\(/),
  api('object-entries', /\bObject\.(entries|fromEntries)\(/),
  api('object-values', /\bObject\.values\(/),
  api('pad-start-end', /\.pad(Start|End)\(/),
  api('temporal', /\bTemporal\.(Now|PlainDate|ZonedDateTime|Instant|Duration)\b/),

  // ---- HTML ----
  html('dialog', /<dialog\b/),
  { feature: 'dialog', lang: JS, kind: 'api', pattern: /\.showModal(\?\.)?\(/ },
  html('details', /<details\b/),
  html('template', /<template\b/),
  html('datalist', /<datalist\b/),
  html('picture', /<picture\b/),
  html('srcset', /\bsrcset\s*=/),
  html('loading-lazy-attr', /\bloading\s*=\s*["']?lazy/),
  html('input-datetime', /type\s*=\s*["']?(date|time|datetime-local|month|week)\b/),
  html('input-color', /type\s*=\s*["']?color\b/),
  html('import-maps', /type\s*=\s*["']importmap["']/),
  { feature: 'es6-module', lang: HTML, kind: 'html', pattern: /<script[^>]+type\s*=\s*["']module["']/ },

  // ---- Media formats ----
  { feature: 'webp', lang: ANY, kind: 'format', pattern: /\.webp\b/ },
  { feature: 'avif', lang: ANY, kind: 'format', pattern: /\.avif\b/ },
]

export const LANG_BY_EXTENSION: Record<string, Lang> = {
  css: 'css',
  scss: 'css',
  sass: 'css',
  less: 'css',
  styl: 'css',
  pcss: 'css',
  js: 'js',
  mjs: 'js',
  cjs: 'js',
  jsx: 'js',
  ts: 'js',
  mts: 'js',
  cts: 'js',
  tsx: 'js',
  html: 'html',
  htm: 'html',
  // Single-file components mix the three
  vue: 'html',
  svelte: 'html',
  astro: 'html',
}

/** Extensions processed by CSS preprocessors, where `&` nesting is compiled away */
export const PREPROCESSED_CSS = new Set(['scss', 'sass', 'less', 'styl'])
