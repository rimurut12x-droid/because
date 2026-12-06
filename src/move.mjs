// Pure analysis: find the move, measure the trades inside it, test each explanation, write the note.
// No I/O here: the agent fetches, this decides. Every sentence cites facts from the ledger.
import { fmt } from './ledger.mjs';

const HOUR = 3600;
const median = (xs) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};

/**
 * The biggest move in the last `lookbackH` hours: the 1 to `maxSpan` hour stretch of hourly candles
 * whose close/open ratio is furthest from 1 (longer stretches pay a small penalty).
 */
export function findMove(candles, { now = Math.floor(Date.now() / 1000), lookbackH = 24, maxSpan = 4 } = {}) {
  const cs = candles.filter((c) => c[0] >= now - lookbackH * HOUR && c[1] > 0 && c[4] > 0);
  if (!cs.length) return null;
  let best = null;
  for (let i = 0; i < cs.length; i++) {
    for (let j = i; j < cs.length && j - i < maxSpan; j++) {
      if (cs[j][0] - cs[i][0] > (maxSpan - 1) * HOUR) break;
      const r = cs[j][4] / cs[i][1];
      const score = Math.abs(Math.log(r)) * (1 - 0.04 * (j - i));
      if (!best || score > best.score) best = { i, j, r, score };
    }
  }
  const { i, j, r } = best;
  const slice = cs.slice(i, j + 1);
  const start = cs[i][0];
  const end = cs[j][0] + HOUR;
  const volumeUsd = slice.reduce((a, c) => a + c[5], 0);
  const before = candles.filter((c) => c[0] < start && c[0] >= start - 24 * HOUR).map((c) => c[5]);
  const baseline = median(before);
  const lastClose = candles[candles.length - 1][4];
  return {
    start,
    end,
    hours: (end - start) / HOUR,
    open: cs[i][1],
    close: cs[j][4],
    pct: (r - 1) * 100,
    up: r > 1,
    high: Math.max(...slice.map((c) => c[2])),
    low: Math.min(...slice.map((c) => c[3])),
    volumeUsd,
    baselineHourlyUsd: baseline,
    spike: baseline ? volumeUsd / slice.length / baseline : null,
    baselineHours: before.length,
    lastClose,
    sincePct: (lastClose / cs[j][4] - 1) * 100,
  };
}

/** SOL's own change over the same hours, from SOL's hourly candles. */
export function changeOver(candles, start, end) {
  const inside = candles.filter((c) => c[0] >= start && c[0] < end);
  if (!inside.length) return null;
  return (inside[inside.length - 1][4] / inside[0][1] - 1) * 100;
}

/** Who traded inside the window, from the large-trade list (newest first, up to 300 from the last 24 h). */
export function flow(trades, start, end, { developer = null, limit = 300 } = {}) {
  const ok = trades.filter((t) => !t.anomalous);
  const oldest = ok.length ? Math.min(...ok.map((t) => t.t)) : null;
  const inside = ok.filter((t) => t.t >= start && t.t < end);
  const by = new Map();
  let buyUsd = 0, sellUsd = 0, devSoldUsd = 0, devBoughtUsd = 0;
  for (const t of inside) {
    const w = by.get(t.wallet) || { wallet: t.wallet, buyUsd: 0, sellUsd: 0, trades: 0 };
    w.trades++;
    if (t.kind === 'buy') { w.buyUsd += t.usd; buyUsd += t.usd; } else { w.sellUsd += t.usd; sellUsd += t.usd; }
    if (developer && t.wallet === developer) { if (t.kind === 'buy') devBoughtUsd += t.usd; else devSoldUsd += t.usd; }
    by.set(t.wallet, w);
  }
  const wallets = [...by.values()];
  const topBuyer = wallets.filter((w) => w.buyUsd > 0).sort((a, b) => b.buyUsd - a.buyUsd)[0] || null;
  const topSeller = wallets.filter((w) => w.sellUsd > 0).sort((a, b) => b.sellUsd - a.sellUsd)[0] || null;
  return {
    trades: inside.length,
    wallets: wallets.length,
    buyUsd,
    sellUsd,
    topBuyer: topBuyer && { ...topBuyer, share: buyUsd ? (topBuyer.buyUsd / buyUsd) * 100 : 0 },
    topSeller: topSeller && { ...topSeller, share: sellUsd ? (topSeller.sellUsd / sellUsd) * 100 : 0 },
    devSoldUsd,
    devBoughtUsd,
    // The list is the newest `limit` trades of the last 24 h: a shorter list is complete.
    covered: trades.length < limit || (oldest != null && oldest <= start),
    oldest,
  };
}

/**
 * Test every explanation against the evidence. Each returns
 * { id, title, status: supported | ruled out | untested, weight, why } where `why` cites the ledger.
 * The agent has already put every fact these sentences need into `L`.
 */
