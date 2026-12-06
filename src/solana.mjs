// Read-only Solana reads: the mint account (authorities, supply) and the history of a wallet
// (how old it is, who sent it its first SOL).
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const RPC_URL = () => process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const isValidAddress = (s) => typeof s === 'string' && B58.test(s);

let last = 0;
export async function rpc(method, params, { url = RPC_URL(), retries = 6, gapMs = 120 } = {}) {
  for (let attempt = 0; ; attempt++) {
    const wait = last + gapMs - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(20_000) }).catch(() => ({ status: 0 }));
    if (res.status === 429 || res.status >= 500 || res.status === 0) {
      if (attempt >= retries) throw new Error(`RPC ${method}: HTTP ${res.status}`);
      await sleep(Math.min(10_000, 600 * 2 ** attempt));
      continue;
    }
    const body = await res.json();
    if (body.error) throw new Error(`RPC ${method}: ${body.error.message}`);
    return body.result;
  }
}

const SYSTEM = '11111111111111111111111111111111';

/** Pure: in a parsed transaction, who sent SOL to `wallet`? Falls back to the fee payer. */
export function funderOf(tx, wallet) {
  if (!tx) return null;
  const ixs = [...(tx.transaction?.message?.instructions || []), ...(tx.meta?.innerInstructions || []).flatMap((x) => x.instructions || [])];
  for (const ix of ixs) {
    const info = ix.parsed?.info;
    if (ix.programId === SYSTEM && ix.parsed?.type?.startsWith('transfer') && info?.destination === wallet && info.source !== wallet) return info.source;
    if (ix.programId === SYSTEM && ix.parsed?.type?.startsWith('createAccount') && info?.newAccount === wallet && info.source !== wallet) return info.source;
  }
  const keys = tx.transaction?.message?.accountKeys || [];
  const payer = typeof keys[0] === 'string' ? keys[0] : keys[0]?.pubkey;
  return payer && payer !== wallet ? payer : null;
}

/** Age and first funder of one wallet. Wallets with 1,000+ recent transactions are marked `full`. */
export async function walletProfile(wallet, { limit = 1000 } = {}) {
  const sigs = (await rpc('getSignaturesForAddress', [wallet, { limit }])) || [];
  const full = sigs.length >= limit;
  const oldest = sigs[sigs.length - 1];
  let funder = null;
  if (oldest && !full) {
    const tx = await rpc('getTransaction', [oldest.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }]).catch(() => null);
    funder = funderOf(tx, wallet);
  }
  return { wallet, sigs: sigs.length, full, firstSeen: oldest?.blockTime ?? null, funder };
}

/** A funder with 1,000+ transactions in under 3 days behaves like an exchange or a service. */
export async function isBusyFunder(address) {
  const sigs = (await rpc('getSignaturesForAddress', [address, { limit: 1000 }])) || [];
  if (sigs.length < 1000) return false;
  return (sigs[0].blockTime || 0) - (sigs[sigs.length - 1].blockTime || 0) < 3 * 86400;
}

/** The mint account as Solana sees it right now: authorities, supply, program. */
export async function mintInfo(mint) {
  const r = await rpc('getAccountInfo', [mint, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
  const v = r?.value;
  const info = v?.data?.parsed?.info;
  if (!info) return null;
  return {
    program: v.owner === 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PazkGNE2mnkWqU' ? 'Token-2022' : 'SPL Token',
    mintAuthority: info.mintAuthority || null,
    freezeAuthority: info.freezeAuthority || null,
    supply: Number(info.supply) / 10 ** info.decimals,
    decimals: info.decimals,
  };
}
