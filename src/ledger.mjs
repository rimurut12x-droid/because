// The ledger: every number the agent writes is a fact with a receipt (which API call, when).
// A note may only contain numbers that come from facts it cites; `verify` checks that.

export const fmt = {
  pct: (x) => `${x > 0 ? '+' : x < 0 ? '-' : ''}${Math.abs(x) >= 10 ? Math.round(Math.abs(x)) : Math.abs(x).toFixed(1)}%`,
  share: (x) => `${Math.round(x)}%`,
  usd: (x) => {
    const a = Math.abs(x);
    if (a >= 1e6) return `$${(x / 1e6).toFixed(1)}M`;
    if (a >= 1e4) return `$${Math.round(x / 1e3)}k`;
    if (a >= 1e3) return `$${(x / 1e3).toFixed(1)}k`;
    if (a >= 1) return `$${Math.round(x)}`;
    return `$${Number(x.toPrecision(3))}`;
  },
  mult: (x) => `${x >= 10 ? Math.round(x) : x.toFixed(1)}x`,
  int: (x) => Math.round(x).toLocaleString('en-US'),
  hours: (h) => (h < 1 ? `${Math.max(1, Math.round(h * 60))} minute${Math.max(1, Math.round(h * 60)) === 1 ? '' : 's'}` : h < 48 ? `${Math.round(h)} hour${Math.round(h) === 1 ? '' : 's'}` : `${Math.round(h / 24)} days`),
  days: (d) => (d < 1 ? `${Math.max(1, Math.round(d * 24))} hours` : `${Math.round(d)} day${Math.round(d) === 1 ? '' : 's'}`),
  clock: (t) => new Date(t * 1000).toISOString().slice(11, 16),
  when: (t) => {
    const d = new Date(t * 1000);
    return `${d.toISOString().slice(11, 16)} UTC on ${d.getUTCDate()} ${d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })}`;
  },
  window: (a, b) => `${fmt.clock(a)} to ${fmt.clock(b)} UTC`,
};

export class Ledger {
  constructor() { this.facts = []; this.byKey = new Map(); }

  /** Record a fact. `src` = { api, call, at } from the client that fetched it. Returns its number. */
  add(key, { label, value, display, src, derived }) {
    if (this.byKey.has(key)) return this.byKey.get(key).n;
    const f = { n: this.facts.length + 1, key, label, value, display: String(display), src: src || null, derived: derived || null };
    this.facts.push(f);
    this.byKey.set(key, f);
    return f.n;
  }

  has(key) { return this.byKey.has(key); }
  get(key) { return this.byKey.get(key); }
  value(key) { return this.byKey.get(key)?.value; }

  /** "+32% [3]": the fact's display text followed by its citation. */
  cite(key) {
    const f = this.byKey.get(key);
    if (!f) throw new Error(`no fact ${key}`);
    return `${f.display} [${f.n}]`;
  }
}

/**
 * Grounding check. Splits the text into sentences; in each, removes the display text of every fact it
 * cites, the citation marks, and allowed names (token symbol etc.). Any digit left over is a number the
 * note did not get from a fact, so it fails.
 */
export function verify(text, ledger, { allow = [] } = {}) {
  const problems = [];
  let numbers = 0;
  const sentences = text.split(/(?<=[.!?])\s+|\n+/).filter((s) => s.trim());
  for (const s of sentences) {
    let rest = s;
    const cited = [...s.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
    for (const n of cited) {
      const f = ledger.facts[n - 1];
      if (!f) { problems.push({ sentence: s, issue: `cites [${n}], which does not exist` }); continue; }
      if (!rest.includes(`${f.display} [${n}]`)) { problems.push({ sentence: s, issue: `[${n}] is not next to its value "${f.display}"` }); continue; }
      if (/\d/.test(f.display)) numbers++;
      rest = rest.split(`${f.display} [${n}]`).join(' ');
    }
    for (const a of allow) if (a) rest = rest.split(a).join(' ');
    const stray = rest.match(/[+\-$]?\d[\d,.:]*[%xkM]?/g);
    if (stray) problems.push({ sentence: s, issue: `number(s) without a source: ${stray.join(', ')}` });
  }
  return { ok: problems.length === 0, numbers, problems };
}
