// One investigation in the terminal: node scripts/explain.mjs <mint> [--json]
import { loadEnv } from '../src/env.mjs';
import { makeCoingecko } from '../src/coingecko.mjs';
import { investigate } from '../src/agent.mjs';
import { saveNote } from '../src/store.mjs';

loadEnv();
const mint = process.argv[2];
const json = process.argv.includes('--json');
if (!mint) { console.error('usage: node scripts/explain.mjs <mint> [--json]'); process.exit(1); }
const cg = makeCoingecko();
const r = await investigate(mint, { cg, onStep: (s) => json || console.log(`  · ${s.tool}: ${s.result}`) });
if (json) { console.log(JSON.stringify(r, null, 2)); process.exit(0); }
if (r.status === 'quiet') { console.log(`\n${r.symbol}: no move worth explaining.`); process.exit(0); }
console.log(`\n${r.note.text}\n`);
for (const f of r.facts) console.log(`[${f.n}] ${f.label}: ${f.display}  <- ${f.src?.api} ${f.src?.call}`);
console.log(`\ngrounding: ${r.verify.ok ? 'ok' : 'FAILED'} (${r.verify.numbers} numbers), ${r.calls} CoinGecko calls`);
saveNote(r);
