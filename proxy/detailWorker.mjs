/** Traces detailed legs off the main thread: building the track graph takes a second or two. */
import { parentPort } from 'node:worker_threads';
import { checkLegs, traceLegs } from './detailLegs.mjs';

// the tile parser logs every tile it reads
console.log = () => undefined;

// with `ends` (the stops of each leg) the legs are checked, without them they are traced in detail
parentPort.on('message', async ({ id, guides, ends, passes, cacheDir }) => {
  try {
    const legs = ends ? await checkLegs(guides, ends, cacheDir) : await traceLegs(guides, cacheDir, undefined, passes);
    parentPort.postMessage({ id, legs });
  } catch (error) {
    parentPort.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
});
