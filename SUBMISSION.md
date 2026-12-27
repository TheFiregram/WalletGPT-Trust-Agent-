# Devpost submission draft

Title: WalletGPT Trust Agent

Tagline: Check before you trust. Solana trust agents other agents can call.

## What it does
Paste a Solana wallet or token. Scout pulls market evidence from DexScreener,
Risk checks mint and freeze authority, holder concentration and LP from RugCheck,
Verdict returns CLEANER, MIXED, RISKY or UNKNOWN with evidence lines,
source conflicts and unknowns. Never one fake safe score.

## How it fits the open agentic web
Public agent-manifest.json and resolved network JSON describe the agent graph.
A browser runtime validates and runs it with no server and no LLM key.
Peer agent sites can discover the network and call the read-only check_address
action through the bridge. Optional BYOK panel, key stays in visitor browser.

## Built with
HTML, CSS, JavaScript modules, DexScreener and RugCheck public APIs.
Static hosting, zero cost.

## Challenges
Sources disagree. Liquidity and holder data differ by provider, so the
verdict shows conflicts instead of hiding them behind a score.

## Links to fill
Live site:
GitHub repo:
YouTube video under 2 minutes, own voice:
