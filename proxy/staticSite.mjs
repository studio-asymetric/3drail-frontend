/**
 * Which addresses the site actually has. Anything else is a 404, not a copy of the homepage.
 * /pid and /jmk are separate maps (Prague PID, Brno and South Moravia) with their own HTML files.
 */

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
  if (path === '/pid.html') return { kind: 'redirect', to: '/pid' };
  if (path === '/jmk.html') return { kind: 'redirect', to: '/jmk' };
  if (/^\/pid$/i.test(path) && path !== '/pid') return { kind: 'redirect', to: '/pid' };
  if (/^\/jmk$/i.test(path) && path !== '/jmk') return { kind: 'redirect', to: '/jmk' };

  const isProxy = path === '/proxy' || path.startsWith('/proxy/');
  const isApi = path === '/api' || path.startsWith('/api/');
  if (!isProxy && !isApi && path.length > 1 && path.endsWith('/')) {
    return { kind: 'redirect', to: path.replace(/\/+$/, '') || '/' };
  }
  if (isApi) return { kind: 'api-not-found' };
  if (isProxy) return { kind: 'proxy' };
  if (path === '/') return { kind: 'spa', file: 'index.html' };
  if (path === '/pid') return { kind: 'spa', file: 'pid.html' };
  if (path === '/jmk') return { kind: 'spa', file: 'jmk.html' };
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
