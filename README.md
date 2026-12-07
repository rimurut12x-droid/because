# Because

**Why did that Solana token move? Because…, with receipts.**

Because is an agent that watches Solana tokens on CoinGecko, works out why one moved, and
writes a short note in which **every number links to the API call it came from**. It also
says what it checked and ruled out, so a reader can see how it got there.

It runs by itself. Every 15 minutes it reads CoinGecko's trending Solana pools, picks the
tokens that moved sharply, investigates each one, verifies its own note, and posts the notes
that pass to Discord, Slack, Telegram or any webhook. You can also paste a token and ask, or
call it from Claude, Cursor or any MCP client.

**Demo video:** https://youtu.be/86G_i7yXUBM

![A note](docs/screenshot-note.png)

Built for **Long Tail: a CoinGecko API hackathon on Solana**, AI Agents track. Everything here
was built from 6 Dec 2026. It is read-only: it never signs, trades or holds funds.

## What it found on its first run

The watcher's first scan (6 Dec 2026, 14:13 to 14:18 UTC, CoinGecko public API, no key) found
9 sharp movers in 40 trending Solana pools and wrote 5 notes on its own, in
[docs/sample-notes/](docs/sample-notes/):

| Token | Move | Likely causes | Ruled out |
|---|---|---|---|
| $Blip | +330% in 2 hours | graduated from its launchpad at 12:26 UTC, new token, 13 new pools, many small trades, thin pool | market, one wallet, developer, one-sided flow |
| $pls | +139% in 1 hour | new token (9 hours), volume 3.4x usual, thin pool ($47k through $11k) | market, graduation, one wallet, developer, flow |
| $Pinu | -65% in 2 hours | new token (7 hours), thin pool | market, one wallet (6% max), developer, flow, volume burst |
| $P=NIS | -39% in 1 hour | thin pool | market, launch, graduation, one wallet, developer, flow, volume burst |
| $MEMESTONK | +44% in 3 hours | new token, thin pool | market, one wallet, developer, flow, volume burst |

- **The market explained none of them**: SOL moved between -0.8% and +1.7% over the same hours.
- **No single wallet drove any of them**: in four, the biggest wallet did at most 12% of the
  large buying or selling; in $Blip one wallet did 25%, but large trades were too small a part
  of the volume to matter. No developer wallet made a large trade.
- **All 5 traded more during the move than their main pool holds**, and 4 of 5 were less than
  a day old. On this day the "why" was mostly *thin and new*, not a whale.
- In all 5 the agent had to **raise its trade-size floor** before the trade list reached the
  start of the move. Every note passed the grounding check: 13 sourced numbers each, 65 in all.

![Receipts](docs/screenshot-receipts.png)

![The agent at work](docs/screenshot-agent.png)

## What the agent does

For one token (`src/agent.mjs`), in order, deciding as it goes:

1. **Who is it?** CoinGecko token info: holders, developer wallet, launchpad, authorities.
2. **Where does it trade?** Its pools; the deepest one is the main pool.
3. **What moved, and when?** Hourly candles for the main pool. The move is the 1 to 4 hour
   stretch with the biggest change (in the last 24 hours, or in the hours that triggered the
   watcher). If nothing moved more than 8%, it says so and stops.
4. **Was it the market?** SOL's hourly candles over the same hours.
5. **Who traded?** Large trades in the pool. CoinGecko returns the newest 300 trades above a
   size floor, so the agent picks a floor from the volume, checks whether the list reaches
   back to the start of the move, and **raises the floor and asks again** until it does.
6. **Solana.** The mint account (can more tokens be printed?). When one wallet did a large
   share of the buying or selling, it looks that wallet up: how long it has been on Solana.
7. **Test every explanation.** Each one comes back *supported*, *ruled out* or *could not
   test*, with the facts behind it:

   | Explanation | Supported when |
   |---|---|
   | The whole market moved | SOL moved the same way, at least 40% as much |
   | A new token finding its price | its main pool was under 24 hours old at the start |
   | Graduated from its launchpad | graduation happened from 2 hours before to the end of the move |
   | New pools opened | a new pool for the token opened in that time |
   | One wallet drove it | one wallet did 25%+ of the large buying (or selling) |
   | The developer wallet sold | the wallet CoinGecko lists as the developer sold during the move |
   | Buyers (or sellers) outspent the other side | large trades were 25%+ one-sided, with the move |
   | A burst of volume | hourly volume 3x+ the median hour of the day before |
   | A thin pool | more traded during the move than the pool holds |
   | Many small trades | large trades were under 25% of the volume |

