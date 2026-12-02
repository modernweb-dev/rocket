/** @typedef {'markdown' | 'javascript'} LoadedPageModuleKind */
/** @typedef {import('@rocket/js/types.js').Components} Components */
/** @typedef {import('@rocket/js/types.js').JavaScriptPageResult} JavaScriptPageResult */
/** @typedef {import('@rocket/js/types.js').JsPage} JsPage */
/** @typedef {import('@rocket/js/types.js').JsPageContext} JsPageContext */
/**
 * @typedef {((components: Components) => string | Promise<string>) & {
 *   hydrationSupportSpecifier?: string;
 * }} ParseComponents
 */
/**
 * @typedef {{
 *   _hydrationScript?: string;
 *   _hydrationSupportSpecifier?: string;
 *   _hasBrowserLoadedComponents?: boolean;
 * }} ComponentPageData
 */

/**
 * @param {{
 *   kind: LoadedPageModuleKind;
 *   module: unknown;
 *   parseComponents?: ParseComponents;
 * }} options
 */
export function normalizeLoadedPageModule({ kind, module, parseComponents }) {
  if (kind === 'markdown') {
    return normalizeMarkdownPageModule(module, { parseComponents });
  }
  if (kind === 'javascript') {
    return normalizeJavaScriptPageModule(module, { parseComponents });
  }
  throw new Error(`Unsupported Loaded Page Module kind: ${kind}`);
}

/**
 * @param {unknown} module
 * @param {{ parseComponents?: ParseComponents }} [options]
 */
export function normalizeMarkdownPageModule(module, { parseComponents } = {}) {
  const rawModule =
    /** @type {{ contentFn?: unknown; components?: Components } | null | undefined} */ (module);
  return {
    kind: /** @type {'markdown'} */ ('markdown'),
    contentFn: normalizeMarkdownPageContent(rawModule, { parseComponents }),
  };
}

/**
 * @param {unknown} module
 * @param {{ parseComponents?: ParseComponents }} [options]
 */
export function normalizeJavaScriptPageModule(module, { parseComponents } = {}) {
  return {
    kind: /** @type {'javascript'} */ ('javascript'),
    body: normalizeJavaScriptPageBody(module, { parseComponents }),
  };
}

/**
 * @param {unknown} module
 * @param {{ parseComponents?: ParseComponents }} options
 */
function normalizeJavaScriptPageBody(module, { parseComponents }) {
  const rawModule =
    /** @type {{ default?: unknown; content?: unknown; components?: Components }} */ (module);
  const body = rawModule?.default || rawModule?.content;
  const components = rawModule?.components;
  if (!parseComponents || typeof body !== 'function' || !components) {
    return body;
  }
  const pageBody = /** @type {JsPage} */ (body);
  /** @type {(request: Request, context: JsPageContext) => Promise<JavaScriptPageResult>} */
  const renderHydratedJavaScriptPage = async (request, { params, pageData, adapterContext }) => {
    await applyComponents(pageData, components, parseComponents);
    return pageBody(request, { params, pageData, adapterContext });
  };
  return renderHydratedJavaScriptPage;
}

/**
 * @param {{ contentFn?: unknown; components?: Components } | null | undefined} rawModule
 * @param {{ parseComponents?: ParseComponents }} options
 */
function normalizeMarkdownPageContent(rawModule, { parseComponents }) {
  const contentFn = rawModule?.contentFn;
  const components = rawModule?.components;
  if (!parseComponents || typeof contentFn !== 'function' || !components) {
    return contentFn;
  }
  /** @type {(pageData: ComponentPageData, layout: unknown) => Promise<unknown>} */
  const renderMarkdownPage = async (pageData, layout) => {
    await applyComponents(pageData, components, parseComponents);
    return contentFn(pageData, layout);
  };
  return renderMarkdownPage;
}

/**
 * @param {ComponentPageData} pageData
 * @param {Components} components
 * @param {ParseComponents} parseComponents
 */
async function applyComponents(pageData, components, parseComponents) {
  pageData._hasBrowserLoadedComponents = hasBrowserLoadedComponents(components);
  pageData._hydrationScript = await parseComponents(components);
  // Server-rendered Lit components need hydration support before any client code defines them.
  pageData._hydrationSupportSpecifier = hasServerRenderedComponents(components)
    ? parseComponents.hydrationSupportSpecifier
    : undefined;
}

/**
 * @param {Components} components
 */
function hasServerRenderedComponents(components) {
  return Object.values(components).some(
    component =>
      component.loading === 'server' ||
      (typeof component.loading === 'string' && component.loading.startsWith('hydrate:')),
  );
}

/**
 * @param {Components} components
 */
function hasBrowserLoadedComponents(components) {
  return Object.values(components).some(
    component =>
      component.loading === 'client' ||
      (typeof component.loading === 'string' && component.loading.startsWith('hydrate:')),
  );
}
