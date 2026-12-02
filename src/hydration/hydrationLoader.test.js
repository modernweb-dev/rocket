/* eslint-disable no-console */
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LitElement } from 'lit';
import puppeteer from 'puppeteer-core';
import { RocketBuild } from '../cli/RocketBuild.js';
import { createSocialPreviewBrowserLaunchOptions } from '../socialPreviewImages.js';
import { HydrationLoader } from './hydrationLoader.js';

describe('Test HydrationLoader', () => {
  it('01: installs Lit hydration support when LitElement was loaded before hydration', async () => {
    class LoadedBeforeHydrationElement extends LitElement {
      static properties = {
        count: { type: Number },
      };
    }

    assert.equal(
      LoadedBeforeHydrationElement.observedAttributes.includes('defer-hydration'),
      false,
    );

    const loader = new HydrationLoader({});
    await loader.setup();

    assert.equal(LoadedBeforeHydrationElement.observedAttributes.includes('defer-hydration'), true);
  });

  it('02: accepts self-registering components without warning', async () => {
    const SelfRegisteringElement = /** @type {CustomElementConstructor} */ (
      /** @type {unknown} */ (class SelfRegisteringElement {})
    );
    /** @type {unknown[]} */
    const warnings = [];
    const originalCustomElements = globalThis.customElements;
    const originalWarn = console.warn;

    globalThis.customElements = /** @type {CustomElementRegistry} */ (
      /** @type {unknown} */ ({
        /**
         * @param {string} name
         */
        get(name) {
          return name === 'self-registering-element' ? SelfRegisteringElement : undefined;
        },
        define() {
          throw new Error('define should not be called for an existing matching component');
        },
      })
    );
    console.warn = message => warnings.push(message);

    try {
      const loader = new HydrationLoader({
        'self-registering-element': {
          getter: async () => SelfRegisteringElement,
          strategy: 'onClientLoad',
        },
      });
      loader.setup = async () => {};
      loader.elements = [
        {
          tagName: 'self-registering-element',
          node: /** @type {import('@rocket/js/types.js').ElementWithStrategy['node']} */ (
            /** @type {unknown} */ ({})
          ),
          strategyAttribute: 'onClientLoad',
          strategyTemplate: '{{0}}',
          strategies: [{ type: 'onClientLoad', resolveAble: true }],
        },
      ];

      await loader.checkElement(0);

      assert.deepEqual(warnings, []);
    } finally {
      globalThis.customElements = originalCustomElements;
      console.warn = originalWarn;
    }
  });

  it('03: tolerates concurrent hydration for duplicate elements', async () => {
    const DuplicateElement = /** @type {CustomElementConstructor} */ (
      /** @type {unknown} */ (class DuplicateElement {})
    );
    const nodeOne = /** @type {import('@rocket/js/types.js').ElementWithStrategy['node']} */ (
      /** @type {unknown} */ ({ id: 'one' })
    );
    const nodeTwo = /** @type {import('@rocket/js/types.js').ElementWithStrategy['node']} */ (
      /** @type {unknown} */ ({ id: 'two' })
    );
    const originalCustomElements = globalThis.customElements;
    let firstLoadResolve = /** @type {(value: CustomElementConstructor) => void} */ (() => {});
    let loadCount = 0;

    globalThis.customElements = /** @type {CustomElementRegistry} */ (
      /** @type {unknown} */ ({
        get() {
          return undefined;
        },
        define() {},
      })
    );

    try {
      const loader = new HydrationLoader({
        'duplicate-element': {
          getter: async () => {
            loadCount += 1;
            if (loadCount === 1) {
              return new Promise(resolve => {
                firstLoadResolve = resolve;
              });
            }
            return DuplicateElement;
          },
          strategy: 'onVisible',
        },
      });
      loader.setup = async () => {};
      loader.elements = [
        {
          tagName: 'duplicate-element',
          node: nodeOne,
          strategyAttribute: 'onVisible',
          strategyTemplate: '{{0}}',
          strategies: [{ type: 'onVisible', resolveAble: false }],
        },
        {
          tagName: 'duplicate-element',
          node: nodeTwo,
          strategyAttribute: 'onVisible',
          strategyTemplate: '{{0}}',
          strategies: [{ type: 'onVisible', resolveAble: false }],
        },
      ];

      const first = loader.setResolveAbleOn({
        target: nodeOne,
        strategyType: 'onVisible',
        resolveAble: true,
      });
      const second = loader.setResolveAbleOn({
        target: nodeTwo,
        strategyType: 'onVisible',
        resolveAble: true,
      });

      await second;
      firstLoadResolve(DuplicateElement);

      await first;
      assert.equal(loader.elements.length, 0);
    } finally {
      globalThis.customElements = originalCustomElements;
    }
  });

  it('04: hydrates server-rendered Lit components that a Page client script imports first', async () => {
    const projectRoot = mkdtempSync(path.join(tmpdir(), 'rocket-hydrate-order-build-'));
    const originalCwd = process.cwd();
    const probePackage = path.join(projectRoot, 'node_modules/hydration-probe');
    mkdirSync(path.join(projectRoot, 'docs'), { recursive: true });
    linkProjectNodeModules(projectRoot);
    mkdirSync(probePackage, { recursive: true });
    writeFileSync(
      path.join(probePackage, 'package.json'),
      JSON.stringify({ name: 'hydration-probe', type: 'module', exports: './index.js' }),
    );
    writeFileSync(
      path.join(probePackage, 'index.js'),
      `
import { LitElement, html } from 'lit';

export class HydrationProbe extends LitElement {
  render() {
    return html\`<span data-probe>probe</span>\`;
  }
}

if (!customElements.get('hydration-probe')) {
  customElements.define('hydration-probe', HydrationProbe);
}
      `,
    );
    // The client script defines the server-rendered element before the Hydration Loader
    // runs, like a Page that imports a module which imports the element.
    writeFileSync(
      path.join(projectRoot, 'docs/index.rocket.md'),
      [
        '```js server',
        "export const config = { path: '/', metadata: { title: 'Hydration order' }, menu: false };",
        "import { document } from '@rocket/js/layout-helper.js';",
        'export const components = {',
        "  'hydration-probe': {",
        `    file: ${JSON.stringify(pathToFileURL(path.join(probePackage, 'index.js')).href)},`,
        "    className: 'HydrationProbe',",
        "    loading: 'hydrate:onVisible',",
        '  },',
        '};',
        'export const layout = pageData => document(pageData, pageData.content, { menu: false });',
        '```',
        '',
        '```js client',
        "import 'hydration-probe';",
        '```',
        '',
        '<hydration-probe></hydration-probe>',
        '',
      ].join('\n'),
    );
    /** @type {any} */
    const build = new RocketBuild();
    build.cli = {
      config: {
        includeGlobs: ['docs/**/*.rocket.md'],
        excludeRegex: [],
        /** @param {any} config */
        adjustDevServerConfig(config) {
          return config;
        },
      },
    };

    process.chdir(projectRoot);
    /** @type {import('node:http').Server | undefined} */
    let server;
    /** @type {import('puppeteer-core').Browser | undefined} */
    let browser;
    try {
      await build.build();

      const builtHtml = readFileSync('dist/index.html', 'utf8');
      assert.match(builtHtml, /<hydration-probe><template shadowroot(mode)?="open"/);

      server = await serveDirectory(path.join(projectRoot, 'dist'));
      const address = /** @type {import('node:net').AddressInfo} */ (server.address());
      browser = await puppeteer.launch(await createSocialPreviewBrowserLaunchOptions());
      const page = await browser.newPage();
      /** @type {string[]} */
      const pageErrors = [];
      page.on('pageerror', error => pageErrors.push(String(error)));
      await page.goto(`http://127.0.0.1:${address.port}/`, { waitUntil: 'networkidle0' });

      const probeCount = await page.evaluate(async () => {
        await customElements.whenDefined('hydration-probe');
        const probe = /** @type {any} */ (globalThis.document.querySelector('hydration-probe'));
        await probe.updateComplete;
        return probe.shadowRoot.querySelectorAll('[data-probe]').length;
      });

      assert.deepEqual(pageErrors, []);
      assert.equal(
        probeCount,
        1,
        'Expected the server-rendered template to hydrate, not render twice',
      );
    } finally {
      await browser?.close();
      server?.close();
      process.chdir(originalCwd);
      rmSync(projectRoot, { recursive: true, force: true });
    }
  });
});

