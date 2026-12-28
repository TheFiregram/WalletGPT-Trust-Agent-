# Devpost submission draft

Title: WalletGPT Trust Agent

Tagline: Check before you trust. Solana trust agents other agents can call.

## What it does
Paste a Solana wallet or token. Scout classifies the address on public Solana
RPC: wallets get exact SOL balance with raw lamports, token holdings with
priced coverage, top holdings and recent activity; tokens get supply, decimals
and DexScreener market evidence. Risk checks mint and freeze authority from
chain, cross-checked against RugCheck holder concentration and LP, plus wallet
dormancy and concentration. Verdict returns CLEANER, MIXED, RISKY or UNKNOWN
for tokens and ACTIVE, DORMANT, EMPTY, FOOTPRINT or INCOMPLETE for wallets.
INCOMPLETE means public RPC blocked the token holdings read, so holdings
stay unknown instead of a fake zero or a confident EMPTY, with evidence
lines, source conflicts and unknowns. Never one fake safe score.

## How it fits the open agentic web
Public agent-manifest.json and resolved network JSON describe the agent graph.
A browser runtime validates and runs it with no server and no LLM key.
Peer agent sites can discover the network and call the read-only check_address
action through the bridge. Optional BYOK panel, key stays in visitor browser.

## Built with
HTML, CSS, JavaScript modules, public Solana RPC with fallback endpoints, DexScreener and RugCheck public APIs. 71 node tests, no dependencies.
Static hosting, zero cost.

## Challenges
Sources disagree. Liquidity and holder data differ by provider, so the
verdict shows conflicts instead of hiding them behind a score.

## Links to fill
Live site: https://cdn.statically.io/gh/TheFiregram/WalletGPT-Trust-Agent-/a56bf7f218cd9d1f6d1461961a529d53651b4463/index.html
GitHub repo: https://github.com/TheFiregram/WalletGPT-Trust-Agent-
YouTube video under 2 minutes, own voice:
