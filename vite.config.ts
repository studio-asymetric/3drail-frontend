import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { pageForPath, renderIndexHtml, robotsTxt, sitemapXml, SEO_PAGES } from './src/seoCopy';
import { classifyPath, devPageMiss, NOT_FOUND_HTML } from './proxy/staticSite.mjs';
import { isStationPagePath } from './proxy/stationPages.mjs';


/**
 * The public address of the site, used for the canonical link, social cards, structured data,
 * robots.txt and the sitemap. Set VITE_SITE_URL when building for another domain.
 */
const SITE_URL = (process.env.VITE_SITE_URL ?? 'https://mojvlak.sk').replace(/\/+$/, '');

/** The light first drawing of the map (Slovakia's page only), see scripts/buildBootSketch.mjs. */
const bootSketch = () => fs.readFileSync(path.resolve('src/bootSketch.svg'), 'utf8').trim();
const withSketch = (html: string, slovakia: boolean) => html.replace('%BOOT_SKETCH%', () => (slovakia ? bootSketch() : ''));

/**
 * The map's code is loaded by the app, so the browser only finds out about it once the app runs.
 * Naming it in the page starts all of it at once.
 */
function withBootAssets(html: string, files: string[]): string {
  const find = (pattern: RegExp) => files.filter((file) => pattern.test(file)).map((file) => `/${file}`);
  const links = [
    ...find(/^assets\/(maplibre|MapScene)-[^/]*\.js$/).map((href) => `<link rel="modulepreload" crossorigin href="${href}">`),
    ...find(/^assets\/MapScene-[^/]*\.css$/).map((href) => `<link rel="preload" as="style" crossorigin href="${href}">`),
    ...find(/^assets\/Geist[^/]*\.woff2$/).map((href) => `<link rel="preload" as="font" type="font/woff2" crossorigin href="${href}">`),
  ];
  const worker = find(/^assets\/maplibre-gl-worker[^/]*\.mjs$/).map((href) => JSON.stringify(href));
  // The app's stylesheet goes below the first drawing, which needs none of it: a browser shows what
  // comes before a stylesheet without waiting for it (and still runs the app only after it).
  const sheets: string[] = [];
  return html
    .replace(/[ \t]*<link rel="stylesheet"[^>]*>\n?/g, (link) => (sheets.push(link.trim()), ''))
    .replace('<div id="root">', () => `${sheets.join('\n    ')}\n    <div id="root">`)
    .replace('/*%BOOT_ASSETS%*/', worker.join(','))
    .replace('</head>', `  ${links.join('\n    ')}\n  </head>`);
}

function seoPlugin(): Plugin {
  let outDir = 'dist';
  let template = '';
  return {
    name: 'seo-site-url',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const raw = req.url ?? '/';
        const pathname = raw.split('?')[0] ?? '/';
        const route = classifyPath(pathname);
        if (route.kind === 'redirect') {
          const query = raw.includes('?') ? raw.slice(raw.indexOf('?')) : '';
          res.statusCode = 301;
          res.setHeader('Location', `${route.to}${query}`);
          res.end();
          return;
        }
        // station pages are rendered by the proxy (see server.proxy below)
        if (devPageMiss(pathname) && !isStationPagePath(pathname)) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('X-Robots-Tag', 'noindex');
          res.end(NOT_FOUND_HTML);
          return;
        }
        next();
      });
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const url = ctx.originalUrl ?? ctx.path ?? '/';
        if (ctx.server) {
          const page = pageForPath(url);
          return renderIndexHtml(withSketch(html, page === SEO_PAGES.sk), page, SITE_URL);
        }
        template = withBootAssets(html, Object.keys(ctx.bundle ?? {}));
        return renderIndexHtml(withSketch(template, true), SEO_PAGES.sk, SITE_URL);
      },
    },
    closeBundle() {
      if (!template) return;
      const dir = path.resolve(outDir);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'praha.html'), renderIndexHtml(withSketch(template, false), SEO_PAGES.pid, SITE_URL));
      fs.writeFileSync(path.join(dir, 'brno.html'), renderIndexHtml(withSketch(template, false), SEO_PAGES.jmk, SITE_URL));
      fs.writeFileSync(path.join(dir, 'svajciarsko.html'), renderIndexHtml(withSketch(template, false), SEO_PAGES.ch, SITE_URL));
      fs.writeFileSync(path.join(dir, '404.html'), NOT_FOUND_HTML);
      fs.writeFileSync(path.join(dir, 'sitemap.xml'), sitemapXml(SITE_URL));
      fs.writeFileSync(path.join(dir, 'robots.txt'), robotsTxt(SITE_URL));
    },
  };
}

export default defineConfig({
  plugins: [react(), seoPlugin()],
  build: {
    rollupOptions: {
      output: {
        // Libraries in their own files: cached across deploys and downloaded in parallel.
        manualChunks: {
          maplibre: ['maplibre-gl'],
          react: ['react', 'react-dom'],
        },
      },
    },
  },
  server: {
    // The proxy rewrites these every few seconds; watching them keeps Vite busy.
    watch: {
      ignored: ['**/proxy/*.json', '**/proxy/*.log', '**/proxy/osm-cache/**', '**/region-data/**', '**/dist/**', '**/.claude/**'],
    },
    proxy: {
      '/api': {
        target: 'https://mapa.zsr.sk',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path, // Keep the path as-is (/api/action.html -> https://mapa.zsr.sk/api/action.html)
        configure: (proxy, _options) => {
          proxy.on('error', (err, _req, _res) => {
            console.error('❌ Proxy error:', err);
          });
          proxy.on('proxyReq', (proxyReq, req, _res) => {
            const forwardedCookie = req.headers['x-mapa-cookies'];
            if (forwardedCookie) {
              proxyReq.setHeader('Cookie', forwardedCookie as string);
            }
          });
        },
      },
      '/action.html': {
        target: 'https://mapa.zsr.sk',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path,
      },
      '/action': {
        target: 'https://mapa.zsr.sk',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path,
      },
      '^/(stanica(/|$)|sitemap-stations\\.xml)': {
        target: process.env.PROXY_TARGET ?? 'http://127.0.0.1:3001',
      },
      '/proxy': {
        // PROXY_TARGET lets a second dev server talk to a second proxy (testing a new proxy build).
        target: process.env.PROXY_TARGET ?? 'http://127.0.0.1:3001',
        changeOrigin: true,
        secure: false,
        timeout: 0,
        proxyTimeout: 0,
      },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
  },
});
