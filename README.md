# Can I use… on my project?

What if [Can I use](https://caniuse.com) was tailored to your project(s)?

caniuse.com tells you whether a feature is available *in general*.
**caniuseonmyproject.com** tells you whether it is supported **by the browsers your project targets**:

- Define one or more projects, each with its browser targets as a [Browserslist](https://browsersl.ist) query:
  pick operating systems, or find and pick browsers with a minimum version (desktop, iOS, Android…), choose a preset,
  type a query, or paste/load your `package.json` or `.browserslistrc`. The picker shows what any query resolves to,
  and picking updates the query as little as possible (`defaults` → `defaults, ie >= 10, not firefox > 0`).
- Search ~1,450 features — the ~550 of caniuse plus ~900 more from [web-features](https://github.com/web-platform-dx/web-features)
  (MDN browser-compat-data, with their Baseline status): each one gets a verdict for the current project
  (supported / partial / not supported), the share of targeted users concerned by a gap,
  and the exact targeted versions that fail; sort by smallest gap to find the cheapest fixes.
- Keep an **inventory** of the features each project uses: star them manually, and/or
- **Audit the code** of a public GitHub repository (or a local folder): CSS, JS/TS and HTML sources are scanned
  for web platform features: ~150 curated patterns for caniuse features, plus ~3,000 generated from the
  MDN browser-compat-data keys of web-features (CSS properties/values/selectors/at-rules/functions, JS built-ins,
  Web APIs, events, HTML elements and attributes), with file/line evidence. The audit then compares
  **objective vs reality**:
  - the project's declared targets vs the Browserslist config found in the code (`package.json` / `.browserslistrc`),
  - the share of targeted users who can run the code, browser by browser, and which features break which versions,
  - build tooling (transpilers, prefixers, polyfills) to tell syntax that is compiled away from APIs that must exist.
  - how the code copes with unsupported features, which then degrade instead of breaking:
    **polyfills** (dependencies, imports, PostCSS plugins, polyfill services), **feature detection**
    (`@supports`, `CSS.supports()`, `'X' in window`, `typeof X`, `if (navigator.x)`…), CSS that browsers
    simply **ignore** (`scrollbar-color`, `::selection`…), or gaps marked as **handled** or **accepted** by hand.

  - what the **runtime dependencies** need: the packages imported by the code are audited too, recursively. The audit
    follows the module graph like a production browser bundler (`exports` conditions, `browser` field, `sideEffects`
    tree shaking), and scans only the files it reaches, in the version of the npm, pnpm or Yarn lockfile. Packages are
    read from the folder's `node_modules`, or from jsDelivr (never for private registries declared in `.npmrc` or the
    lockfile). Their JS syntax counts too, unless the build tool also transpiles dependencies. Packages used by a
    single other one are listed folded under it.

  The result shows, version by version, **where the code works**, targeted or not, and can turn it into targets. Targets in
  which the code breaks are red in the target picker; each browser version has a page listing the **missing features and
  the options to support it**: build plugins, polyfills or alternatives, merged from
  [core-js](https://github.com/zloirock/core-js), [cssdb](https://github.com/csstools/cssdb), caniuse links and a curated
  list, as no single directory exists.

  Everything is scanned by default (up to 2,000 files, styles and scripts first); each project can **exclude files** with
  `.gitignore`-like patterns, e.g. `*.html` for the thousands of pages of a static site, or
  `node_modules/name/` for a dependency that does not reach browsers. Exclusions are **suggested** too: saved web pages, files ignored by
  Git, compiled files, examples, and code importing Node.js modules. The files to scan are **shown for approval** first,
  and update as the exclusions are edited. In Chromium browsers a local folder is opened with `showDirectoryPicker()`,
  which reads `node_modules` only for the packages needed; others confirm the file count of the whole folder first.
  A menu on each feature corrects the audit (false positive, missed feature) or settles its gaps (handled, accepted: shown as **acknowledged**), and survives
  later audits. Everything runs in the browser (GitHub API, 2 requests per audit).
- **Told when the repository changed** since its audit, in a way that may change its result: files it scans, version of an audited
  dependency (from the lockfile, or the ranges of `package.json` without one), targets or build tools. One click updates the audit.
  Checked when the project is open, at most every 10 minutes (GitHub API, 1 or 2 requests, up to 5 for large changes).
  Also told when the detection was improved since the audit (`DETECTION_VERSION` in `src/audit/scan.ts`, to bump when rules are fixed).
- Projects stay in your browser (`localStorage`). Export/import them as JSON, or share one with a link.

## Development

Vite + vanilla TypeScript + Web Components (no framework).

```bash
npm install
npm run dev      # starts Vite
npm test         # unit tests (vitest)
npm run build    # typechecks, builds to dist/
npm run deploy   # tests, builds and publishes the site
```

Support data is **fetched live by the browser** on each visit (revalidated through the HTTP cache), never copied
into the site, so it is always as fresh as its sources:

- caniuse: `cdn.jsdelivr.net/npm/caniuse-db/fulldata-json/data-2.0.json` (~180 KB brotli),
  also fed to Browserslist so that queries resolve against current browser versions;
- web-features: `cdn.jsdelivr.net/npm/web-features/data.json` (~290 KB brotli);
- MDN browser-compat-data browser files for Opera, Opera Android and Samsung Internet, to derive their
  support from Chrome's through their Blink version.

Dependency code comes from `cdn.jsdelivr.net/npm` and file lists from `data.jsdelivr.com`. As a published version never
changes, the features needed by each of its files are cached in IndexedDB and reused by all projects, until the detection
rules change (bump `SCAN_VERSION` in `scan.ts` when changing how files are scanned or parsed).

Known limits of the dependency audit: tree shaking stops at files (all of a used file counts), runtimes that frameworks
add without an import in the sources (e.g. Next.js's own client) are not seen, nor are scripts loaded from a CDN, and
`bun.lock` is not read (the latest version allowed by `package.json` is audited instead).

The `caniuse-db` and `web-features` npm packages are dev dependencies used by the tests only.

```
src/
  audit/       detection rules (curated + generated from MDN keys), mitigations, file filter, scanner, sources, declared-vs-reality,
               dependencies (lockfiles, module resolution, graph walk, scan cache)
  data/        live data loading, caniuse & web-features conversion, support engine, Browserslist targets, search
  state/       store: projects (localStorage), UI state, support cache
  components/  custom elements (shadow DOM): ciu-app, ciu-project-editor, ciu-feature-list, ciu-feature-detail, ciu-audit-view
  styles/      global tokens (light/dark) and styles shared by components
```

## Deployment

`npm run deploy` tests and builds the site locally, then sends `dist/` to Netlify (once signed in with `npx netlify-cli login`).
Netlify builds nothing itself: pushing to GitHub does not publish.

Support data © [caniuse.com](https://caniuse.com) by Alexis Deveria, licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/);
[web-features](https://github.com/web-platform-dx/web-features) and [MDN browser-compat-data](https://github.com/mdn/browser-compat-data), CC0.
