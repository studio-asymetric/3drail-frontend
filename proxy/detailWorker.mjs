/** Traces detailed legs off the main thread: building the track graph takes a second or two. */
import { parentPort } from 'node:worker_threads';
import { traceLegs } from './detailLegs.mjs';

// the tile parser logs every tile it reads
console.log = () => undefined;

parentPort.on('message', async ({ id, guides, cacheDir }) => {
  try {
    parentPort.postMessage({ id, legs: await traceLegs(guides, cacheDir) });
  } catch (error) {
    parentPort.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
});