/**
 * Makes the Rocket package and its dependencies resolvable from a temporary project, the way an
 * installed `@rocket/js` would be.
 *
 * @param {string} projectRoot
 */
function linkProjectNodeModules(projectRoot) {
  const packageRoot = fileURLToPath(new URL('../../', import.meta.url));
  const nodeModules = path.join(projectRoot, 'node_modules');
  mkdirSync(path.join(nodeModules, '@rocket'), { recursive: true });
  symlinkSync(packageRoot, path.join(nodeModules, '@rocket/js'), 'dir');
  for (const entry of readdirSync(path.join(packageRoot, 'node_modules'))) {
    if (entry.startsWith('.') || entry === '@rocket') {
      continue;
    }
    symlinkSync(
      path.join(packageRoot, 'node_modules', entry),
      path.join(nodeModules, entry),
      'dir',
    );
  }
}

/**
 * @param {string} root
 * @returns {Promise<import('node:http').Server>}
 */
function serveDirectory(root) {
  /** @type {Record<string, string>} */
  const contentTypes = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.svg': 'image/svg+xml',
  };
  const server = createServer((request, response) => {
    const urlPath = decodeURIComponent(new URL(request.url || '/', 'http://localhost').pathname);
    let file = path.join(root, urlPath);
    if (!file.startsWith(root) || !existsSync(file)) {
      response.writeHead(404).end();
      return;
    }
    if (urlPath.endsWith('/')) {
      file = path.join(file, 'index.html');
    }
    response.writeHead(200, {
      'content-type': contentTypes[path.extname(file)] || 'application/octet-stream',
    });
    response.end(readFileSync(file));
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}