export function testHypotheses(ev, L) {
  const { move, info } = ev;
  const dir = move.up ? 'up' : 'down';
  const H = [];
  const push = (id, title, status, weight, why) => H.push({ id, title, status, weight: status === 'supported' ? weight : 0, why });

  // 1. The whole market moved.
  if (L.has('sol.pct')) {
    const sol = L.value('sol.pct');
    const same = Math.sign(sol) === Math.sign(move.pct) && Math.abs(sol) >= Math.abs(move.pct) * 0.4;
    push('market', 'The whole market moved', same ? 'supported' : 'ruled out', 6,
      same ? `SOL moved ${L.cite('sol.pct')} over the same hours, so much of this is the market.`
        : `SOL moved only ${L.cite('sol.pct')} over the same hours, so this was not the market.`);
  } else push('market', 'The whole market moved', 'untested', 0, 'SOL candles were not available for these hours.');

  // 2. A brand-new token finding its price.
  if (L.has('pool.ageH')) {
    const age = L.value('pool.ageH');
    const young = age < 24;
    push('new_token', 'A new token finding its price', young ? 'supported' : 'ruled out', 4,
      age < 1 && L.has('pool.opened') ? `Its main pool opened at ${L.cite('pool.opened')}, inside the move: early price discovery.`
      : young ? `Its main pool was only ${L.cite('pool.ageH')} old when the move started: early price discovery.`
        : `Its main pool was already ${L.cite('pool.ageH')} old, so this was not a launch.`);
  }

  // 3. Graduated from a launchpad (pump.fun etc.) around the move.
  const lp = info?.launchpad;
  if (lp?.completed && lp.completedAt && L.has('launch.at')) {
    const t = Date.parse(lp.completedAt) / 1000;
    const near = t >= move.start - 2 * HOUR && t <= move.end;
    push('graduation', 'Graduated from its launchpad', near ? 'supported' : 'ruled out', 5,
      near ? `It graduated from its launchpad to a DEX pool at ${L.cite('launch.at')}, right as the move began.`
        : `It graduated from its launchpad at ${L.cite('launch.at')}, well before the move.`);
  }

  // 4. New pools opened (new venue, or new tokens paired against it).
  if (L.has('pools.new')) {
    const n = L.value('pools.new');
    push('new_pools', 'New pools opened', n > 0 ? 'supported' : 'ruled out', 3,
      n > 0 ? `${L.cite('pools.new')} new pool(s) trading it opened between two hours before and the end of the move.`
        : `No new pools for it opened around the move.`);
  }

  // 5. Many small trades, or a few big ones? (share of the move's volume in trades above the floor)
  const coverage = L.has('flow.coverage') ? L.value('flow.coverage') : null;
  if (coverage != null && coverage < 25) {
    push('retail', 'Many small trades', 'supported', 3,
      `Trades of ${L.cite('flow.floor')} or more were only ${L.cite('flow.coverage')} of the volume: this was many small trades, not a few big ones.`);
  }

  // 6. One wallet drove it.
  if (L.has('flow.topShare') && coverage != null && coverage >= 25) {
    const share = L.value('flow.topShare');
    const big = share >= 25;
    const side = move.up ? 'buying' : 'selling';
    push('whale', `One wallet drove the ${side}`, big ? 'supported' : 'ruled out', 5,
      big ? `One wallet did ${L.cite('flow.topShare')} of all large ${side} in the window, ${L.cite('flow.topUsd')}.`
        : `The biggest wallet did only ${L.cite('flow.topShare')} of the large ${side}: no single wallet drove it.`);
  } else if (L.has('flow.topShare')) {
    push('whale', 'One wallet drove it', 'ruled out', 0, `Large trades were too small a part of the volume for one wallet to drive it.`);
  } else if (ev.flow && !ev.flow.covered) {
    push('whale', 'One wallet drove it', 'untested', 0, 'CoinGecko keeps the newest large trades, and they do not reach back to the start of the move.');
  }

  // 7. The developer wallet sold (only meaningful for falls, reported either way when it traded).
  if (info?.developer && ev.flow?.covered) {
    if (L.has('flow.devSold')) push('dev_sold', 'The developer wallet sold', 'supported', move.up ? 2 : 7, `The wallet CoinGecko lists as the developer sold ${L.cite('flow.devSold')} during the move.`);
    else push('dev_sold', 'The developer wallet sold', 'ruled out', 0, 'The developer wallet made no large trades during the move.');
  }

  // 8. One-sided flow.
  if (L.has('flow.buy') && L.has('flow.sell')) {
    const b = L.value('flow.buy'), s = L.value('flow.sell');
    const imb = (b - s) / Math.max(1, b + s);
    const withMove = move.up ? imb >= 0.25 : imb <= -0.25;
    const against = move.up ? imb <= -0.25 : imb >= 0.25;
    push('flow', move.up ? 'Buyers outspent sellers' : 'Sellers outspent buyers', withMove ? 'supported' : 'ruled out', 2,
      withMove ? `Large trades in the window: ${L.cite('flow.buy')} bought against ${L.cite('flow.sell')} sold.`
        : against ? `Large trades went the other way: ${L.cite('flow.buy')} bought against ${L.cite('flow.sell')} sold, so big traders were ${move.up ? 'selling into the rise' : 'buying the fall'}.`
          : `Large buying (${L.cite('flow.buy')}) and selling (${L.cite('flow.sell')}) were close to even.`);
  }

  // 9. A volume spike.
  if (L.has('move.spike')) {
    const x = L.value('move.spike');
    push('volume', 'A burst of volume', x >= 3 ? 'supported' : 'ruled out', 2,
      x >= 3 ? `Hourly volume ran at ${L.cite('move.spike')} its usual level.` : `Hourly volume was ${L.cite('move.spike')} its usual level, no burst.`);
  }

  // 10. A thin pool: little money moves the price a lot.
  if (L.has('pool.reserve') && L.has('move.volume')) {
    const ratio = L.value('move.volume') / Math.max(1, L.value('pool.reserve'));
    push('thin', 'A thin pool', ratio >= 1 ? 'supported' : 'ruled out', 2,
      ratio >= 1 ? `${L.cite('move.volume')} traded through a pool holding ${L.cite('pool.reserve')}: a thin pool moves on little money.`
        : `The pool holds ${L.cite('pool.reserve')} against ${L.cite('move.volume')} traded, deep enough not to explain it.`);
  }

  // Modifier on the whale: a fresh wallet.
  if (L.has('whale.ageD')) {
    const fresh = L.value('whale.ageD') < 7;
    const w = H.find((h) => h.id === 'whale');
    if (w && w.status === 'supported') w.why += fresh ? ` That wallet's first transaction on Solana was ${L.cite('whale.ageD')} ago.` : ` That wallet has been on Solana for at least ${L.cite('whale.ageD')}.`;
  } else if (L.has('whale.busy')) {
    const w = H.find((h) => h.id === 'whale');
    if (w && w.status === 'supported') w.why += ' That wallet has over a thousand recent transactions on Solana: a bot or a router.';
  }

  const order = { supported: 0, 'ruled out': 1, untested: 2 };
  return H.sort((a, b) => order[a.status] - order[b.status] || b.weight - a.weight);
}

