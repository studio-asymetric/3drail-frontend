/**
 * index.html asks for the first data while the app itself still downloads (window.__early, by
 * address). The first caller here takes that answer; everyone after, and every failed early
 * request, goes to the network as usual.
 */
type EarlyRequests = Record<string, Promise<Response> | undefined>;

export function earlyFetch(url: string, init?: RequestInit): Promise<Response> {
  const early = typeof window === 'undefined' ? undefined : (window as { __early?: EarlyRequests }).__early;
  const started = early?.[url];
  if (!early || !started) {
    return fetch(url, init);
  }
  delete early[url];
  return started.catch(() => fetch(url, init));
}
