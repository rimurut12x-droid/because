# Submission draft: Long Tail, AI Agents with CoinGecko Data

Listing: https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data
Deadline: 2026-12-15 23:59:59 UTC. Winners announced 2026-12-22.

## Public GitHub repository
https://github.com/rimurut12x-droid/because

## Demo video (up to 3 minutes)
https://youtu.be/86G_i7yXUBM

## Project name and one-line pitch
Because: an agent that watches Solana tokens on CoinGecko, works out why one moved, and writes a short note in which every number links to the API call it came from, plus what it checked and ruled out. It runs on its own, verifies its own notes before posting them, and is also an MCP server.

## What role does CoinGecko API play in your project?
CoinGecko onchain data is everything the agent knows. `trending_pools` (1 h and 6 h) is what the watcher scans for sharp movers. For each token, `tokens/{mint}/info` gives holders, the developer wallet, launchpad graduation and authorities; `tokens/{mint}/pools` gives the main pool, its liquidity and age, and any new pools around the move; `pools/{pool}/ohlcv/hour` finds the move, its volume and the volume burst, and the SOL/USDC pool's candles test whether it was just the market; `pools/{pool}/trades?trade_volume_in_usd_greater_than=` shows who traded during the move (buy and sell totals, the top wallet, the developer wallet). The agent adapts its calls: it raises the trade-size floor and asks again until the trade list reaches back to the start of the move. Every fact in a note carries a receipt with the exact CoinGecko call and the time it was fetched, and a grounding check fails any note that contains a number without one. CoinGecko is attributed in the UI, in posted notes and in every receipt.

## How does your project use Solana?
Because reads Solana mainnet directly for two things. `getAccountInfo` (jsonParsed) on the token's mint: is the mint authority still set (can more be printed) and the freeze authority, read from the chain rather than from a third party. And when one wallet did a large share of the buying or selling, `getSignaturesForAddress` and `getTransaction` on that wallet: how long it has been on Solana, or whether it is a bot or router with 1,000+ recent transactions. These facts go into the note with their own receipts. Read-only: nothing is signed.

## Team members' X handles
@0xmaxzz

## Any feedback on building with CoinGecko API? (optional)
`trade_volume_in_usd_greater_than` on the pool trades endpoint is what makes "who moved it" answerable: with it the newest 300 trades can reach back hours instead of minutes. Token info with launchpad details, the developer address and holder distribution in one call is excellent for agents. Two requests: a `before_timestamp` on pool trades (like OHLCV has), so an agent can read the trades of a specific past window directly, and pool reserve history, so "liquidity was pulled" can be tested the same way.

## Live app link
<repo link; run locally with `npm start`. The agent is the product: `npm run watch` or `npm run mcp`>
