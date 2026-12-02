---
'@rocket/js': patch
---

Load Lit hydration support before a Page's client code. Rocket loaded it only when the first `hydrate:*` component resolved, so an element that a `js client` block imported directly or through a dependency upgraded without it and rendered a second copy of its template into its server-rendered shadow root. Pages with server-rendered Registered Components now get a module script for hydration support ahead of their client code, and `@lit-labs/ssr-client` is a declared dependency. Pages that imported `@lit-labs/ssr-client/lit-element-hydrate-support.js` themselves as a workaround can drop that import.
