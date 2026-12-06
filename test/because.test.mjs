import test from 'node:test';
import assert from 'node:assert/strict';
import { Ledger, fmt, verify } from '../src/ledger.mjs';
import { findMove, changeOver, flow, testHypotheses, writeNote, pickMovers } from '../src/move.mjs';
import { noteMessage } from '../src/notify.mjs';

const H = 3600;
const src = { api: 'CoinGecko', call: 'GET /test', at: '2026-12-06T00:00:00Z' };
// 30 hourly candles, flat at 1.0 with volume 100, then a jump to 2.0 over hours 25-26.
const t0 = 1_800_000_000 - (1_800_000_000 % H);
const flat = (n, from = 0) => Array.from({ length: n }, (_, i) => [t0 + (from + i) * H, 1, 1.01, 0.99, 1, 100]);
const candles = [...flat(25), [t0 + 25 * H, 1, 1.5, 1, 1.5, 900], [t0 + 26 * H, 1.5, 2.1, 1.4, 2, 1200], ...flat(3, 27).map((c) => [c[0], 2, 2, 2, 2, 100])];
const now = t0 + 30 * H;

test('findMove finds the jump, its length, volume burst and what came after', () => {
  const m = findMove(candles, { now });
  assert.equal(m.start, t0 + 25 * H);
  assert.equal(m.end, t0 + 27 * H);
  assert.equal(m.hours, 2);
  assert.ok(Math.abs(m.pct - 100) < 1e-9);
  assert.equal(m.volumeUsd, 2100);
  assert.ok(Math.abs(m.spike - 10.5) < 1e-9);
  assert.equal(m.sincePct, 0);
});

test('changeOver measures SOL over the same hours', () => {
  const sol = candles.map((c) => [c[0], 100, 100, 100, c[0] >= t0 + 25 * H && c[0] < t0 + 27 * H ? 101 : 100, 1]);
  assert.ok(Math.abs(changeOver(sol, t0 + 25 * H, t0 + 27 * H) - 1) < 1e-9);
});

test('flow: totals inside the window, top buyer share, developer sales, coverage', () => {
  const s = t0 + 25 * H, e = t0 + 27 * H;
  const trades = [
    { t: s + 10, wallet: 'A', kind: 'buy', usd: 600 },
    { t: s + 20, wallet: 'B', kind: 'buy', usd: 200 },
    { t: s + 30, wallet: 'A', kind: 'buy', usd: 200 },
    { t: s + 40, wallet: 'DEV', kind: 'sell', usd: 300 },
    { t: e + 10, wallet: 'C', kind: 'buy', usd: 999 }, // after the window
    { t: s + 50, wallet: 'X', kind: 'buy', usd: 5000, anomalous: true },
  ];
  const f = flow(trades, s, e, { developer: 'DEV' });
  assert.equal(f.buyUsd, 1000);
  assert.equal(f.sellUsd, 300);
  assert.equal(f.topBuyer.wallet, 'A');
  assert.equal(f.topBuyer.share, 80);
  assert.equal(f.devSoldUsd, 300);
  assert.equal(f.covered, true); // fewer than 300 trades: the list is complete
  const full = Array.from({ length: 300 }, (_, i) => ({ t: e + i, wallet: 'Z', kind: 'buy', usd: 1 }));
  assert.equal(flow(full, s, e).covered, false); // 300 newest trades, all after the move: incomplete
});

