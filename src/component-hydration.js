/**
 * @typedef {import('@rocket/js/types.js').Components} Components
 * @typedef {Record<string, CustomElementConstructor>} ComponentModule
 * @typedef {(file: string) => Promise<ComponentModule>} LoadComponentModule
 * @typedef {(file: string) => string} ResolveBrowserImport
 * @typedef {((components: Components) => Promise<string>) & { hydrationSupportSpecifier: string }} ParseComponents
 */

/**
 * @param {{
 *   customElementsRegistry?: CustomElementRegistry;
 *   loadComponentModule: LoadComponentModule;
 *   resolveBrowserImport: ResolveBrowserImport;
 *   hydrationLoaderSpecifier: string;
 * }} options
 * @returns {ParseComponents} Generates a Page's component loading code. Its
 *   `hydrationSupportSpecifier` names the browser module that installs Lit hydration support,
 *   which is the Hydration Loader.
 */
export function createComponentHydration({
  customElementsRegistry,
  loadComponentModule,
  resolveBrowserImport,
  hydrationLoaderSpecifier,
}) {
  /** @param {Components} components */
  async function parseComponents(components) {
    const serverOnlyComponents = [];
    const clientComponents = [];
    const hydratedComponents = [];
    for (const [name, { file, className, loading }] of Object.entries(components)) {
      if (loading === 'server') {
        const module = await loadComponentModule(file);
        serverOnlyComponents.push({ name, file, className, module });
      } else if (loading === 'client') {
        clientComponents.push({ name, file, className });
      } else if (isHydrateLoading(loading)) {
        const module = await loadComponentModule(file);
        hydratedComponents.push({
          name,
          file,
          className,
          module,
          strategy: loading.slice('hydrate:'.length),
        });
      } else {
        throw new Error(
          `Registered Component "${name}" has an invalid loading value ${JSON.stringify(
            loading,
          )}. Use 'server', 'client', or 'hydrate:<strategy>'.`,
        );
      }
    }

    const registry = customElementsRegistry || customElements;
    // The @lit-labs/ssr-dom-shim registry keeps definitions between renders;
    // spec-compliant registries have no such internals to reset.
    registry.__definitions?.clear();
    // @ts-ignore
    registry.__reverseDefinitions?.clear();
    for (const component of serverOnlyComponents.concat(hydratedComponents)) {
      if (!component.module[component.className]) {
        throw new Error(
          `Component ${component.name} does not export a class named ${component.className}`,
        );
      }
      registry.define(component.name, component.module[component.className]);
    }

    let clientCode = clientComponents
      .map(
        component =>
          `import('${resolveBrowserImport(
            component.file,
          )}').then(module => customElements.get('${component.name}') || customElements.define('${
            component.name
          }', module.${component.className}));\n`,
      )
      .join('');
    if (hydratedComponents.length) {
      clientCode += [
        `import {HydrationLoader} from '${hydrationLoaderSpecifier}';`,
        'const hydratedComponents = {',
        ...hydratedComponents.map(
          component =>
            `'${component.name}': {getter: () => import('${resolveBrowserImport(
              component.file,
            )}').then(m => m.${component.className}),
        strategy: ${JSON.stringify(component.strategy)}},`,
        ),
        '};',
        'const hydrationLoader = new HydrationLoader(hydratedComponents);',
        'hydrationLoader.init();',
      ].join('\n');
    }
    return clientCode;
  }

  return Object.assign(parseComponents, { hydrationSupportSpecifier: hydrationLoaderSpecifier });
}

/**
 * @param {unknown} loading
 * @returns {loading is string}
 */
function isHydrateLoading(loading) {
  return (
    typeof loading === 'string' &&
    loading.startsWith('hydrate:') &&
    loading.length > 'hydrate:'.length
  );
}
