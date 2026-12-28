import { describe, expect, it } from 'vitest';
import { classifyPath, devPageMiss, NOT_FOUND_HTML } from '../../proxy/staticSite.mjs';

describe('classifyPath', () => {
  it('serves the three maps and redirects their aliases', () => {
    expect(classifyPath('/')).toEqual({ kind: 'spa', file: 'index.html' });
    expect(classifyPath('/praha')).toEqual({ kind: 'spa', file: 'praha.html' });
    expect(classifyPath('/brno')).toEqual({ kind: 'spa', file: 'brno.html' });
    expect(classifyPath('/svajciarsko')).toEqual({ kind: 'spa', file: 'svajciarsko.html' });
    expect(classifyPath('/Svajciarsko/')).toEqual({ kind: 'redirect', to: '/svajciarsko' });
    for (const alias of ['/praha/', '/Praha', '/praha.html']) {
      expect(classifyPath(alias)).toEqual({ kind: 'redirect', to: '/praha' });
    }
    expect(classifyPath('/index.html')).toEqual({ kind: 'redirect', to: '/' });
  });

  it('moves the old Prague and Brno addresses in one step', () => {
    for (const old of ['/pid', '/pid/', '/PID', '/pid.html']) {
      expect(classifyPath(old)).toEqual({ kind: 'redirect', to: '/praha' });
    }
    for (const old of ['/jmk', '/jmk/', '/JMK', '/jmk.html']) {
      expect(classifyPath(old)).toEqual({ kind: 'redirect', to: '/brno' });
    }
    expect(classifyPath('/pid/x')).toEqual({ kind: 'file', file: 'pid/x' });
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
    expect(devPageMiss('/praha')).toBe(false);
    expect(devPageMiss('/src/main.tsx')).toBe(false);
    expect(devPageMiss('/@vite/client')).toBe(false);
    expect(NOT_FOUND_HTML).toContain('noindex');
    expect(NOT_FOUND_HTML).toContain('href="/"');
  });
});
