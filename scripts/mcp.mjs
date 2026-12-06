// Because as an MCP server (stdio), so Claude, Cursor or any MCP client can ask it why a token moved.
//   claude mcp add because -- node /path/to/because/scripts/mcp.mjs
// Tools: find_movers, explain_move, recent_notes. Answers carry their sources; nothing is signed or traded.
import { createInterface } from 'node:readline';
import { loadEnv } from '../src/env.mjs';
import { makeCoingecko } from '../src/coingecko.mjs';
import { investigate } from '../src/agent.mjs';
import { pickMovers } from '../src/move.mjs';
import { saveNote, listNotes } from '../src/store.mjs';

loadEnv();
const cg = makeCoingecko(undefined, { cacheMs: 60_000 });
const log = (...a) => console.error('[because]', ...a);

const TOOLS = [
  {
    name: 'find_movers',
    description: 'Solana tokens in CoinGecko trending pools that moved sharply in the last 1 or 6 hours.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number', description: 'How many (default 10)' } } },
  },
  {
    name: 'explain_move',
    description: 'Investigate why a Solana token moved: finds its biggest move in the last 24 h, tests explanations (market, launch, graduation, new pools, one wallet, developer selling, flow, volume, thin pool) with CoinGecko and Solana data, and returns a note in which every number cites its source.',
    inputSchema: { type: 'object', properties: { mint: { type: 'string', description: 'Solana token mint address' }, hours: { type: 'number', description: 'Look for the move in the last N hours (default 24)' } }, required: ['mint'] },
  },
  {
    name: 'recent_notes',
    description: 'Notes Because has already written (by its watcher or on request), newest first.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
  },
];

async function call(name, args = {}) {
  if (name === 'find_movers') {
    const pools = [...(await cg.trendingPools({ duration: '1h' })), ...(await cg.trendingPools({ duration: '6h' }))];
    const movers = pickMovers(pools).slice(0, args.limit || 10);
    return { text: movers.map((m) => `${m.name}  mint ${m.mint}  1h ${m.h1}%  6h ${m.h6}%`).join('\n') || 'No sharp movers right now.', data: movers };
  }
  if (name === 'explain_move') {
    const r = await investigate(String(args.mint || ''), { cg, lookbackH: Math.min(24, Math.max(1, Number(args.hours) || 24)), onStep: (s) => log(s.tool, s.result) });
    if (r.status === 'quiet') return { text: `${r.symbol}: no hourly move over 8% in the last 24 hours, nothing to explain.`, data: { status: 'quiet' } };
    r.by = 'mcp';
    saveNote(r);
    const used = new Set([...r.note.text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])));
    const sources = r.facts.filter((f) => used.has(f.n)).map((f) => `[${f.n}] ${f.label}: ${f.display}. ${f.src?.api} ${f.src?.call} at ${f.src?.at}${f.derived ? ` (${f.derived})` : ''}`);
    const text = `${r.note.text}\n\nGrounding check: ${r.verify.ok ? `passed, ${r.verify.numbers} numbers traced` : 'FAILED'}\n\nSources:\n${sources.join('\n')}`;
    return { text, data: { id: r.id, verdict: r.note.verdict, note: r.note.lines, hypotheses: r.hypotheses, facts: r.facts.filter((f) => used.has(f.n)), grounded: r.verify.ok } };
  }
  if (name === 'recent_notes') {
    const notes = listNotes(args.limit || 10);
    return { text: notes.map((n) => `${n.generatedAt.slice(0, 16)} UTC  ${n.headline}  (${n.verdict})`).join('\n') || 'No notes yet.', data: notes };
  }
  throw new Error(`unknown tool ${name}`);
}

const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
const rl = createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  const { id, method, params } = msg;
  if (id === undefined) return; // notifications
  try {
    if (method === 'initialize') return send({ jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'because', version: '1.0.0' } } });
    if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
    if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    if (method === 'tools/call') {
      try {
        const out = await call(params.name, params.arguments);
        return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: out.text }], structuredContent: { result: out.data } } });
      } catch (e) {
        return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: e.message }], isError: true } });
      }
    }
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  } catch (e) {
    send({ jsonrpc: '2.0', id, error: { code: -32603, message: e.message } });
  }
});
log('ready on stdio');
