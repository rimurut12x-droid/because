// The watcher without the web app: node scripts/watch.mjs [--once]
import { loadEnv } from '../src/env.mjs';
import { makeCoingecko } from '../src/coingecko.mjs';
import { makeWatcher } from '../src/watch.mjs';

loadEnv();
const w = makeWatcher({ cg: makeCoingecko(undefined, { cacheMs: 60_000 }) });
if (process.argv.includes('--once')) await w.scan();
else w.start();
