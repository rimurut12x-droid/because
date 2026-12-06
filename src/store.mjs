// Notes on disk: notes/<id>.json, newest first in the feed.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';

const DIR = new URL('../notes/', import.meta.url);
// Notes from a real run, committed so a fresh clone shows something before its own watcher has written any.
const SAMPLE = new URL('../docs/sample-notes/', import.meta.url);
const dirs = () => [DIR, SAMPLE].filter((d) => existsSync(d));

export function saveNote(r) {
  mkdirSync(DIR, { recursive: true });
  writeFileSync(new URL(`${r.id}.json`, DIR), JSON.stringify(r));
  return r.id;
}

export function loadNote(id) {
  if (!/^[A-Za-z0-9-]+$/.test(id)) return null;
  for (const d of dirs()) {
    const f = new URL(`${id}.json`, d);
    if (existsSync(f)) return JSON.parse(readFileSync(f, 'utf8'));
  }
  return null;
}

export function listNotes(limit = 50) {
  const own = existsSync(DIR) && readdirSync(DIR).some((f) => f.endsWith('.json'));
  const dir = own ? DIR : SAMPLE;
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8')))
    .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt))
    .slice(0, limit)
    .map((r) => ({ id: r.id, mint: r.mint, symbol: r.symbol, name: r.name, image: r.image, generatedAt: r.generatedAt, pct: r.move.pct, hours: r.move.hours, start: r.move.start, verdict: r.note.verdict, headline: r.note.headline, grounded: r.verify.ok, numbers: r.verify.numbers, by: r.by || 'manual' }));
}

/** Was this token explained recently? (the watcher skips it then) */
export function recentlyExplained(mint, withinSec = 6 * 3600, now = Date.now()) {
  return listNotes(500).some((n) => n.mint === mint && now - Date.parse(n.generatedAt) < withinSec * 1000);
}
