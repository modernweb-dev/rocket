import { getPages } from '../pages.js';
import { copyFileSync, existsSync, globSync, mkdirSync, rmSync, statSync, writeFileSync } from 'fs';
import { register } from 'node:module';
import { MessageChannel } from 'node:worker_threads';
import { build } from 'vite';
import path from 'node:path';
import { PageRuntime } from '../page-runtime.js';
import { stylesheetOrderPlugins } from './stylesheetOrderPlugin.js';
import { createIconAssetStore, rocketIconRuntimeOutputs } from '../icons.js';
import { hasPagePagination, paginatedArchivePaths } from '../page-pagination.js';
import { hasPageFeed, pageFeedPath } from '../feeds.js';
import { hasStaticParams, staticParamsPagePaths } from '../static-params.js';
import { createPageModuleLoader } from '../page-module-loader.js';
import { writeSiteDiscoverabilityOutputs } from '../siteDiscoverability.js';
import { normalizeDocumentPath, standaloneDemoPaths } from '../standalone-demo-url.js';
import {
  assertPublicAssetsOutputDir,
  copyPublicAssets,
  discoverPublicAssets,
  validatePublicAssetCollisions,
} from '../publicAssets.js';
import {
  validateUrlLifecycleGeneratedOutputCollisions,
  validateUrlLifecyclePageCollisions,
} from '../urlLifecycle.js';
import {
  captureSocialPreviewImageWithBrowser,
  generateStaticDefaultSocialPreviewImages,
  publicSocialPreviewPages,
} from '../socialPreviewImages.js';

export class RocketBuild {
  /**
   * @type {((options: {
   *   html: string;
   *   width: number;
   *   height: number;
   *   pathname: string;
   * }) => Promise<Uint8Array> | Uint8Array) | undefined}
   */
  socialPreviewCapture;

  /**
   * @param {import('commander').Command} program
   * @param {import('./RocketCli.js').RocketCli} cli
   */
  async setupCommand(program, cli) {
    this.cli = cli;

    program
      .command('build')
      .description('build the static site into the output directory')
      .option('-o, --output-dir <path>', 'Path where to output built files')
      .action(async ({ outputDir }) => {
        if (outputDir) {
          this.outputDir = outputDir;
        }
        await this.build();
      });
  }

