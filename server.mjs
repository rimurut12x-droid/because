// Because: web app + the watcher agent. Read-only: it never signs or trades.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from './src/env.mjs';
import { makeCoingecko } from './src/coingecko.mjs';
import { investigate } from './src/agent.mjs';
import { saveNote, loadNote, listNotes } from './src/store.mjs';
import { makeWatcher } from './src/watch.mjs';

loadEnv();
const PORT = Number(process.env.PORT || 8792);
const PUBLIC = fileURLToPath(new URL('./public/', import.meta.url));
const cg = makeCoingecko(undefined, { cacheMs: 60_000 });
const watcher = makeWatcher({ cg });
const inflight = new Map();
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };

const json = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};

async function explain(mint, hours = 24) {
  const key = `${mint}:${hours}`;
  if (inflight.has(key)) return inflight.get(key);
  const p = investigate(mint, { cg, lookbackH: hours }).then((r) => { if (r.status === 'explained') { r.by = 'on request'; saveNote(r); } return r; }).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/health') return json(res, 200, { ok: true, coingecko: cg.plan, calls: cg.calls.count });
    if (url.pathname === '/api/notes') return json(res, 200, listNotes(100));
    if (url.pathname.startsWith('/api/note/')) {
      const n = loadNote(url.pathname.slice('/api/note/'.length));
      return n ? json(res, 200, n) : json(res, 404, { error: 'No such note.' });
    }
    if (url.pathname === '/api/explain') {
      const mint = (url.searchParams.get('mint') || '').trim();
      const hours = Math.min(24, Math.max(1, Number(url.searchParams.get('hours')) || 24));
      try { return json(res, 200, await explain(mint, hours)); } catch (e) { return json(res, e.status || 500, { error: e.message }); }
    }
    if (url.pathname === '/api/agent') {
      const s = watcher.state;
      return json(res, 200, { running: s.running, busy: s.busy, lastScan: s.lastScan, nextScan: s.nextScan, scans: s.scans, explained: s.explained, log: s.log.slice(0, 60) });
    }
    if (url.pathname === '/api/agent/scan' && req.method === 'POST') { void watcher.scan(); return json(res, 202, { ok: true }); }

    const path = normalize(join(PUBLIC, url.pathname === '/' ? 'index.html' : url.pathname));
    if (!path.startsWith(PUBLIC)) return json(res, 403, { error: 'forbidden' });
    const body = await readFile(path).catch(() => null);
    if (!body) return json(res, 404, { error: 'not found' });
    res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch (e) {
    json(res, 500, { error: e.message });
  }
}).listen(PORT, () => {
  console.log(`Because on http://localhost:${PORT} (CoinGecko: ${cg.plan})`);
  if (process.env.WATCH !== '0') watcher.start();
});
