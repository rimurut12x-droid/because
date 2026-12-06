// The investigator: given a Solana token, it finds the move, gathers evidence with CoinGecko and Solana,
// tests each explanation and writes a note in which every number cites the call it came from.
// It decides as it goes: it stops on quiet tokens, raises its trade-size floor when the trade list
// does not reach back far enough, and only looks up a wallet on Solana when one wallet stands out.
import { Ledger, fmt, verify } from './ledger.mjs';
import { findMove, changeOver, flow, testHypotheses, writeNote, STABLE_OR_SOL } from './move.mjs';
import { mintInfo, walletProfile, isValidAddress } from './solana.mjs';

const HOUR = 3600;
export const SOL_USDC_POOL = 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE'; // Orca SOL/USDC, base = SOL
const niceFloor = (x) => {
  const steps = [25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];
  return steps.find((s) => s >= x) || 10000;
};

export async function investigate(mint, { cg, now = Math.floor(Date.now() / 1000), minMovePct = 8, lookbackH = 24, onStep = () => {} } = {}) {
  if (!isValidAddress(mint)) throw Object.assign(new Error('Not a Solana token address.'), { status: 400 });
  if (STABLE_OR_SOL.has(mint)) throw Object.assign(new Error('SOL and stablecoins are the yardstick here, not the subject.'), { status: 400 });
  const L = new Ledger();
  const steps = [];
  const step = (tool, input, result) => { const s = { at: new Date().toISOString(), tool, input, result }; steps.push(s); onStep(s); };
  const rpcSrc = (method, arg) => ({ api: 'Solana RPC', call: `${method}(${arg})`, at: new Date().toISOString() });

  // 1. Who is this token?
  const info = await cg.tokenInfo(mint);
  const infoSrc = cg.lastSrc;
  if (!info) throw Object.assign(new Error('CoinGecko has no Solana token at this address.'), { status: 404 });
  step('coingecko.token_info', { mint }, `${info.name} ($${info.symbol}), ${info.holders ?? '?'} holders, developer ${info.developer ? 'listed' : 'not listed'}`);
  if (info.top10Pct != null) L.add('holders.top10', { label: 'Share of supply held by the ten largest holders', value: info.top10Pct, display: fmt.share(info.top10Pct), src: infoSrc });

  // 2. Where does it trade?
  const pools = await cg.tokenPools(mint);
  const poolsSrc = cg.lastSrc;
  const main = pools.find((p) => p.reserveUsd > 0) || pools[0];
  if (!main) throw Object.assign(new Error('No pools for this token.'), { status: 422 });
  step('coingecko.token_pools', { mint }, `${pools.length} pools; deepest ${main.name} on ${main.dex}, ${fmt.usd(main.reserveUsd)} liquidity`);
  L.add('pool.reserve', { label: `Liquidity in the main pool (${main.name}, ${main.dex})`, value: main.reserveUsd, display: fmt.usd(main.reserveUsd), src: poolsSrc });

  // 3. What moved, and when?
  const side = main.baseMint === mint ? 'base' : 'quote';
  const candles = await cg.hourCandles(main.address, { limit: 48, side });
  const candleSrc = cg.lastSrc;
  const move = findMove(candles, { now, lookbackH, maxSpan: Math.min(4, lookbackH) });
  if (!move) throw Object.assign(new Error('No trading in the last 24 hours.'), { status: 422 });
  step('coingecko.pool_ohlcv_hour', { pool: main.address, limit: 48 }, `biggest move in the last ${fmt.hours(lookbackH)}: ${fmt.pct(move.pct)}, ${fmt.window(move.start, Math.min(move.end, now))}`);
  const base = { mint, symbol: info.symbol, name: info.name, image: info.image, pool: { address: main.address, name: main.name, dex: main.dex }, candles, generatedAt: new Date(now * 1000).toISOString() };
  if (Math.abs(move.pct) < minMovePct) {
    step('decide', { minMovePct }, `largest move is under ${minMovePct}%: nothing to explain, stopping`);
    return { ...base, status: 'quiet', move, steps, facts: L.facts, calls: cg.calls.count };
  }
  L.add('move.pct', { label: 'Price change over the move', value: move.pct, display: fmt.share(Math.abs(move.pct)), src: candleSrc, derived: `last close in the window / first open in the window - 1 = ${fmt.pct(move.pct)}` });
  // A move still inside the current hour ends now, not at the end of the hour.
  const endShown = Math.min(move.end, now);
  L.add('move.hours', { label: 'Length of the move', value: (endShown - move.start) / HOUR, display: fmt.hours((endShown - move.start) / HOUR), src: candleSrc });
  L.add('move.window', { label: 'When it happened', value: [move.start, endShown], display: fmt.window(move.start, endShown), src: candleSrc });
  L.add('move.volume', { label: 'USD volume during the move', value: move.volumeUsd, display: fmt.usd(move.volumeUsd), src: candleSrc, derived: 'sum of hourly volume in the window' });
  if (move.spike != null && move.baselineHours >= 3) L.add('move.spike', { label: 'Hourly volume vs the median hour of the day before', value: move.spike, display: fmt.mult(move.spike), src: candleSrc, derived: `mean hourly volume in the window / median of ${move.baselineHours} earlier hours` });
  const lastT = candles[candles.length - 1][0];
  if (lastT >= move.end) L.add('move.since', { label: 'Price change since the move ended', value: move.sincePct, display: fmt.pct(move.sincePct), src: candleSrc });
  const created = main.createdAt ? Date.parse(main.createdAt) / 1000 : null;
  if (created) L.add('pool.opened', { label: 'When the main pool opened', value: main.createdAt, display: fmt.when(created), src: poolsSrc });
  if (created) L.add('pool.ageH', { label: 'Age of the main pool when the move started', value: (move.start - created) / HOUR, display: fmt.hours(Math.max(0, (move.start - created) / HOUR)), src: poolsSrc });
  if (info.launchpad?.completedAt) L.add('launch.at', { label: 'Launchpad graduation time', value: info.launchpad.completedAt, display: fmt.when(Date.parse(info.launchpad.completedAt) / 1000), src: infoSrc });
  const newPools = pools.filter((p) => p.address !== main.address && p.createdAt && Date.parse(p.createdAt) / 1000 >= move.start - 2 * HOUR && Date.parse(p.createdAt) / 1000 <= move.end);
  L.add('pools.new', { label: 'Pools for this token created around the move', value: newPools.length, display: fmt.int(newPools.length), src: poolsSrc, derived: newPools.map((p) => `${p.name} (${p.dex})`).join(', ') || null });

  // 4. Was it the market?
  const sol = await cg.hourCandles(SOL_USDC_POOL, { limit: 48, side: 'base', ttl: 10 * 60_000 });
  const solSrc = cg.lastSrc;
  const solPct = changeOver(sol, move.start, move.end);
  step('coingecko.pool_ohlcv_hour', { pool: 'SOL/USDC', limit: 48 }, solPct == null ? 'no SOL candles for the window' : `SOL ${fmt.pct(solPct)} over the same hours`);
  if (solPct != null) L.add('sol.pct', { label: 'SOL price change over the same hours', value: solPct, display: fmt.pct(solPct), src: solSrc });

  // 5. Who traded? Large trades only, with a floor sized so the newest 300 reach back to the move.
  const since = candles.filter((c) => c[0] >= move.start).reduce((a, c) => a + c[5], 0);
  let floor = niceFloor(since / 3000);
  let trades = await cg.trades(main.address, { minUsd: floor });
  let tradesSrc = cg.lastSrc;
  let fl = flow(trades, move.start, move.end, { developer: info.developer });
  step('coingecko.pool_trades', { pool: main.address, min_usd: floor }, `${trades.length} trades; ${fl.covered ? 'reaches back to the move' : 'does not reach back to the move'}`);
  for (let i = 0; i < 5 && !fl.covered && floor < 10000; i++) {
    floor = niceFloor(floor * 2);
    step('decide', {}, `raising the trade-size floor to ${fmt.usd(floor)} so the list reaches the move`);
    trades = await cg.trades(main.address, { minUsd: floor });
    tradesSrc = cg.lastSrc;
    fl = flow(trades, move.start, move.end, { developer: info.developer });
    step('coingecko.pool_trades', { pool: main.address, min_usd: floor }, `${trades.length} trades; ${fl.covered ? 'reaches back to the move' : 'still short'}`);
  }
  if (fl.covered && fl.trades > 0) {
    const tsrc = { ...tradesSrc };
    L.add('flow.floor', { label: 'Smallest trade counted', value: floor, display: fmt.usd(floor), src: tsrc });
    L.add('flow.buy', { label: `Large buys during the move (trades of ${fmt.usd(floor)} or more)`, value: fl.buyUsd, display: fmt.usd(fl.buyUsd), src: tsrc, derived: 'sum of buy trades inside the window' });
    L.add('flow.coverage', { label: 'Share of the move\'s volume in the trades counted', value: ((fl.buyUsd + fl.sellUsd) / Math.max(1, move.volumeUsd)) * 100, display: fmt.share(((fl.buyUsd + fl.sellUsd) / Math.max(1, move.volumeUsd)) * 100), src: tsrc, derived: 'counted trades / hourly-candle volume of the window' });
    L.add('flow.sell', { label: `Large sells during the move (trades of ${fmt.usd(floor)} or more)`, value: fl.sellUsd, display: fmt.usd(fl.sellUsd), src: tsrc, derived: 'sum of sell trades inside the window' });
    const top = move.up ? fl.topBuyer : fl.topSeller;
    const sideUsd = move.up ? fl.buyUsd : fl.sellUsd;
    if (top && sideUsd > 0) {
      L.add('flow.topShare', { label: `Top ${move.up ? 'buyer' : 'seller'}'s share of large ${move.up ? 'buying' : 'selling'}`, value: top.share, display: fmt.share(top.share), src: tsrc, derived: `wallet ${top.wallet}` });
      L.add('flow.topUsd', { label: `Top ${move.up ? 'buyer' : 'seller'}'s volume`, value: move.up ? top.buyUsd : top.sellUsd, display: fmt.usd(move.up ? top.buyUsd : top.sellUsd), src: tsrc, derived: `wallet ${top.wallet}` });
    }
    if (fl.devSoldUsd > 0) L.add('flow.devSold', { label: 'Developer wallet sales during the move', value: fl.devSoldUsd, display: fmt.usd(fl.devSoldUsd), src: tsrc, derived: `wallet ${info.developer}` });
  }

  // 6. Solana: the mint itself, and the standout wallet if there is one.
  const mi = await mintInfo(mint).catch(() => null);
  step('solana.getAccountInfo', { mint }, mi ? `mint authority ${mi.mintAuthority ? 'still set' : 'revoked'}, freeze authority ${mi.freezeAuthority ? 'set' : 'revoked'}, ${mi.program}` : 'not readable');
  if (mi) L.add('mint.authority', { label: 'Mint authority (can more tokens be printed?)', value: mi.mintAuthority, display: mi.mintAuthority ? 'still set, more can be minted' : 'revoked', src: rpcSrc('getAccountInfo', mint) });
  const top = move.up ? fl.topBuyer : fl.topSeller;
  let whale = null;
  if (L.has('flow.topShare') && L.value('flow.topShare') >= 25 && L.value('flow.coverage') >= 25 && top) {
    step('decide', {}, `one wallet did ${fmt.share(top.share)} of the ${move.up ? 'buying' : 'selling'}: looking it up on Solana`);
    whale = await walletProfile(top.wallet).catch(() => null);
    const src = rpcSrc('getSignaturesForAddress', top.wallet);
    if (whale?.full) { L.add('whale.busy', { label: 'Standout wallet has 1,000+ recent transactions', value: true, display: 'yes', src }); step('solana.getSignaturesForAddress', { wallet: top.wallet }, '1,000+ recent transactions: a bot or router'); }
    else if (whale?.firstSeen) {
      const d = (now - whale.firstSeen) / 86400;
      L.add('whale.ageD', { label: "Standout wallet's age (first transaction we can see)", value: d, display: fmt.days(d), src, derived: `wallet ${top.wallet}` });
      step('solana.getSignaturesForAddress', { wallet: top.wallet }, `first transaction ${fmt.days(d)} ago`);
    }
  }

  // 7. Decide and write.
  const ev = { move, info, flow: fl, symbol: info.symbol };
  const hypotheses = testHypotheses(ev, L);
  const note = writeNote(ev, hypotheses, L);
  const check = verify(note.text, L, { allow: [`$${info.symbol}`] });
  step('verify', {}, check.ok ? `all ${check.numbers} numbers trace to a source` : `${check.problems.length} ungrounded sentence(s)`);
  return {
    ...base,
    status: 'explained',
    id: `${info.symbol.replace(/[^A-Za-z0-9]/g, '').slice(0, 12) || 'token'}-${new Date(now * 1000).toISOString().slice(0, 16).replace(/[-:T]/g, '')}`,
    move,
    sol: sol.map((c) => [c[0], c[4]]),
    flow: { ...fl, floor },
    whale,
    mintInfo: mi,
    hypotheses,
    note,
    verify: check,
    facts: L.facts,
    steps,
    calls: cg.calls.count,
    source: { coingecko: cg.plan },
  };
}