8. **Write, then verify.** The note is built from facts; each number is printed next to its
   citation, like `+1247% [3]`. Then `verify()` (`src/ledger.mjs`) takes every sentence, removes
   the values it cites and the citation marks, and **fails the note if any digit is left**: a
   number with no source. Only notes that pass are posted. The UI shows the check, the
   receipts table, and every step the agent took.

## Three ways to use it

- **The web app** (`npm start`): the watcher's feed, the agent's live log, and a box to ask
  about any token. Hover a citation to see its source; click it to jump to the receipt.
- **The watcher alone** (`npm run watch`): headless, posts to your webhooks.
- **An MCP server** (`npm run mcp`): tools `find_movers`, `explain_move` and `recent_notes`
  for Claude, Cursor or any MCP client. Answers carry their sources.

  ```bash
  claude mcp add because -- node /path/to/because/scripts/mcp.mjs
  ```

## How CoinGecko API is used

| Endpoint | Used for |
|---|---|
| `GET /onchain/networks/solana/trending_pools?duration=1h` and `6h` | What the watcher scans for movers. |
| `GET /onchain/networks/solana/tokens/{mint}/info` | Holders and top-10 share, developer wallet, launchpad graduation, authorities. |
| `GET /onchain/networks/solana/tokens/{mint}/pools` | The main pool, its liquidity and age; new pools around the move. |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour` | Finding the move, its volume, the volume burst, what happened after. Also SOL/USDC for the market. |
| `GET /onchain/networks/solana/pools/{pool}/trades?trade_volume_in_usd_greater_than=` | Who traded during the move: buy and sell totals, the top wallet, the developer wallet. |

Set `CG_API_KEY` with `CG_PLAN=pro` (the hackathon Analyst key) or `CG_PLAN=demo`. Without a
key Because uses CoinGecko's public onchain API (GeckoTerminal), which has the same data at a
lower rate limit; everything in this README was produced that way. Trades CoinGecko flags as
anomalous are left out. CoinGecko is attributed next to the data in the UI, in posted notes
and in every receipt.

## How Solana is used

- `getAccountInfo` (jsonParsed) on the mint: mint and freeze authority, read from Solana itself
  rather than from a third party. It goes in the note's context line.
- `getSignaturesForAddress` (and `getTransaction` for the first one) on a standout wallet: how
  long it has been on Solana, or whether it is a bot or router with 1,000+ recent transactions.

## Run it

Requirements: Node 20 or newer. No dependencies.

```bash
git clone https://github.com/rimurut12x-droid/because
cd because
cp .env.example .env   # optional: CoinGecko key, RPC URL, webhooks
npm start              # http://localhost:8792, watcher on
```

Before its own watcher has written anything, the app shows the sample notes in
`docs/sample-notes/` from a real run.

```bash
npm test                          # engine and grounding-check tests
npm run explain -- <mint>         # one investigation in the terminal, with receipts
npm run watch -- --once           # one scan, then exit
npm run mcp                       # MCP server on stdio
```

## Limits, stated plainly

- These are the explanations the agent can **test with data**. News, tweets and listings
  announced off-chain are not among them; when nothing it can test holds up, the note says
  "No clear cause" instead of guessing.
- Supported means the data fits, not proof. A wallet buying a lot during a rise is consistent
  with it driving the rise; it could also be following it.
- Hourly candles: a move inside a single hour is measured to the hour.
- The trade list is the newest 300 above a size floor in the last 24 hours. When it still does
  not reach the start of the move, the one-wallet test is marked *could not test*.
- "Developer" is the wallet CoinGecko lists as the developer.

## Files

```
server.mjs          web app + the watcher
src/agent.mjs       one investigation, end to end, with its step log
src/move.mjs        find the move, measure the trades, test explanations, write the note (pure, tested)
src/ledger.mjs      facts with receipts, formatting, and the grounding check (pure, tested)
src/watch.mjs       the watcher loop
src/notify.mjs      Discord, Slack, Telegram, webhook
src/coingecko.mjs   CoinGecko onchain client (pro, demo or public); every call leaves a receipt
src/solana.mjs      mint account and wallet history
scripts/            explain CLI, headless watcher, MCP server
docs/               sample notes, screenshots, submission draft
```

## License

MIT. Data provided by [CoinGecko](https://www.coingecko.com?utm_source=because&utm_medium=referral).