  async build() {
    await this.cli?.getConfig?.();
    if (!this.cli?.config) {
      throw new Error('Missing Config');
    }

    // register must be AFTER the config is read
    registerMarkdownHook();

    process.env.ENVIRONMENT = 'BUILD';

    const pages = await getPages(
      process.cwd(),
      this.cli.config.includeGlobs,
      this.cli.config.excludeRegex,
    );
    validateUrlLifecyclePageCollisions({
      redirects: this.cli.config.urlLifecycle?.redirects,
      pages,
    });
    const { staticPages, serverPages } = splitPages(pages);
    if (serverPages.size && !this.cli.config.adapter) {
      throw new Error(
        `${serverPages.size} page(s) use config.render = 'server', but no adapter is configured`,
      );
    }
    const publicAssets = discoverPublicAssets(process.cwd());
    validatePublicAssetCollisions({
      publicAssets,
      pages,
      generatedPages: staticPages,
      config: this.cli.config,
      emitRedirectFallbacks: !this.cli.config.adapter,
    });
    const outDir = this.outputDir ? path.resolve(this.outputDir) : path.resolve('dist');
    // Vite's emptyOutDir force-clears any outDir, so containment must hold on every path.
    assertOutputDirInsideProject(outDir);
    assertPublicAssetsOutputDir({ projectRoot: process.cwd(), outDir });

    try {
      if (existsSync('tmp-dist-rocket')) {
        rmSync('tmp-dist-rocket', { recursive: true });
      }

      const { defaultSocialPreviewImages } = await renderStaticPages({
        pages,
        staticPages,
        urlLifecycle: this.cli.config.urlLifecycle,
        siteHeadMetadata: this.cli.config.siteHeadMetadata,
        siteOrigin: this.cli.config.siteOrigin,
        iconLibraries: this.cli.config.iconLibraries,
        defaultIconLibrary: this.cli.config.defaultIconLibrary,
        socialPreviewCacheDirectory: path.resolve('.rocket/social-preview-images'),
        captureSocialPreviewImage: this.socialPreviewCapture,
        emitRedirectFallbacks: !this.cli.config.adapter,
      });

      const entries = existsSync('tmp-dist-rocket')
        ? globSync('**/*.html', { cwd: 'tmp-dist-rocket' }).map(p =>
            path.resolve('tmp-dist-rocket', p),
          )
        : [];

      if (entries.length) {
        await build({
          configFile: false,
          root: 'tmp-dist-rocket',
          plugins: [stylesheetOrderPlugins()],
          build: {
            outDir,
            target: 'esnext',
            emptyOutDir: true,
            manifest: true,
            rollupOptions: {
              external: [/^\/assets\//, /^\/_rocket\//, '/src/components/RocketDrawer.js'],
              input: entries,
            },
          },
        });
      } else {
        clearExistingOutputDir(outDir);
        mkdirSync(outDir, { recursive: true });
      }

      copyStaticFileOutputs(outDir);
      writeSiteDiscoverabilityOutputs({ pages, outDir, config: this.cli.config });

      if (this.cli.config.adapter) {
        await this.cli.config.adapter.build({
          pages,
          staticPages,
          serverPages,
          outDir,
          projectRoot: process.cwd(),
          config: this.cli.config,
          defaultSocialPreviewImages,
        });
      }

      copyPublicAssets({ publicAssets, outDir });
    } finally {
      if (existsSync('tmp-dist-rocket')) {
        rmSync('tmp-dist-rocket', { recursive: true });
      }
    }
  }
}

/**
 * @param {import('@rocket/js/types.js').PageRegistry} pages
 * @returns {{ staticPages: import('@rocket/js/types.js').PageRegistry; serverPages: import('@rocket/js/types.js').PageRegistry }}
 */
export function splitPages(pages) {
  /** @type {import('@rocket/js/types.js').PageRegistry} */
  const staticPages = new Map();
  /** @type {import('@rocket/js/types.js').PageRegistry} */
  const serverPages = new Map();
  for (const [pagePath, page] of pages) {
    const renderMode = page.module.config.render || 'static';
    if (renderMode === 'server') {
      serverPages.set(pagePath, page);
    } else if (renderMode === 'static') {
      staticPages.set(pagePath, page);
    } else {
      throw new Error(
        `Invalid render mode ${JSON.stringify(renderMode)} for page ${page.file}. ` +
          `Expected "static" or "server".`,
      );
    }
  }
  return { staticPages, serverPages };
}

/**
 * @param {{
 *   pages: import('@rocket/js/types.js').PageRegistry;
 *   staticPages: import('@rocket/js/types.js').PageRegistry;
 *   pageModuleLoader?: import('../page-runtime.js').PageModuleLoader;
 *   origin?: string;
 *   urlLifecycle?: import('@rocket/js/types.js').UrlLifecycleConfig;
 *   siteHeadMetadata?: import('@rocket/js/types.js').SiteHeadMetadataConfig;
 *   siteOrigin?: string;
 *   iconLibraries?: import('@rocket/js/types.js').IconLibrariesConfig;
 *   defaultIconLibrary?: string;
 *   iconAssetStore?: import('../icons.js').IconAssetStore;
 *   socialPreviewCacheDirectory?: string;
 *   captureSocialPreviewImage?: (options: {
 *     html: string;
 *     width: number;
 *     height: number;
 *     pathname: string;
 *   }) => Promise<Uint8Array> | Uint8Array;
 *   emitRedirectFallbacks?: boolean;
 * }} options
 * @returns {Promise<{ defaultSocialPreviewImages: Map<string, string> }>}
 */
export async function renderStaticPages({
  pages,
  staticPages,
  pageModuleLoader = createPageModuleLoader(),
  origin = 'http://localhost',
  urlLifecycle,
  siteHeadMetadata,
  siteOrigin,
  iconLibraries,
  defaultIconLibrary,
  iconAssetStore = createIconAssetStore(),
  socialPreviewCacheDirectory,
  captureSocialPreviewImage = captureSocialPreviewImageWithBrowser,
  emitRedirectFallbacks = true,
}) {
  assertStaticJavaScriptPagesHaveConcretePaths(staticPages);
  assertNoStandaloneDemoPathCollisions(pages, staticPages);
  assertNoPaginatedArchivePathCollisions(pages, staticPages);
  assertPageFeedsAreBuildable({ pages, staticPages, siteOrigin });
  assertNoStaticParamsPathCollisions(pages, staticPages);
  validateUrlLifecycleGeneratedOutputCollisions({
    redirects: urlLifecycle?.redirects,
    pages,
    staticPages,
  });
  const socialPreviewPages = publicSocialPreviewPages(pages);
  const defaultSocialPreviewImageOutputs = await generateStaticDefaultSocialPreviewImages({
    pages: socialPreviewPages,
    siteHeadMetadata,
    siteOrigin,
    cacheDirectory: socialPreviewCacheDirectory,
    captureSocialPreviewImage,
  });
  /** @type {Map<string, string>} */
  const defaultSocialPreviewImages = new Map();
  for (const [pagePath, output] of defaultSocialPreviewImageOutputs) {
    defaultSocialPreviewImages.set(pagePath, output.publicUrl);
  }
  for (const output of defaultSocialPreviewImageOutputs.values()) {
    writeFileOutput(output.publicPath, output.data);
  }
  const pageRuntime = new PageRuntime({
    pages,
    pageModuleLoader,
    siteHeadMetadata,
    siteOrigin,
    iconLibraries,
    defaultIconLibrary,
    iconAssetStore,
    defaultSocialPreviewImages,
  });
  for (const [pagePath, page] of staticPages) {
    try {
      if (hasStaticParams(page)) {
        for (const paramPath of staticParamsPagePaths({ pages, page, pagePath })) {
          const paramResponse = await pageRuntime.render(new Request(new URL(paramPath, origin)));
          await writeStaticResponse(paramPath, paramResponse);
        }
        continue;
      }
      const response = await pageRuntime.render(new Request(new URL(pagePath, origin)));
      await writeStaticResponse(pagePath, response);
      for (const archivePath of paginatedArchivePaths({ pages, page, pagePath })) {
        const archiveResponse = await pageRuntime.render(new Request(new URL(archivePath, origin)));
        await writeStaticResponse(archivePath, archiveResponse);
      }
      for (const demoPath of standaloneDemoPaths(pagePath, page)) {
        const demoResponse = await pageRuntime.render(new Request(new URL(demoPath, origin)));
        await writeStandaloneDemoResponse(demoPath, page, demoResponse);
      }
      if (hasPageFeed(page)) {
        const feedPath = pageFeedPath(pagePath);
        const feedResponse = await pageRuntime.render(new Request(new URL(feedPath, origin)));
        await writeStaticResponse(feedPath, feedResponse);
      }
    } catch (error) {
      throw new Error(`Failed to render page: ${pagePath}. ${errorMessage(error)}`, {
        cause: error,
      });
    }
  }
  await writeIconAssetOutputs(iconAssetStore);
  if (emitRedirectFallbacks) {
    writeRedirectFallbackFiles(urlLifecycle?.redirects);
  }
  return { defaultSocialPreviewImages };
}

/**
 * @param {import('@rocket/js/types.js').PageRegistry} staticPages
 */
function assertStaticJavaScriptPagesHaveConcretePaths(staticPages) {
  for (const [pagePath, page] of staticPages) {
    if (!page.file.endsWith('.js') || !hasPathParameter(pagePath) || hasStaticParams(page)) {
      continue;
    }
    throw new Error(
      `Static JavaScript Page ${pagePath} (${page.file}) cannot be rendered as one static ` +
        `output document because its path is parameterized. Export static params to enumerate ` +
        `its output documents, or use render: 'server' for request-time rendering.`,
    );
  }
}

/**
 * @param {import('@rocket/js/types.js').PageRegistry} pages
 * @param {import('@rocket/js/types.js').PageRegistry} staticPages
 */
function assertNoStaticParamsPathCollisions(pages, staticPages) {
  const configuredPages = configuredPageOutputPaths(pages);
  const staticParamsPages = new Map();
  for (const [pagePath, page] of staticPages) {
    if (!hasStaticParams(page)) {
      continue;
    }
    if (hasPagePagination(page)) {
      throw new Error(
        `Static JavaScript Page ${pagePath} (${page.file}) cannot combine static params with ` +
          `pagination. Paginate a concrete archive Page instead.`,
      );
    }
    for (const paramPath of staticParamsPagePaths({ pages, page, pagePath })) {
      const outputPath = normalizeDocumentPath(paramPath);
      const collision = configuredPages.get(outputPath);
      if (collision) {
        throw new Error(
          `Static params output path ${paramPath} for page ${page.file} collides with ` +
            `configured Page ${collision.page.file} at ${collision.path}`,
        );
      }
      const paramCollision = staticParamsPages.get(outputPath);
      if (paramCollision) {
        throw new Error(
          `Static params output path ${paramPath} for page ${page.file} collides with ` +
            `static params output path ${paramCollision.path} for page ${paramCollision.page.file}`,
        );
      }
      staticParamsPages.set(outputPath, { path: paramPath, page });
    }
  }
}

/**
 * @param {string} pagePath
 */
function hasPathParameter(pagePath) {
  return /(^|\/):[^/]+/.test(pagePath);
}

/**
 * @param {{
 *   pages: import('@rocket/js/types.js').PageRegistry;
 *   staticPages: import('@rocket/js/types.js').PageRegistry;
 *   siteOrigin?: string;
 * }} options
 */
function assertPageFeedsAreBuildable({ pages, staticPages, siteOrigin }) {
  for (const [pagePath, page] of staticPages) {
    if (!hasPageFeed(page)) {
      continue;
    }
    if (hasPathParameter(pagePath)) {
      throw new Error(
        `Page Feed for ${page.file} cannot use the parameterized path ${pagePath}. ` +
          `Page Feeds need a concrete owning Page path.`,
      );
    }
    if (typeof siteOrigin !== 'string' || siteOrigin.trim() === '') {
      throw new Error(
        `Page Feed ${pageFeedPath(pagePath)} for ${page.file} requires a Site Origin for ` +
          `absolute feed URLs. Add siteOrigin: 'https://example.com' to rocket-config.js.`,
      );
    }
    const collision = pages.get(pageFeedPath(pagePath));
    if (collision) {
      throw new Error(
        `Page Feed ${pageFeedPath(pagePath)} for ${page.file} collides with configured ` +
          `Page ${collision.file}`,
      );
    }
  }
}

/**
 * @param {import('@rocket/js/types.js').PageRegistry} pages
 * @param {import('@rocket/js/types.js').PageRegistry} staticPages
 */
function assertNoStandaloneDemoPathCollisions(pages, staticPages) {
  const configuredPages = configuredPageOutputPaths(pages);
  for (const [pagePath, page] of staticPages) {
    for (const demoPath of standaloneDemoPaths(pagePath, page)) {
      const collision = configuredPages.get(normalizeDocumentPath(demoPath));
      if (collision) {
        throw new Error(
          `Standalone Demo URL ${demoPath} for page ${page.file} collides with configured ` +
            `Page ${collision.page.file} at ${collision.path}`,
        );
      }
    }
  }
}

/**
 * @param {import('@rocket/js/types.js').PageRegistry} pages
 * @param {import('@rocket/js/types.js').PageRegistry} staticPages
 */
function assertNoPaginatedArchivePathCollisions(pages, staticPages) {
  const configuredPages = configuredPageOutputPaths(pages);
  const standaloneDemoPages = standaloneDemoOutputPaths(staticPages);
  const archivePages = new Map();
  for (const [pagePath, page] of staticPages) {
    for (const archivePath of paginatedArchivePaths({ pages, page, pagePath })) {
      const archiveOutputPath = normalizeDocumentPath(archivePath);
      const collision = configuredPages.get(archiveOutputPath);
      if (collision) {
        throw new Error(
          `Generated archive Page ${archivePath} for page ${page.file} collides with ` +
            `configured Page ${collision.page.file} at ${collision.path}`,
        );
      }
      const archiveCollision = archivePages.get(archiveOutputPath);
      if (archiveCollision) {
        throw new Error(
          `Generated archive Page ${archivePath} for page ${page.file} collides with ` +
            `generated archive Page ${archiveCollision.path} for page ${archiveCollision.page.file}`,
        );
      }
      const standaloneDemoCollision = standaloneDemoPages.get(archiveOutputPath);
      if (standaloneDemoCollision) {
        throw new Error(
          `Generated archive Page ${archivePath} for page ${page.file} collides with ` +
            `Standalone Demo URL ${standaloneDemoCollision.path} for page ${standaloneDemoCollision.page.file}`,
        );
      }
      archivePages.set(archiveOutputPath, { path: archivePath, page });
    }
  }
}

/**
 * @param {import('@rocket/js/types.js').PageRegistry} staticPages
 */
function standaloneDemoOutputPaths(staticPages) {
  const paths = new Map();
  for (const [pagePath, page] of staticPages) {
    for (const demoPath of standaloneDemoPaths(pagePath, page)) {
      paths.set(normalizeDocumentPath(demoPath), { path: demoPath, page });
    }
  }
  return paths;
}

/**
 * @param {import('@rocket/js/types.js').PageRegistry} pages
 * @returns {Map<string, { path: string; page: import('../page-runtime.js').Page }>}
 */
function configuredPageOutputPaths(pages) {
  const paths = new Map();
  for (const [pagePath, page] of pages) {
    paths.set(normalizeDocumentPath(pagePath), { path: pagePath, page });
  }
  return paths;
}

/**
 * @param {string} outDir
 */
function copyStaticFileOutputs(outDir) {
  if (!existsSync('tmp-dist-rocket')) {
    return;
  }
  for (const file of globSync('**/*', { cwd: 'tmp-dist-rocket' })) {
    const source = path.join('tmp-dist-rocket', file);
    if (!statSync(source).isFile() || file.endsWith('.html')) {
      continue;
    }
    const destination = path.join(outDir, file);
    mkdirSync(path.dirname(destination), { recursive: true });
    copyFileSync(source, destination);
  }
}

/**
 * @param {import('../icons.js').IconAssetStore} iconAssetStore
 */
async function writeIconAssetOutputs(iconAssetStore) {
  for (const output of iconAssetStore.outputs()) {
    writeFileOutput(output.url, Buffer.from(output.svg, 'utf8'));
  }
  for (const output of await iconAssetStore.webAwesomeIconOutputs()) {
    writeFileOutput(output.url, Buffer.from(output.svg, 'utf8'));
  }
  if (!iconAssetStore.needsRuntime) {
    return;
  }
  for (const output of rocketIconRuntimeOutputs()) {
    writeFileOutput(output.path, Buffer.from(output.data, 'utf8'));
  }
}

/**
 * @param {string} outDir
 */
function assertOutputDirInsideProject(outDir) {
  const projectRoot = path.resolve(process.cwd());
  const relativeOutDir = path.relative(projectRoot, outDir);
  if (
    relativeOutDir === '' ||
    relativeOutDir === '..' ||
    relativeOutDir.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativeOutDir)
  ) {
    throw new Error(
      `Invalid build output directory ${outDir}. ` +
        `Rocket only writes build output inside the project root.`,
    );
  }
}

