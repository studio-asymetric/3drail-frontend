/**
 * Which addresses the site actually has. Anything else is a 404, not a copy of the homepage.
 * /praha, /brno and /switzerland are separate maps (Prague PID, Brno and South Moravia, Switzerland) with their own HTML files.
 * The old addresses of the first two, /pid and /jmk, move there for good (the query string is kept by the caller).
 */

/** [address, the one it had before] */
const MOVED_PAGES = [
  ['/praha', '/pid'],
  ['/brno', '/jmk'],
];

export const NOT_FOUND_HTML = `<!doctype html>
<html lang="sk">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Stránka sa nenašla | Môj Vlak</title>
<meta name="robots" content="noindex" />
<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
</head>
<body>
<main>
<h1>Stránka sa nenašla</h1>
<p>Táto adresa na Môj Vlak nie je. Mapa vlakov je na úvodnej stránke.</p>
<p><a href="/">Poloha vlakov na Slovensku</a></p>
</main>
</body>
</html>
`;

function decodePath(pathname) {
  try {
    return decodeURIComponent(pathname || '/');
  } catch {
    return null;
  }
}

/** @returns {{ kind: 'redirect', to: string } | { kind: 'spa', file: string } | { kind: 'file', file: string } | { kind: 'api-not-found' } | { kind: 'proxy' } | { kind: 'not-found' }} */
export function classifyPath(pathname) {
  const path = decodePath(pathname);
  if (path == null || path.includes('\0') || !path.startsWith('/')) {
    return { kind: 'not-found' };
  }

  if (path === '/index.html' || path === '/index.htm') return { kind: 'redirect', to: '/' };
  for (const [page, former] of MOVED_PAGES) {
    const name = path.replace(/\/+$/, '').replace(/\.html$/i, '').toLowerCase();
    if (name === former || (name === page && path !== page)) return { kind: 'redirect', to: page };
  }

  if (path !== '/switzerland' && /^\/switzerland(\.html)?\/*$/i.test(path)) return { kind: 'redirect', to: '/switzerland' };

  const isProxy = path === '/proxy' || path.startsWith('/proxy/');
  const isApi = path === '/api' || path.startsWith('/api/');
  if (!isProxy && !isApi && path.length > 1 && path.endsWith('/')) {
    return { kind: 'redirect', to: path.replace(/\/+$/, '') || '/' };
  }
  if (isApi) return { kind: 'api-not-found' };
  if (isProxy) return { kind: 'proxy' };
  if (path === '/') return { kind: 'spa', file: 'index.html' };
  if (path === '/praha') return { kind: 'spa', file: 'praha.html' };
  if (path === '/brno') return { kind: 'spa', file: 'brno.html' };
  if (path === '/switzerland') return { kind: 'spa', file: 'switzerland.html' };
  return { kind: 'file', file: path.replace(/^[/\\]+/, '') };
}

/** Extensionless addresses Vite would otherwise answer with the homepage. */
export function devPageMiss(pathname) {
  const path = (pathname || '/').split('?')[0];
  const route = classifyPath(path);
  if (route.kind !== 'file') return false;
  if (
    path.startsWith('/@') ||
    path.startsWith('/__') ||
    path.startsWith('/src/') ||
    path.startsWith('/node_modules/') ||
    path.startsWith('/.vite')
  ) {
    return false;
  }
  return !route.file.includes('.');
}
