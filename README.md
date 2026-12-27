# WalletGPT Trust Agent

Open Agentic Web Challenge entry. Check before you trust.

Paste a Solana wallet or token. Three agents run in your browser:
Scout gathers market evidence, Risk checks authorities and concentration,
Verdict explains with evidence lines and source conflicts.
Never one fake safe score. Missing data stays unknown.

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
2. `scout` DexScreener public API: price, market cap, liquidity, volume, txns, pair age.
3. `risk` RugCheck public API: mint and freeze authority, top 10 holders, LP locked, risk flags, creator.
4. `verdict` CLEANER, MIXED, RISKY or UNKNOWN, with evidence for, flags against, conflicts, unknowns.

Other agent sites discover this network through `agent-manifest.json`,
load `walletgpt_trust.network.json`, and call the read-only
`check_address` action through the bridge. Peer policy is closed:
only public DexScreener and RugCheck read APIs are contacted, from the visitor browser.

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

Any static host: GitHub Pages, Vercel, Netlify, Cloudflare Pages.
Publish this folder as-is. Confirm manifest and network return
`Access-Control-Allow-Origin: *` so peer browsers can fetch them.
GitHub Pages serves CORS `*` by default. `_headers` covers Netlify and Cloudflare.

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
on static hosting, stated in `agent-mcp.json`. Wallet addresses return UNKNOWN
with market evidence absent, token checks are the strong path.

## Submission checklist

- [ ] Create public GitHub repo `walletgpt-trust-agent`, push this folder
- [ ] Deploy static site, verify manifest CORS from another origin
- [ ] Register on Devpost, draft submission from `SUBMISSION.md`
- [ ] Screenshots of home and a completed check
- [ ] Under 2 minute YouTube video, own voice, browser footage, no AI narration
- [ ] Submit by 8 Jan 2027, deadline 11 Jan 2027 16:00 UTC, 17:00 WAT

Not financial advice. Evidence only.
