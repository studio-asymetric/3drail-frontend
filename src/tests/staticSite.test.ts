import { describe, expect, it } from 'vitest';
import { classifyPath, devPageMiss, NOT_FOUND_HTML } from '../../proxy/staticSite.mjs';

describe('classifyPath', () => {
  it('serves the three maps and redirects their aliases', () => {
    expect(classifyPath('/')).toEqual({ kind: 'spa', file: 'index.html' });
    expect(classifyPath('/pid')).toEqual({ kind: 'spa', file: 'pid.html' });
    expect(classifyPath('/jmk')).toEqual({ kind: 'spa', file: 'jmk.html' });
    expect(classifyPath('/pid/')).toEqual({ kind: 'redirect', to: '/pid' });
    expect(classifyPath('/jmk/')).toEqual({ kind: 'redirect', to: '/jmk' });
    expect(classifyPath('/PID')).toEqual({ kind: 'redirect', to: '/pid' });
    expect(classifyPath('/index.html')).toEqual({ kind: 'redirect', to: '/' });
    expect(classifyPath('/pid.html')).toEqual({ kind: 'redirect', to: '/pid' });
  });

  it('does not treat unknown pages or /api as the homepage', () => {
    expect(classifyPath('/zz-xyz-1')).toEqual({ kind: 'file', file: 'zz-xyz-1' });
    expect(classifyPath('/about')).toEqual({ kind: 'file', file: 'about' });
    expect(classifyPath('/api/does-not-exist')).toEqual({ kind: 'api-not-found' });
    expect(classifyPath('/api/')).toEqual({ kind: 'api-not-found' });
    expect(classifyPath('/proxy/')).toEqual({ kind: 'proxy' });
    expect(classifyPath('/favicon.svg')).toEqual({ kind: 'file', file: 'favicon.svg' });
  });

  it('marks extensionless dev urls as misses and keeps the 404 out of the index', () => {
    expect(devPageMiss('/zz-xyz-1')).toBe(true);
    expect(devPageMiss('/about')).toBe(true);
    expect(devPageMiss('/pid')).toBe(false);
    expect(devPageMiss('/src/main.tsx')).toBe(false);
    expect(devPageMiss('/@vite/client')).toBe(false);
    expect(NOT_FOUND_HTML).toContain('noindex');
    expect(NOT_FOUND_HTML).toContain('href="/"');
  });
});
