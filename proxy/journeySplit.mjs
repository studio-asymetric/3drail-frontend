import crypto from 'node:crypto';

/**
 * The journeys payload split in two: the timetables, and the route lines they run on. Lines hardly
 * change, so the browser keeps them (also between visits) and fetches only the ones it lacks; each
 * line has a tag that changes when its geometry does.
 */
export function splitJourneysBody(body) {
  const payload = JSON.parse(body);
  const routes = payload.routes ?? {};
  const tags = {};
  for (const [sig, route] of Object.entries(routes)) {
    tags[sig] = crypto.createHash('sha1').update(JSON.stringify(route)).digest('base64url').slice(0, 10);
  }
  const lite = JSON.stringify({ v: payload.v ?? 2, tags, journeys: payload.journeys ?? [] });
  return { lite, routes, tags };
}
