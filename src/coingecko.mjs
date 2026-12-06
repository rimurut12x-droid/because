// CoinGecko onchain API client for Solana. Every call leaves a receipt (`lastSrc`) so the agent can cite it.
// - CG_API_KEY + CG_PLAN=pro  -> https://pro-api.coingecko.com/api/v3/onchain (Analyst/Lite/Pro keys)
// - CG_API_KEY + CG_PLAN=demo -> https://api.coingecko.com/api/v3/onchain    (free Demo keys)
// - no key                    -> https://api.geckoterminal.com/api/v2           (CoinGecko's public onchain API)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function coingeckoConfig(env = process.env) {
  const key = env.CG_API_KEY || '';
  const plan = (env.CG_PLAN || (key ? 'pro' : 'public')).toLowerCase();
  if (key && plan === 'pro') return { base: 'https://pro-api.coingecko.com/api/v3/onchain', headers: { 'x-cg-pro-api-key': key }, plan, minGapMs: 130 };
  if (key && plan === 'demo') return { base: 'https://api.coingecko.com/api/v3/onchain', headers: { 'x-cg-demo-api-key': key }, plan, minGapMs: 2100 };
  return { base: 'https://api.geckoterminal.com/api/v2', headers: {}, plan: 'public', minGapMs: 2100 };
}

export function makeCoingecko(cfg = coingeckoConfig(), { fetchImpl = fetch, retries = 6, cacheMs = 0 } = {}) {
  let last = 0;
  let queue = Promise.resolve();
  const calls = { count: 0 };
  const cache = new Map();
  const api = { lastSrc: null };

  // Receipts never contain the API key: only the path and the time it was fetched.
  async function get(path, { ttl = cacheMs } = {}) {
    const hit = cache.get(path);
    if (hit && Date.now() - hit.at < ttl) { api.lastSrc = hit.src; return hit.body; }
    const run = async () => {
      for (let attempt = 0; ; attempt++) {
        const wait = last + cfg.minGapMs - Date.now();
        if (wait > 0) await sleep(wait);
        last = Date.now();
        calls.count++;
        const res = await fetchImpl(cfg.base + path, { headers: { accept: 'application/json', ...cfg.headers }, signal: AbortSignal.timeout(20_000) }).catch((e) => ({ status: 0, error: e }));
        if (res.status === 404) return null;
        if (res.status === 429 || res.status >= 500 || res.status === 0) {
          if (attempt >= retries) throw new Error(`CoinGecko ${path}: HTTP ${res.status}`);
          await sleep(Math.min(30_000, 2000 * 2 ** attempt));
          continue;
        }
        if (!res.ok) throw new Error(`CoinGecko ${path}: HTTP ${res.status}`);
        return res.json();
      }
    };
    const p = queue.then(run, run);
    queue = p.catch(() => {});
    const body = await p;
    const src = { api: 'CoinGecko', call: `GET /onchain${path.replace(/^\/networks/, '/networks')}`, at: new Date().toISOString() };
    api.lastSrc = src;
    if (ttl) cache.set(path, { at: Date.now(), body, src });
    return body;
  }

  const num = (x) => (x == null ? null : Number(x));
  const poolOf = (p) => {
    const a = p.attributes;
    const pc = a.price_change_percentage || {};
    return {
      address: a.address,
      name: a.name,
      dex: p.relationships?.dex?.data?.id || null,
      reserveUsd: Number(a.reserve_in_usd || 0),
      createdAt: a.pool_created_at,
      priceUsd: Number(a.base_token_price_usd || 0),
      volume24hUsd: Number(a.volume_usd?.h24 || 0),
      change: { m5: num(pc.m5), h1: num(pc.h1), h6: num(pc.h6), h24: num(pc.h24) },
      baseMint: p.relationships?.base_token?.data?.id?.replace(/^solana_/, '') || null,
      quoteMint: p.relationships?.quote_token?.data?.id?.replace(/^solana_/, '') || null,
    };
  };

  /** Token profile: name, symbol, holders, authorities, developer, launchpad, categories. */
  async function tokenInfo(mint) {
    const body = await get(`/networks/solana/tokens/${mint}/info`);
    const a = body?.data?.attributes;
    if (!a) return null;
    const lp = a.launchpad_details || null;
    return {
      mint,
      name: a.name,
      symbol: a.symbol,
      image: a.image_url && a.image_url !== 'missing.png' ? a.image_url : null,
      coingeckoId: a.coingecko_coin_id || null,
      categories: a.categories || [],
      holders: a.holders?.count ?? null,
      top10Pct: a.holders?.distribution_percentage?.top_10 == null ? null : Number(a.holders.distribution_percentage.top_10),
      mintAuthority: a.mint_authority ?? null,
      freezeAuthority: a.freeze_authority ?? null,
      developer: a.developer_address || null,
      developerPct: a.developer_holding_percentage == null ? null : Number(a.developer_holding_percentage),
      launchpad: lp ? { completed: !!lp.completed, completedAt: lp.completed_at || null, pool: lp.migrated_destination_pool_address || null } : null,
      gtScore: a.gt_score == null ? null : Number(a.gt_score),
    };
  }

  /** Pools that trade this token, deepest first. */
  async function tokenPools(mint) {
    const body = await get(`/networks/solana/tokens/${mint}/pools?page=1`);
    return (body?.data || []).map(poolOf).sort((a, b) => b.reserveUsd - a.reserveUsd);
  }

  async function pool(address) {
    const body = await get(`/networks/solana/pools/${address}`);
    return body?.data ? poolOf(body.data) : null;
  }

  /** Hourly USD candles for one side of a pool, ascending: [t, o, h, l, c, v]. */
  async function hourCandles(address, { limit = 48, side = 'base', ttl } = {}) {
    const body = await get(`/networks/solana/pools/${address}/ohlcv/hour?aggregate=1&limit=${limit}&currency=usd&token=${side}`, { ttl });
    return (body?.data?.attributes?.ohlcv_list || []).map((c) => c.map(Number)).sort((a, b) => a[0] - b[0]);
  }

  /** Trades of at least `minUsd` in the last 24 h (newest 300), newest first. */
  async function trades(address, { minUsd = 0 } = {}) {
    const body = await get(`/networks/solana/pools/${address}/trades${minUsd ? `?trade_volume_in_usd_greater_than=${minUsd}` : ''}`);
    return (body?.data || []).map((x) => {
      const a = x.attributes;
      return { t: Math.floor(Date.parse(a.block_timestamp) / 1000), tx: a.tx_hash, wallet: a.tx_from_address, kind: a.kind, usd: Number(a.volume_in_usd || 0), anomalous: !!a.is_anomalous };
    });
  }

  /** Trending Solana pools over `duration` (5m, 1h, 6h, 24h). */
  async function trendingPools({ page = 1, duration = '1h' } = {}) {
    const body = await get(`/networks/solana/trending_pools?page=${page}&duration=${duration}`);
    return (body?.data || []).map(poolOf);
  }

  return Object.assign(api, { get, tokenInfo, tokenPools, pool, hourCandles, trades, trendingPools, calls, plan: cfg.plan });
}
