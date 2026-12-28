# WalletGPT Trust Agent

Open Agentic Web Challenge entry. Check before you trust.

Paste a Solana wallet or token. Three agents run in your browser:
Scout classifies the address on chain. Wallets get exact SOL balance
(integer lamport math, raw lamports shown), token holdings with priced
coverage, top holdings and recent activity. Tokens get supply, decimals
and market evidence. Risk checks authorities, concentration and footprint.
Verdict explains with evidence lines and source conflicts.
Never one fake safe score. Missing data stays unknown, never zero. Keyless public RPC currently
blocks token-account reads, so wallet verdicts read INCOMPLETE with
balance and activity shown, instead of a fake EMPTY or ACTIVE.

Zero cost: static hosting, public keyless APIs, no server, no LLM key required.
No private WalletGPT code or keys. New build for this challenge.

## Architecture

```
index.html          interface, paste address, example chips, optional BYOK panel
styles.css          black, one cyan accent #00DFF7, mono labels
site.js             UI wiring, renders evidence cards
site-actions.js     read-only check_address action for peer agents
runtime/runtime.js  browser runtime: validate network, run front to scout to risk to verdict
agent-manifest.json public manifest: network, front agent, peer policy, actions
walletgpt_trust.network.json  resolved Neuro SAN style network definition, data only
walletgpt_trust.hocon         same definition, JSON is valid HOCON serialization
.well-known/agent-manifest.json  discovery copy
bridge/action-bridge.html     peer site bridge, postMessage check_address
agent-mcp.json      MCP facade status, static bundle so unavailable, stated honestly
_headers            CORS for manifest and network on static hosts that support it
tests/              node tests, no dependencies
```

Agents:

1. `trust_front` front agent, extracts address, delegates.
2. `scout` public Solana RPC (keyless, fallback endpoints): kind, balance, holdings, activity. DexScreener: price, market cap, liquidity, volume, txns, pair age, holding prices.
3. `risk` mint and freeze authority from chain, cross-checked with RugCheck: top 10 holders, LP locked, risk flags, creator. Wallets: executable, dormancy, failed share, concentration gated on pricing coverage.
4. `verdict` tokens CLEANER, MIXED, RISKY or UNKNOWN. Wallets ACTIVE, DORMANT, EMPTY, FOOTPRINT or INCOMPLETE when public RPC blocks the holdings read. Evidence for, flags against, conflicts, unknowns.

Other agent sites discover this network through `agent-manifest.json`,
load `walletgpt_trust.network.json`, and call the read-only
`check_address` action through the bridge. Peer policy is closed:
only public Solana RPC, DexScreener and RugCheck read APIs are contacted, from the visitor browser.

Optional BYOK: visitor may save a key in their own browser for narration.
Evidence agents are deterministic and work with no key, so the host pays nothing.

## Run locally

```bash
python3 -m http.server 8083
# open http://127.0.0.1:8083/
node tests/test_runtime.mjs
curl http://127.0.0.1:8083/agent-manifest.json
curl http://127.0.0.1:8083/walletgpt_trust.network.json
```

Deep link: `/?address=<solana-address>` runs a check on load.

## Deploy free

Live now, zero cost, no account: https://cdn.statically.io/gh/TheFiregram/WalletGPT-Trust-Agent-/a56bf7f218cd9d1f6d1461961a529d53651b4463/index.html
Served from this public repo by the Statically CDN, no interstitial.
Manifest returns `Access-Control-Allow-Origin: *`, verified live 28 Dec 2026.
GitHack also mirrors the repo but shows a confirmation page to first-time
visitors, so it is only a fallback.
Preferred final home is GitHub Pages: repo Settings, Pages, deploy from
branch `main`, root. That gives thefiregram.github.io/WalletGPT-Trust-Agent-/
with the same files. `_headers` covers Netlify and Cloudflare if moved.

## Spec conformance

Built against MVP Profile 0.3, 18 Nov 2026,
https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md

- Portable network: resolved data-only JSON preserving Neuro SAN model,
  metadata, front agent in manifest, unique agent names, function descriptions,
  instructions, tool references, JSON Schema invocation parameters.
- Browser execution: `runtime/runtime.js` validates before running,
  rejects duplicate or missing agent references, bounded steps, timeouts on API calls.
- Web publication: manifest plus `.well-known` copy, peer policy, linking export.
- Trust boundary: read-only action, no credentials leave the browser,
  private context deny by default, fail closed with conflicts shown.
- Interface: human UI plus agent-callable action and bridge.
- Optional LLM config: BYOK panel, no key required.

Honest limits: this runtime is a small purpose-built implementation of the
observable profile, not the reference nsDeploy runtime. No public MCP facade
on static hosting, stated in `agent-mcp.json`. Wallet identity and reputation
stay unknown: the wallet verdict is footprint only. Holdings pricing covers
up to 120 mints per check, the rest are labelled unpriced, not zero.

## Submission checklist

- [x] Create public GitHub repo, push this folder: https://github.com/TheFiregram/WalletGPT-Trust-Agent-
- [x] Deploy static site free, verify manifest CORS from another origin (Statically live, Pages one click pending)
- [ ] Register on Devpost, draft submission from `SUBMISSION.md`
- [ ] Screenshots of home and a completed check
- [ ] Under 2 minute YouTube video, own voice, browser footage, no AI narration
- [ ] Submit by 8 Jan 2027, deadline 11 Jan 2027 16:00 UTC, 17:00 WAT

Not financial advice. Evidence only.
