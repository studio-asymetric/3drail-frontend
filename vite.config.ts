import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { pageForPath, renderIndexHtml, robotsTxt, sitemapXml, SEO_PAGES } from './src/seoCopy';
import { classifyPath, devPageMiss, NOT_FOUND_HTML } from './proxy/staticSite.mjs';


/**
 * The public address of the site, used for the canonical link, social cards, structured data,
 * robots.txt and the sitemap. Set VITE_SITE_URL when building for another domain.
 */
const SITE_URL = (process.env.VITE_SITE_URL ?? 'https://mojvlak.sk').replace(/\/+$/, '');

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
        if (devPageMiss(pathname)) {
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
          return renderIndexHtml(html, pageForPath(url), SITE_URL);
        }
        template = html;
        return renderIndexHtml(html, SEO_PAGES.sk, SITE_URL);
      },
    },
    closeBundle() {
      if (!template) return;
      const dir = path.resolve(outDir);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'pid.html'), renderIndexHtml(template, SEO_PAGES.pid, SITE_URL));
      fs.writeFileSync(path.join(dir, 'jmk.html'), renderIndexHtml(template, SEO_PAGES.jmk, SITE_URL));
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