test('hypotheses: market ruled out, whale supported, note cites and verifies', () => {
  const L = new Ledger();
  const move = findMove(candles, { now });
  L.add('move.pct', { label: 'move', value: move.pct, display: fmt.share(Math.abs(move.pct)), src });
  L.add('move.hours', { label: 'len', value: 2, display: fmt.hours(2), src });
  L.add('move.window', { label: 'when', value: [move.start, move.end], display: fmt.window(move.start, move.end), src });
  L.add('move.volume', { label: 'vol', value: 2100, display: fmt.usd(2100), src });
  L.add('pool.reserve', { label: 'liq', value: 50000, display: fmt.usd(50000), src });
  L.add('sol.pct', { label: 'sol', value: 1, display: fmt.pct(1), src });
  L.add('flow.floor', { label: 'floor', value: 100, display: fmt.usd(100), src });
  L.add('flow.coverage', { label: 'cov', value: 62, display: fmt.share(62), src });
  L.add('flow.buy', { label: 'buy', value: 1000, display: fmt.usd(1000), src });
  L.add('flow.sell', { label: 'sell', value: 300, display: fmt.usd(300), src });
  L.add('flow.topShare', { label: 'top', value: 80, display: fmt.share(80), src });
  L.add('flow.topUsd', { label: 'top usd', value: 800, display: fmt.usd(800), src });
  const ev = { move, info: { symbol: 'T3ST', developer: null }, flow: { covered: true } };
  const hyps = testHypotheses(ev, L);
  const by = Object.fromEntries(hyps.map((h) => [h.id, h.status]));
  assert.equal(by.market, 'ruled out');
  assert.equal(by.whale, 'supported');
  assert.equal(by.flow, 'supported');
  assert.equal(by.thin, 'ruled out');
  assert.equal(hyps[0].id, 'whale'); // highest weight first
  const note = writeNote(ev, hyps, L);
  assert.match(note.headline, /^\$T3ST rose 100% \[1\] in 2 hours \[2\]/);
  const v = verify(note.text, L, { allow: ['$T3ST'] });
  assert.equal(v.ok, true, JSON.stringify(v.problems));
  assert.ok(v.numbers >= 8);
  assert.match(noteMessage({ ...note, note, facts: L.facts, hypotheses: hyps, id: 'x' }), /Sources:\n\[/);
});

test('verify rejects a number with no source and a citation next to the wrong value', () => {
  const L = new Ledger();
  L.add('a', { label: 'a', value: 12, display: '+12%', src });
  assert.equal(verify('It rose +12% [1].', L).ok, true);
  assert.equal(verify('It rose +12% [1] after 3 whales bought.', L).ok, false);
  assert.equal(verify('It rose +15% [1].', L).ok, false);
  assert.equal(verify('It rose +12% [2].', L).ok, false);
  assert.equal(verify('$B2 rose +12% [1].', L, { allow: ['$B2'] }).ok, true);
});

test('pickMovers keeps one entry per token, skips SOL/stables and thin pools, sorts by size', () => {
  const p = (base, quote, h1, h6, reserveUsd = 50_000) => ({ address: base + quote, name: base, baseMint: base, quoteMint: quote, reserveUsd, change: { h1, h6 } });
  const SOL = 'So11111111111111111111111111111111111111112';
  const out = pickMovers([p('AAA', SOL, 20, 10), p('BBB', SOL, 2, 90), p('AAA', SOL, 40, 40), p('CCC', SOL, 50, 50, 500), p(SOL, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 30, 30), p('DDD', SOL, 1, 5)]);
  assert.deepEqual(out.map((m) => m.mint), ['BBB', 'AAA']);
});

test('fmt helpers', () => {
  assert.equal(fmt.pct(1247.3), '+1247%');
  assert.equal(fmt.pct(-3.24), '-3.2%');
  assert.equal(fmt.usd(1234), '$1.2k');
  assert.equal(fmt.usd(23456), '$23k');
  assert.equal(fmt.usd(1.5e6), '$1.5M');
  assert.equal(fmt.hours(1), '1 hour');
  assert.equal(fmt.hours(700), '29 days');
  assert.equal(fmt.window(t0, t0 + 2 * H), `${new Date(t0 * 1000).toISOString().slice(11, 16)} to ${new Date((t0 + 2 * H) * 1000).toISOString().slice(11, 16)} UTC`);
});

test('notify posts to each configured target and nothing when none is set', async () => {
  const { notify } = await import('../src/notify.mjs');
  const L = new Ledger();
  L.add('a', { label: 'a', value: 12, display: '+12%', src });
  const r = { id: 'x', note: { text: 'It rose +12% [1].', lines: [{ kind: 'headline', text: 'It rose +12% [1].' }] }, facts: L.facts, hypotheses: [] };
  const seen = [];
  const fake = async (url, opts) => { seen.push([url, JSON.parse(opts.body)]); return { ok: true, status: 200 }; };
  assert.equal(await notify(r, {}, fake), null);
  const sent = await notify(r, { DISCORD_WEBHOOK_URL: 'https://d/x', TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: '1' }, fake);
  assert.equal(sent, 'discord, telegram');
  assert.match(seen[0][1].content, /\[1\] CoinGecko: GET \/test/);
  assert.equal(seen[1][0], 'https://api.telegram.org/bott/sendMessage');
});