/**
 * @param {string} outDir
 */
function clearExistingOutputDir(outDir) {
  if (!existsSync(outDir)) {
    return;
  }
  assertOutputDirInsideProject(outDir);
  rmSync(outDir, { recursive: true });
}

/**
 * @param {import('@rocket/js/types.js').RedirectConfig[] | undefined} redirects
 */
function writeRedirectFallbackFiles(redirects = []) {
  for (const redirect of redirects) {
    const html = redirectFallbackHtml(redirect.target);
    if (isFileOutputPath(redirect.source)) {
      writeFileOutput(redirect.source, Buffer.from(html, 'utf8'));
      continue;
    }
    writeHtml(redirect.source, html);
  }
}

/**
 * @param {string} target
 */
function redirectFallbackHtml(target) {
  const escapedTarget = escapeHtml(target);
  const scriptTarget = JSON.stringify(target).replaceAll('<', '\\u003C');
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="utf-8">',
    `  <meta http-equiv="refresh" content="0; url=${escapedTarget}">`,
    `  <link rel="canonical" href="${escapedTarget}" vite-ignore>`,
    '  <title>Redirecting</title>',
    '</head>',
    '<body>',
    `  <p>Redirecting to <a href="${escapedTarget}">${escapedTarget}</a>.</p>`,
    `  <script>window.location.replace(${scriptTarget});</script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/**
 * @param {string} pagePath
 * @param {Response} response
 */
async function writeStaticResponse(pagePath, response) {
  const data = new Uint8Array(await response.arrayBuffer());
  if (isFileOutputPath(pagePath)) {
    writeFileOutput(pagePath, data);
    return;
  }
  writeHtml(pagePath, Buffer.from(data).toString('utf8'));
}

/**
 * @param {string} demoPath
 * @param {import('@rocket/js/types.js').Page} page
 * @param {Response} response
 */
async function writeStandaloneDemoResponse(demoPath, page, response) {
  const body = await response.text();
  if (!response.ok) {
    throw new Error(
      `Standalone Demo URL ${demoPath} for page ${page.file} returned HTTP ${response.status}. ` +
        `Expected a 2xx response. Body starts with: ${previewResponseBody(body)}`,
    );
  }
  writeHtml(demoPath, body);
}

/**
 * @param {string} pagePath
 * @returns {boolean}
 */
function isFileOutputPath(pagePath) {
  return path.extname(pagePath) !== '';
}

/**
 * @param {string} pagePath
 * @param {Uint8Array} data
 */
function writeFileOutput(pagePath, data) {
  if (!pagePath.startsWith('/')) {
    pagePath = '/' + pagePath;
  }
  const outputPath = 'tmp-dist-rocket' + pagePath;
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, data);
}

/**
 * @param {string} pagePath
 * @param {string} data
 */
function writeHtml(pagePath, data) {
  pagePath = normalizeDocumentPath(pagePath);
  const outputPath = 'tmp-dist-rocket' + pagePath;
  if (!existsSync(outputPath)) {
    mkdirSync(outputPath, { recursive: true });
  }
  writeFileSync(outputPath + 'index.html', data);
}

/**
 * @param {string} value
 */
function escapeHtml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

/**
 * @param {string} body
 */
function previewResponseBody(body) {
  const normalized = body.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return '(empty body)';
  }
  return JSON.stringify(normalized.slice(0, 200));
}

/**
 * @param {unknown} error
 */
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

let markdownHookRegistered = false;

/**
 * Registers the Markdown import hook once per process. Every registration adds a hook to the
 * chain, and a second Markdown hook rejects the Markdown files the first one already compiled,
 * so building again in the same process would fail.
 */
function registerMarkdownHook() {
  if (markdownHookRegistered) {
    return;
  }
  const { port1 } = new MessageChannel();
  register('../markdownHook.js', {
    parentURL: import.meta.url,
    data: { port: port1 },
    transferList: [port1],
  });
  markdownHookRegistered = true;
}
