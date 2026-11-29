# Can I use… on my project?

What if [Can I use](https://caniuse.com) was tailored to your project(s)?

caniuse.com tells you whether a feature is available *in general*.
**caniuseonmyproject.com** tells you whether it is supported **by the browsers your project targets**:

- Define one or more projects, each with its browser targets as a [Browserslist](https://browsersl.ist) query
  (pick a preset, type a query, or paste/load your `package.json` or `.browserslistrc`).
- Search the ~550 caniuse features: each one gets a verdict for the current project
  (supported / partial / not supported), the share of targeted users with full support,
  and the exact targeted versions that fail.
- Star the features your project uses to get a project-wide summary.
- Projects stay in your browser (`localStorage`). Export/import them as JSON, or share one with a link.

## Development

Vite + vanilla TypeScript + Web Components (no framework).

```bash
npm install
npm run dev      # packs caniuse data, then starts Vite
npm test         # unit tests (vitest)
npm run build    # packs data, typechecks, builds to dist/
```

`scripts/build-data.mjs` packs `caniuse-db`'s full data into `public/data/caniuse.json`
(support stats run-length encoded per browser version, ~185 KB gzipped).
Update the data with `npm update caniuse-db browserslist` and rebuild.

```
src/
  data/        caniuse types, support engine, Browserslist targets, search
  state/       store: projects (localStorage), UI state, support cache
  components/  custom elements (shadow DOM): ciu-app, ciu-project-editor, ciu-feature-list, ciu-feature-detail
  styles/      global tokens (light/dark) and styles shared by components
```

## Deployment

Netlify builds the site with `netlify.toml` (`npm run build`, publishes `dist/`).

Support data © [caniuse.com](https://caniuse.com) by Alexis Deveria, licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
