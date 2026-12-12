# Changelog

## 0.3.2

### Patch Changes

- 69b9229: Fix HTTP 500 errors when serving Pages over HTTPS with `http2: true` in `adjustDevServerConfig`. Rocket now skips HTTP/2 pseudo-headers when creating the web Request.
- db0b50d: Load Lit hydration support before a Page's client code. Rocket loaded it only when the first `hydrate:*` component resolved, so an element that a `js client` block imported directly or through a dependency upgraded without it and rendered a second copy of its template into its server-rendered shadow root. Pages with server-rendered Registered Components now get a module script for hydration support ahead of their client code, and `@lit-labs/ssr-client` is a declared dependency. Pages that imported `@lit-labs/ssr-client/lit-element-hydrate-support.js` themselves as a workaround can drop that import.

## 0.3.1

### Patch Changes

- ff8494b: Keep the source order of stylesheets in `rocket build`. Vite moved the bundled Atlas Layout CSS behind Public Asset stylesheets such as a site theme from `siteData.stylesheets`, so the theme lost the cascade in the build while `rocket start` looked right. The bundled CSS now goes where the first bundled stylesheet was.

## 0.3.0

### Minor Changes

- e488c90: Add a `cloudflare()` adapter for sites that deploy static Rocket Pages next to an existing
  Cloudflare Worker. `rocket start` runs the Worker from the site's `wrangler.jsonc` on the same
  origin and port as the Pages, and hands it the paths in `assets.run_worker_first`. `rocket build`
  checks that `assets.directory` matches the build output, writes `.assetsignore`, and writes
  `urlLifecycle.redirects` to `_redirects`. Server-rendered Pages are not supported by this adapter
  yet. Adapters can now adjust the dev server through an optional
  `adjustDevServerConfig(config, context)` hook. Wrangler `^4.162.0` is an optional peer dependency,
  loaded only by this adapter.

### Patch Changes

- 847924b: Add `pageData.setWebAwesomeIconLibrary(library)`. Layouts can point Web Awesome's `default` icon
  library at a configured Icon Library, so `wa-icon` elements created by browser components, for
  example in `@open-wc/components`, load SVGs from `/_rocket/wa-icons/{library}/{name}.svg` instead of
  Font Awesome's CDN. The development server serves any icon of that library, and static builds
  publish the whole library (about 2,000 SVG files for Bootstrap Icons). Font Awesome-only names and
  variants stop resolving on Pages that opt in.
- d2fdb53: Update dependencies, including `@web/dev-server` 1.0, `@sparticuz/chromium` 153, `es-module-lexer` 3 and `puppeteer-core` 25.17. Demo export names are now read from the new `es-module-lexer` export shape.

## 0.2.1

### Patch Changes

- 577b522: Resolve generated Markdown Page rendering, browser assets, and default Icon Library dependencies
  through Rocket so Site Authors do not need to install Rocket's transitive dependencies directly and
  linked Rocket installations load their modules and styles correctly. Prefer compatible Lit and Web
  Awesome packages from the Site Author project to avoid duplicate browser module registrations, and
  honor browser ESM package conditions when sharing project dependencies.

## 0.2.0

### Minor Changes

- cf8eecd: Add a full blog system on top of Page Collections:
  - **Page Feeds**: archive Pages can export `feed` to publish a Page Collection as an Atom feed at `<page path>/feed.xml`, served in development and emitted during static builds.
  - **Static Params**: parameterized static JavaScript Pages can export `staticParams` to enumerate concrete output documents (for example one tag archive per tag) that build statically and join the Sitemap.
  - **Atlas blog layouts**: `atlasPostLayout` renders posts with a byline (date, authors, tag links) and `atlasBlogIndexLayout` renders the paginated post list with feed link, both exported from `@rocket/js/layouts/atlasBlog.js`.

- 1d98f7c: Add Atlas Layout Head Content to documentation, hero, blog post, blog index, and not-found layouts. Shared layout data can now define a synchronous `headContent` callback that receives the current `PageData` and returns trusted Lit markup appended at the end of `<head>`.

  Rename the document helper's direct head fragment option from `headerContent` to `headContent`. The obsolete name is removed without a compatibility alias.

