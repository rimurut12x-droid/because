// The watcher: on its own, every few minutes, it scans CoinGecko's trending Solana pools for tokens
// that moved sharply, investigates the biggest movers it has not explained recently, saves each note
// and (if a webhook is set) posts it to Discord, Slack or Telegram.
import { investigate } from './agent.mjs';
import { pickMovers } from './move.mjs';
import { saveNote, recentlyExplained } from './store.mjs';
import { notify } from './notify.mjs';

export function makeWatcher({ cg, everyMin = Number(process.env.WATCH_EVERY_MIN || 15), perScan = Number(process.env.WATCH_PER_SCAN || 3), log = console.log } = {}) {
  const state = { running: false, busy: false, lastScan: null, nextScan: null, scans: 0, explained: 0, log: [] };
  let timer = null;
  const say = (msg, extra = {}) => {
    const e = { at: new Date().toISOString(), msg, ...extra };
    state.log.unshift(e);
    state.log.length = Math.min(state.log.length, 200);
    log(`[watch] ${msg}`);
  };

  async function scan() {
    if (state.busy) return;
    state.busy = true;
    state.lastScan = new Date().toISOString();
    state.scans++;
    try {
      const pools = [...(await cg.trendingPools({ page: 1, duration: '1h' })), ...(await cg.trendingPools({ page: 1, duration: '6h' }))];
      const movers = pickMovers(pools);
      say(`scan ${state.scans}: ${pools.length} trending pools, ${movers.length} moved sharply`, { movers: movers.slice(0, 8).map((m) => ({ name: m.name, h1: m.h1, h6: m.h6 })) });
      let done = 0;
      for (const m of movers) {
        if (done >= perScan) break;
        if (recentlyExplained(m.mint)) { say(`skip ${m.name}: explained in the last 6 hours`); continue; }
        say(`investigating ${m.name} (1h ${m.h1}%, 6h ${m.h6}%)`);
        try {
          // Explain the move that triggered it: the last 3 hours for a 1 h mover, the last 6 for a 6 h one.
          const lookbackH = Math.abs(m.h1 ?? 0) >= 15 ? 3 : 6;
          const r = await investigate(m.mint, { cg, lookbackH, onStep: (s) => say(`  ${s.tool}: ${s.result}`) });
          if (r.status === 'quiet') { say(`${r.symbol}: hourly candles show no move over 8%, nothing to explain`); continue; }
          r.by = 'watcher';
          saveNote(r);
          state.explained++;
          done++;
          say(`note ${r.id}: ${r.note.verdict}${r.verify.ok ? '' : ' (grounding check failed, not posted)'}`, { id: r.id });
          if (r.verify.ok) {
            const sent = await notify(r).catch((e) => `failed: ${e.message}`);
            if (sent) say(`posted ${r.id}: ${sent}`);
          }
        } catch (e) {
          say(`${m.name}: ${e.message}`);
        }
      }
    } catch (e) {
      say(`scan failed: ${e.message}`);
    } finally {
      state.busy = false;
      if (state.running) state.nextScan = new Date(Date.now() + everyMin * 60_000).toISOString();
    }
  }

  return {
    state,
    scan,
    start() {
      if (state.running) return;
      state.running = true;
      say(`watcher on: every ${everyMin} minutes, up to ${perScan} new notes per scan`);
      scan().catch(() => {});
      timer = setInterval(scan, everyMin * 60_000);
    },
    stop() { state.running = false; state.nextScan = null; clearInterval(timer); say('watcher off'); },
  };
}