/** The note: a headline, the likely causes, what was ruled out, and context. Plain text with [n] citations. */
export function writeNote(ev, hyps, L) {
  const sym = `$${ev.info?.symbol || ev.symbol || 'TOKEN'}`;
  const verb = ev.move.up ? 'rose' : 'fell';
  const headline = `${sym} ${verb} ${L.cite('move.pct')} in ${L.cite('move.hours')}, ${L.cite('move.window')}.`;
  const supported = hyps.filter((h) => h.status === 'supported').slice(0, 4);
  const ruled = hyps.filter((h) => h.status === 'ruled out');
  const untested = hyps.filter((h) => h.status === 'untested');
  const lines = [{ kind: 'headline', text: headline }];
  if (supported.length) for (const h of supported) lines.push({ kind: 'cause', id: h.id, title: h.title, text: h.why });
  else lines.push({ kind: 'cause', id: 'none', title: 'No clear cause', text: 'None of the explanations the agent can test held up.' });
  for (const h of ruled) lines.push({ kind: 'ruled', id: h.id, title: h.title, text: h.why });
  for (const h of untested) lines.push({ kind: 'untested', id: h.id, title: h.title, text: h.why });
  if (L.has('move.since')) lines.push({ kind: 'since', text: `Since then the price has moved ${L.cite('move.since')}.` });
  const ctx = [];
  if (L.has('mint.authority')) ctx.push(`Mint authority on Solana: ${L.cite('mint.authority')}.`);
  if (L.has('holders.top10')) ctx.push(`The ten largest holders own ${L.cite('holders.top10')}.`);
  if (ctx.length) lines.push({ kind: 'context', text: ctx.join(' ') });
  const tweet = [headline, ...supported.slice(0, 2).map((h) => h.why)].join(' ');
  return {
    headline,
    verdict: supported.length ? supported.map((h) => h.title).join(' + ') : 'No clear cause',
    lines,
    text: lines.map((l) => l.text).join('\n'),
    tweet,
  };
}

/** Which tokens moved: trending pools with a large 1 h or 6 h change, one entry per token. */
export const STABLE_OR_SOL = new Set(['So11111111111111111111111111111111111111112', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB']);
export function pickMovers(pools, { h1 = 15, h6 = 30, minReserveUsd = 10_000 } = {}) {
  const seen = new Set();
  const out = [];
  for (const p of pools) {
    const mint = STABLE_OR_SOL.has(p.baseMint) ? p.quoteMint : p.baseMint;
    if (!mint || STABLE_OR_SOL.has(mint) || seen.has(mint)) continue;
    if (p.reserveUsd < minReserveUsd) continue;
    const c1 = Math.abs(p.change.h1 ?? 0), c6 = Math.abs(p.change.h6 ?? 0);
    if (c1 < h1 && c6 < h6) continue;
    seen.add(mint);
    out.push({ mint, pool: p.address, name: p.name, h1: p.change.h1, h6: p.change.h6, score: Math.max(c1 / h1, c6 / h6) });
  }
  return out.sort((a, b) => b.score - a.score);
}