- 60e2434: Reliability, correctness, and cleanup pass across the framework.

  CLI:
  - `rocket --help` now shows the `rocket` name, version, and command descriptions.
  - Expected errors print a clean message instead of a stack trace (set `ROCKET_DEBUG=1` for the full error).
  - Missing `rocket-config.js` now suggests `npx rocket init` instead of failing with `ERR_MODULE_NOT_FOUND`.
  - `rocket build --output-dir` refuses to write (and clear) directories outside the project root on every build path.
  - `rocket start` now observes the dev-server child process: crashes no longer leave a hung parent, restarts wait for the old process to exit before respawning, and SIGINT/SIGTERM shut down cleanly and restore the terminal.

  Core pipeline:
  - `node_modules` is excluded from Page discovery again (the guard was unreachable with the default empty `excludeRegex`).
  - `PageData` copies Page Metadata per render, so setting `pageData.title` no longer mutates the shared Page Registry across requests.
  - Titles derived from paths with a trailing slash (e.g. `/docs/`) no longer fall back to `Home`.
  - The generated `import { html } from 'lit'` detection now parses the module instead of using a regex that false-positived on imports like `htmlEscape`.
  - A ```js demo code block without exports now reports a clear authoring error instead of crashing.
  - `demo label="..."` code blocks are now consistently detected for Standalone Demo URLs.
  - Dynamic paths (e.g. `/blog/:slug/`) no longer clobber their parent menu entry.
  - Invalid Registered Component `loading` values now fail with an error naming the component.
  - `includeGlobs` is validated and the user config object is no longer mutated; config import works on Windows via file URLs.
  - `treeFromPages` page trees are computed lazily and route `URLPattern`s are cached per route path.

  Components and hydration:
  - `hydrate:onHover` now actually hydrates (it was parsed but never wired).
  - Click/focus/hover hydration triggers now match light-DOM descendants of the host element.
  - The hydration loader no longer leaks a `MediaQueryList` listener per element, and cleanup runs whenever any element hydrated.
  - `rocket-drawer` closed state is removed from the tab order and accessibility tree, closes on Escape, and manages focus.
  - `rocket-social-link` validates the icon name, caches SVG file reads, and lists supported names in its error.
  - The Social Preview Playground prefers the selected Page's title/description, debounces typing, and skips redundant iframe reloads and `history.replaceState` calls.
  - The markdown import hook sends module-dependency messages explicitly fire-and-forget (awaiting a reply can deadlock Node's module-hooks thread), and `makeAsyncPort`'s `sendAndWait` now returns the reply promise instead of a resolvers object.

  Layouts and generated output:
  - The default layout uses `<nav aria-label="Site">` and `<main>` landmarks; `defaultHtmlMenu` renders valid nested lists and no-link sections as text. `treeToHtml` item functions now receive the rendered child list as a fifth argument and must place it inside the returned item.
  - The Atlas hero layout no longer injects a hardcoded `/examples` nav link when `navLinks` is not configured.
  - The Atlas 404 layout reuses the shared header logo renderer (correct alt text) and guards against a missing logo.
  - Social Preview Image builds reuse one Chromium instance across captures, and Linux falls back to a locally installed browser when the bundled Chromium is unavailable.
  - Redirect sources/targets containing whitespace are rejected at config time (they would corrupt Netlify `_redirects`).
  - The dev server caches Public Asset discovery instead of re-walking `public/` on every request.

## 0.1.2

### Patch Changes

- 990eaf2: Add project-owned stylesheet hooks to Atlas layout data and wire `rocket init` to scaffold a central theme stylesheet. The initializer also supports an explicit `--yes` path for converting CommonJS package metadata to ESM, and the docs now cover constrained dev-server fallbacks and curl Page smoke tests.

## 0.1.1

### Patch Changes

- 2a8a631: Harden rocket init for Atlas docs starters and existing Rocket sites, add demo/icon helpers, start flags, and standalone demo build validation.

Rocket uses Changesets for release notes. Public package changes should include a changeset so the
release PR can update this file with the final version and package notes.

## 0.1.0

- Starts Rocket's current public alpha as `@rocket/js`.
- Marks the package as alpha before `1.0.0`.
- Introduces the AI-assisted setup path, explicit Page config docs, static output docs, and Web
  Component documentation examples.
