// WalletGPT Trust Agent runtime. Browser execution, no server, no key required.
// Validates the published network, runs front -> scout -> risk -> verdict.
// Evidence is deterministic from public keyless sources: Solana RPC,
// DexScreener, RugCheck. Optional BYOK only narrates, never invents numbers.

// Tested 28 Dec 2026 with a browser Origin: these answer basic reads
// keyless. getTokenAccountsByOwner is blocked keyless from a browser on
// every public endpoint tested, so on static hosting holdings degrade to
// INCOMPLETE, never zero. On a host with the same-origin /api/rpc proxy
// (api/rpc.js, Vercel), rpcCall tries the proxy first: server-side, the
// same keyless endpoints answer token account reads.
export const RPC_PROXY_PATH = '/api/rpc';
export const RPC_ENDPOINTS = [
  'https://solana-rpc.publicnode.com',
  'https://public-solana-mainnet.rpcnode.dev',
  'https://api.mainnet-beta.solana.com'
];
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const SYSTEM_PROGRAM = '11111111111111111111111111111111';
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

// --- address validation: full base58 decode, exactly 32 bytes ---
export function decodeBase58(str) {
  if (typeof str !== 'string' || !str.length) return null;
  let n = 0n;
  for (const ch of str) {
    const i = B58.indexOf(ch);
    if (i < 0) return null;
    n = n * 58n + BigInt(i);
  }
  let leading = 0;
  while (leading < str.length && str[leading] === '1') leading++;
  const bytes = [];
  while (n > 0n) { bytes.unshift(Number(n & 255n)); n >>= 8n; }
  return new Uint8Array([...Array(leading).fill(0), ...bytes]);
}
export function isValidSolanaAddress(str) {
  if (typeof str !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(str)) return false;
  const d = decodeBase58(str);
  return !!d && d.length === 32;
}
export function extractAddress(request) {
  const text = String(request || '').trim();
  if (!text) throw new Error('Paste a Solana wallet or token address.');
  const tokens = text.split(/\s+/).map(t => t.replace(/^[<("']+|[>)"',.;]+$/g, ''));
  for (const t of tokens) if (isValidSolanaAddress(t)) return t;
  const candidate = tokens.find(t => /^[1-9A-HJ-NP-Za-km-z]{20,}$/.test(t));
  if (candidate) throw new Error('That is not a valid Solana address. Check the full address and try again.');
  throw new Error('Paste a Solana wallet or token address.');
}

// --- exact numeric formatting, integer math only, no float scaling ---
const group = s => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
export function formatRawAmount(rawAmount, decimals) {
  const raw = BigInt(rawAmount);
  const neg = raw < 0n;
  let digits = (neg ? -raw : raw).toString();
  if (!decimals) return (neg ? '-' : '') + group(digits);
  digits = digits.padStart(decimals + 1, '0');
  const whole = digits.slice(0, -decimals);
  const frac = digits.slice(-decimals).replace(/0+$/, '');
  return (neg ? '-' : '') + group(whole) + (frac ? '.' + frac : '');
}
export const lamportsToSol = lamports => formatRawAmount(lamports, 9);
// Missing, blank or non-numeric money is unknown, never $0. A reported
// numeric zero stays $0, callers pass null when a source did not report.
export function usdValue(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}
const positiveUsd = v => { const n = usdValue(v); return n != null && n > 0 ? n : null; };
export const fmtUsd = n => { const v = usdValue(n); return v == null ? 'unknown'
  : '$' + v.toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) < 1 ? 6 : 2 }); };
const fmt$ = fmtUsd;
export function kindLabel(kind) {
  return { wallet: 'wallet', empty: 'empty account', token: 'token',
    'token-account': 'token account', program: 'program', account: 'account',
    unknown: 'unknown' }[kind] || kind || 'unknown';
}
// Unavailable-data problems belong in conflicts/unknowns once, not again
// as risk flags. Topic match catches reworded duplicates of one problem.
const UNAVAILABLE_TOPICS = [
  ['holdings', /holding/i], ['liquidity', /liquidity/i],
  ['rugcheck', /rugcheck/i], ['pricing', /pricing|unpriced|no .*price/i],
  ['activity', /activity/i], ['market', /market|dexscreener/i],
  ['rpc', /solana rpc|rpc unavailable/i]
];
const unavailableTopic = text => {
  const t = String(text || '');
  if (!/unknown|unavailable|not reported|blocked|could not|unpriced|no .*price/i.test(t)) return null;
  const hit = UNAVAILABLE_TOPICS.find(([, re]) => re.test(t));
  return hit ? hit[0] : null;
};
export function dedupeConflicts(list) {
  const seen = new Set(), topics = new Set(), out = [];
  for (const item of dedupe(list)) {
    const topic = unavailableTopic(item);
    if (topic && topics.has(topic)) continue;
    if (topic) topics.add(topic);
    if (!seen.has(item)) { seen.add(item); out.push(item); }
  }
  return out;
}
export function dedupeAgainstConflicts(flags, conflicts) {
  const conflictSet = new Set(conflicts || []);
  const topics = new Set((conflicts || []).map(unavailableTopic).filter(Boolean));
  return dedupe(flags).filter(f => !conflictSet.has(f) &&
    !(unavailableTopic(f) && topics.has(unavailableTopic(f))));
}
export const short = a => {
  if (!a || typeof a !== 'string') return a;
  if (!/^[1-9A-HJ-NP-Za-km-z]+$/.test(a)) return a;
  return a.length > 12 ? a.slice(0, 4) + '...' + a.slice(-4) : a;
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = ms => {
  const d = new Date(ms);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear() + ', ' + hh + ':' + mm + ' UTC';
};
export function compactAmount(rawAmount, decimals) {
  const full = formatRawAmount(rawAmount, decimals);
  const value = Number(BigInt(rawAmount)) / 10 ** decimals;
  if (!isFinite(value) || Math.abs(value) < 100000) return full;
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(value);
}
export const dedupe = list => [...new Set((list || []).filter(Boolean))];

// --- network validation ---
export function validateNetwork(net) {
  if (!net || !Array.isArray(net.tools)) throw new Error('network.tools missing');
  const names = new Set();
  for (const t of net.tools) {
    if (!t.name) throw new Error('agent without name');
    if (names.has(t.name)) throw new Error('duplicate agent ' + t.name);
    names.add(t.name);
  }
  for (const t of net.tools) for (const ref of (t.tools || []))
    if (typeof ref === 'string' && !ref.startsWith('http') && !names.has(ref))
      throw new Error('missing agent reference ' + ref);
  return { ok: true, agents: [...names] };
}

// --- keyless public data access, injectable for tests ---
async function fetchJSON(url, opts = {}, init = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const c = new AbortController();
  const id = setTimeout(() => c.abort(), opts.timeoutMs || 8000);
  try {
    const r = await fetchImpl(url, { ...init, signal: c.signal, headers: { accept: 'application/json', ...(init.headers || {}) } });
    if (!r.ok) throw new Error(new URL(url).host + ' HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(id); }
}
// Proxy availability is probed once per session: a 404 or 405 means a
// static host with no /api/rpc, so later calls go straight to public RPC
// and holdings keep the honest INCOMPLETE label there.
const proxySession = { available: null };
export function resetProxySession() { proxySession.available = null; }
// Direct hosts that 403 a method (token account reads on static hosting)
// are not retried for that method again this session. That wasted wait
// was most of a 14.5s wallet run. Proxy path is unchanged.
const rpcSession = { blocked: new Set() };
export function resetRpcSession() { rpcSession.blocked.clear(); resetProxySession(); }

function proxyUrlFor(opts) {
  if (opts.useProxy === false) return null;
  if (opts.rpcProxyUrl) return opts.rpcProxyUrl;
  // Default only in a real browser page. Node tests and peer runtimes opt
  // in explicitly with rpcProxyUrl, so nothing changes for them.
  if (typeof window !== 'undefined' && window.location &&
      /^https?:$/.test(window.location.protocol))
    return new URL(RPC_PROXY_PATH, window.location.origin).href;
  return null;
}

async function postRpc(url, method, params, opts) {
  const fetchImpl = opts.fetchImpl || fetch;
  const c = new AbortController();
  const id = setTimeout(() => c.abort(), opts.timeoutMs || 10000);
  try {
    const r = await fetchImpl(url, {
      method: 'POST',
      signal: c.signal,
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
    });
    let d = null;
    try { d = await r.json(); } catch (e) { /* non-JSON error page */ }
    const host = (r.headers && typeof r.headers.get === 'function' &&
      r.headers.get('x-rpc-host')) ||
      (() => { try { return new URL(url).host; } catch (e) { return 'proxy'; } })();
    return { status: r.status, ok: r.ok, data: d, host };
  } finally { clearTimeout(id); }
}

export async function rpcCall(method, params, opts = {}) {
  const errors = [];
  const state = opts.proxyState || proxySession;
  const proxyUrl = proxyUrlFor(opts);
  if (proxyUrl && state.available !== false) {
    try {
      const r = await postRpc(proxyUrl, method, params, opts);
      if (r.ok && r.data && !r.data.error) {
        state.available = true;
        return { result: r.data.result, host: r.host, via: 'proxy' };
      }
      // Static host (404/405) or broken proxy: stop probing this session
      // and fall back to direct public RPC below.
      state.available = false;
      errors.push('proxy HTTP ' + r.status);
    } catch (e) {
      state.available = false;
      errors.push('proxy ' + e.message);
    }
  }
  const endpoints = opts.rpcEndpoints || RPC_ENDPOINTS;
  const session = opts.rpcSession || rpcSession;
  if (!session.blocked) session.blocked = new Set();
  // Direct public RPC gets a shorter leash than the proxy: known 403s
  // answer fast, a hanging host should not eat the whole run.
  const directOpts = { ...opts,
    timeoutMs: opts.directTimeoutMs || Math.min(opts.timeoutMs || 4000, 4000) };
  for (const url of endpoints) {
    let host = url;
    try { host = new URL(url).host; } catch (e) { /* keep raw */ }
    const blockKey = method + '@' + host;
    if (session.blocked.has(blockKey)) { errors.push(host + ' skipped, earlier 403'); continue; }
    try {
      const r = await postRpc(url, method, params, directOpts);
      if (r.status === 403) session.blocked.add(blockKey);
      if (!r.ok) throw new Error(r.host + ' HTTP ' + r.status);
      if (!r.data) throw new Error(r.host + ' returned non-JSON');
      if (r.data.error)
        throw new Error(r.host + ' RPC ' + (r.data.error.message || r.data.error.code));
      return { result: r.data.result, host: r.host, via: 'direct' };
    } catch (e) { errors.push(e.message); }
  }
  if (typeof console !== 'undefined') console.warn('RPC ' + method + ' failed:', errors.join('; '));
  throw new Error('Solana RPC unavailable');
}

// --- holdings: dedupe token accounts, aggregate per mint, exact amounts ---
export function summarizeHoldings(accounts) {
  const seen = new Set();
  const byMint = new Map();
  let total = 0;
  for (const a of accounts || []) {
    if (!a || seen.has(a.pubkey)) continue;
    seen.add(a.pubkey);
    total++;
    const raw = BigInt(a.amount || '0');
    if (raw === 0n) continue;
    const prev = byMint.get(a.mint);
    if (prev) prev.raw += raw;
    else byMint.set(a.mint, { mint: a.mint, raw, decimals: a.decimals ?? 0 });
  }
  const holdings = [...byMint.values()].map(h => ({
    mint: h.mint,
    amount_raw: h.raw.toString(),
    decimals: h.decimals,
    amount_ui: formatRawAmount(h.raw, h.decimals),
    amount_number: Number(h.raw) / 10 ** h.decimals,
    symbol: null, price_usd: null, value_usd: null
  }));
  return { token_accounts: total, nonzero_mints: holdings.length, holdings };
}

async function priceHoldings(holdings, opts) {
  // DexScreener takes 30 mints per call. Price up to 120, label the rest unknown.
  const mints = holdings.slice(0, 120).map(h => h.mint);
  if (!mints.length) return;
  const chunks = [];
  for (let i = 0; i < mints.length; i += 30) chunks.push(mints.slice(i, i + 30));
  const results = await Promise.allSettled(chunks.map(c =>
    fetchJSON('https://api.dexscreener.com/latest/dex/tokens/' + c.join(','), opts)));
  const pairs = results.flatMap(r => r.status === 'fulfilled' ? (r.value.pairs || []) : []);
  if (!pairs.length && results.every(r => r.status === 'rejected'))
    throw new Error('DexScreener pricing failed on every chunk');
  const best = new Map();
  for (const p of pairs) {
    if (p.chainId !== 'solana' || !p.baseToken?.address) continue;
    const prev = best.get(p.baseToken.address);
    if (!prev || (p.liquidity?.usd || 0) > (prev.liquidity?.usd || 0)) best.set(p.baseToken.address, p);
  }
  for (const h of holdings) {
    const p = best.get(h.mint);
    if (p && positiveUsd(p.priceUsd) != null) {
      h.symbol = p.baseToken.symbol || null;
      h.price_usd = positiveUsd(p.priceUsd);
      h.value_usd = h.amount_number * h.price_usd;
    }
  }
  holdings.sort((a, b) => (b.value_usd ?? -1) - (a.value_usd ?? -1));
}

function classify(account) {
  if (!account) return 'empty';
  const parsed = account.data?.parsed;
  if (parsed?.type === 'mint') return 'token';
  if (parsed?.type === 'account') return 'token-account';
  if (account.executable) return 'program';
  if (account.owner === SYSTEM_PROGRAM) return 'wallet';
  return 'account';
}

export async function scout(address, opts = {}) {
  const ev = [], conflicts = [];
  let dex = null;
  const chain = { kind: 'unknown', rpc_host: null, slot: null, lamports: null, sol: null,
    owner: null, executable: null, mint: null, holdings: null, activity: null };

  let account = null, rpcOk = false;
  try {
    const { result, host } = await rpcCall('getAccountInfo', [address, { encoding: 'jsonParsed' }], opts);
    rpcOk = true;
    chain.rpc_host = host;
    chain.slot = result?.context?.slot ?? null;
    account = result?.value ?? null;
    chain.kind = classify(account);
    chain.lamports = account ? String(account.lamports) : '0';
    chain.sol = lamportsToSol(chain.lamports);
    chain.owner = account?.owner ?? null;
    chain.executable = account?.executable ?? false;
    const info = account?.data?.parsed?.info;
    if (chain.kind === 'token' && info) {
      chain.mint = {
        supply_raw: String(info.supply),
        decimals: info.decimals,
        supply_ui: formatRawAmount(info.supply, info.decimals),
        mint_authority: info.mintAuthority ?? null,
        freeze_authority: info.freezeAuthority ?? null
      };
    }
    if (chain.kind === 'token-account' && info) {
      chain.token_account = { mint: info.mint, owner: info.owner,
        amount_ui: formatRawAmount(info.tokenAmount.amount, info.tokenAmount.decimals) };
    }
  } catch (e) { conflicts.push('Solana RPC unavailable. Balance and holdings unknown.'); }

  // Independent reads run in parallel: holdings, activity, market.
  // Token account programs stay sequential so a 403 host is skipped on
  // the second program instead of retried.
  const loadHoldings = async () => {
    const accounts = [];
    let programsOk = 0;
    for (const programId of [TOKEN_PROGRAM, TOKEN_2022_PROGRAM]) {
      try {
        const { result } = await rpcCall('getTokenAccountsByOwner',
          [address, { programId }, { encoding: 'jsonParsed' }], opts);
        programsOk++;
        for (const item of (result?.value || [])) {
          const info = item.account?.data?.parsed?.info;
          if (info) accounts.push({ pubkey: item.pubkey, mint: info.mint,
            amount: info.tokenAmount.amount, decimals: info.tokenAmount.decimals });
        }
      } catch (e) { /* plain conflict added once below */ }
    }
    chain.holdings_complete = programsOk === 2;
    if (!chain.holdings_complete)
      conflicts.push('Token holdings could not be loaded from public RPC. Holdings unknown, not zero.');
    const summary = summarizeHoldings(accounts);
    summary.complete = chain.holdings_complete;
    if (summary.holdings.length) {
      try { await priceHoldings(summary.holdings, opts); }
      catch (e) { conflicts.push('DexScreener pricing unavailable. Holding values unknown.'); }
    }
    const priced = summary.holdings.filter(h => h.value_usd != null);
    summary.priced_mints = priced.length;
    summary.known_value_usd = priced.length ? priced.reduce((sum, h) => sum + h.value_usd, 0) : null;
    summary.top = summary.holdings.slice(0, 5);
    delete summary.holdings;
    chain.holdings = summary;
  };
  const loadActivity = async () => {
    try {
      const { result } = await rpcCall('getSignaturesForAddress', [address, { limit: 20 }], opts);
      const sigs = result || [];
      chain.activity = {
        sample: sigs.length,
        failed: sigs.filter(x => x.err).length,
        latest_at: sigs[0]?.blockTime ? new Date(sigs[0].blockTime * 1000).toISOString() : null,
        oldest_sample_at: sigs.length && sigs[sigs.length - 1].blockTime
          ? new Date(sigs[sigs.length - 1].blockTime * 1000).toISOString() : null
      };
    } catch (e) { conflicts.push('Recent activity unavailable from public RPC.'); }
  };
  const loadDex = async () => {
    try {
      const d = await fetchJSON('https://api.dexscreener.com/latest/dex/tokens/' + address, opts);
      const pairs = (d.pairs || []).filter(x => x.chainId === 'solana')
        .sort((a, b) => (positiveUsd(b.liquidity?.usd) || 0) - (positiveUsd(a.liquidity?.usd) || 0));
      const raw = pairs[0] || null;
      if (raw) {
        // Normalize once: not reported stays null in evidence, flags and
        // JSON alike, so unknown liquidity can never render as $0.
        dex = { ...raw,
          priceUsd: positiveUsd(raw.priceUsd),
          marketCap: positiveUsd(raw.marketCap) ?? positiveUsd(raw.fdv),
          fdv: positiveUsd(raw.fdv),
          liquidity: { ...(raw.liquidity || {}), usd: positiveUsd(raw.liquidity?.usd) },
          volume: { ...(raw.volume || {}), h24: usdValue(raw.volume?.h24) } };
        ev.push(['token', dex.baseToken.symbol + ' / ' + dex.baseToken.name, 'DexScreener']);
        ev.push(['price', fmt$(dex.priceUsd), 'DexScreener']);
        ev.push(['market cap', fmt$(dex.marketCap), 'DexScreener']);
        ev.push(['liquidity', fmt$(dex.liquidity.usd), 'DexScreener']);
        ev.push(['volume 24h', fmt$(dex.volume.h24), 'DexScreener']);
        const buys = usdValue(dex.txns?.h24?.buys), sells = usdValue(dex.txns?.h24?.sells);
        ev.push(['txns 24h', buys == null || sells == null ? 'unknown' : String(buys + sells), 'DexScreener']);
        if (dex.pairCreatedAt) ev.push(['pair age', Math.max(0, Math.round((Date.now() - dex.pairCreatedAt) / 864e5)) + 'd', 'DexScreener']);
        if (dex.liquidity.usd == null)
          conflicts.push('Liquidity not reported by DexScreener. Liquidity unknown, not zero.');
        if (pairs.length > 1) conflicts.push(pairs.length + ' Solana pools found, showing deepest liquidity pool only.');
      } else if (chain.kind === 'token') {
        ev.push(['market', 'no Solana pool found on DexScreener', 'DexScreener']);
      }
    } catch (e) { conflicts.push('DexScreener unavailable. Market data unknown.'); }
  };
  const jobs = [];
  if (rpcOk && ['wallet', 'empty', 'account'].includes(chain.kind)) jobs.push(loadHoldings());
  if (rpcOk && chain.kind !== 'token') jobs.push(loadActivity());
  if (chain.kind === 'token' || chain.kind === 'unknown') jobs.push(loadDex());
  await Promise.all(jobs);

  // chain evidence rows, kind first and always with a value
  ev.unshift(['kind', kindLabel(chain.kind), rpcOk ? 'Solana RPC' : 'unknown']);
  if (rpcOk) {
    if (chain.kind === 'token' && chain.mint) {
      ev.push(['supply', compactAmount(chain.mint.supply_raw, chain.mint.decimals), 'Solana RPC']);
      ev.push(['decimals', String(chain.mint.decimals), 'Solana RPC']);
    } else {
      ev.push(['SOL balance', chain.sol + ' SOL', 'Solana RPC']);
      ev.push(['balance raw', group(chain.lamports) + ' lamports', 'Solana RPC']);
    }
    if (chain.holdings) {
      const h = chain.holdings;
      if (!h.complete && h.token_accounts === 0) {
        ev.push(['token holdings', 'unknown, public RPC blocked this read', 'Solana RPC']);
      } else {
        ev.push(['token accounts', (h.complete ? '' : 'partial, ') + h.token_accounts + ' total, ' + h.nonzero_mints + ' nonzero mints', 'Solana RPC']);
        ev.push(['holdings value', h.known_value_usd == null
          ? 'unknown, 0 of ' + h.nonzero_mints + ' mints priced'
          : 'approx ' + fmt$(h.known_value_usd) + ', ' + h.priced_mints + ' of ' + h.nonzero_mints + ' mints priced', 'DexScreener']);
        for (const t of h.top) {
          ev.push(['holding ' + (t.symbol || short(t.mint)),
            t.amount_ui + (t.value_usd == null ? ' · price unknown' : ' · approx ' + fmt$(t.value_usd)),
            t.value_usd == null ? 'Solana RPC' : 'RPC + DexScreener']);
        }
      }
    }
    if (chain.activity) {
      const a = chain.activity;
      ev.push(['latest activity', a.latest_at ? fmtDate(Date.parse(a.latest_at)) : 'none found', 'Solana RPC']);
      if (a.sample) ev.push(['recent sample', a.sample + ' txns, ' + a.failed + ' failed', 'Solana RPC']);
    }
    if (chain.slot != null) ev.push(['slot', group(String(chain.slot)), 'Solana RPC']);
  }
  chain.kind_label = kindLabel(chain.kind);
  return { agent: 'scout', kind: chain.kind, kind_label: chain.kind_label,
    evidence: ev, conflicts: dedupeConflicts(conflicts), dex, chain };
}

export async function risk(address, scoutResult, opts = {}) {
  const ev = [], conflicts = [], flags = [];
  const s = scoutResult || {};
  const chain = s.chain || {};
  const kind = s.kind || chain.kind || 'unknown';
  const now = opts.now || Date.now();

  if (kind === 'token' || kind === 'unknown') {
    // chain truth first: authorities straight from the mint account
    if (chain.mint) {
      ev.push(['mint authority', chain.mint.mint_authority ? 'ACTIVE ' + short(chain.mint.mint_authority) : 'revoked / none', 'Solana RPC']);
      ev.push(['freeze authority', chain.mint.freeze_authority ? 'ACTIVE ' + short(chain.mint.freeze_authority) : 'revoked / none', 'Solana RPC']);
      if (chain.mint.mint_authority) flags.push('Mint authority still active');
      if (chain.mint.freeze_authority) flags.push('Freeze authority still active');
    }
    let rcMint = undefined, rcFreeze = undefined;
    const [rcRes, fullRes] = await Promise.allSettled([
      fetchJSON('https://api.rugcheck.xyz/v1/tokens/' + address + '/report/summary', opts),
      fetchJSON('https://api.rugcheck.xyz/v1/tokens/' + address + '/report', opts)]);
    try {
      if (rcRes.status === 'rejected') throw rcRes.reason;
      const rc = rcRes.value;
      if (rc) {
        if (rc.score != null) ev.push(['rugcheck score', String(rc.score) + ' (lower is cleaner, source-defined)', 'RugCheck']);
        for (const r of (rc.risks || [])) {
          flags.push(r.name + ': ' + (r.description || r.level || ''));
          ev.push(['risk flag', r.name + ' ' + (r.level || ''), 'RugCheck']);
        }
        if (rc.lpLockedPct != null) ev.push(['LP locked', Number(rc.lpLockedPct).toFixed(1) + '%', 'RugCheck']);
      }
    } catch (e) { conflicts.push('RugCheck unavailable. Holder and LP data unknown.'); }
    try {
      if (fullRes.status === 'rejected') throw fullRes.reason;
      const full = fullRes.value;
      const t = full?.token || {};
      rcMint = t.mintAuthority ?? null;
      rcFreeze = t.freezeAuthority ?? null;
      if (!chain.mint) {
        ev.push(['mint authority', rcMint ? 'ACTIVE ' + short(rcMint) : 'revoked / none', 'RugCheck']);
        ev.push(['freeze authority', rcFreeze ? 'ACTIVE ' + short(rcFreeze) : 'revoked / none', 'RugCheck']);
        if (rcMint) flags.push('Mint authority still active');
        if (rcFreeze) flags.push('Freeze authority still active');
      }
      const holders = full?.topHolders || [];
      if (holders.length) {
        const pcts = holders.slice(0, 10).map(h => usdValue(h.pct));
        if (pcts.every(x => x != null)) {
          const top10 = pcts.reduce((sum, x) => sum + x, 0);
          ev.push(['top 10 holders', top10.toFixed(1) + '%', 'RugCheck']);
          if (top10 > 40) flags.push('Top 10 holders hold ' + top10.toFixed(1) + '% of supply');
        } else ev.push(['top 10 holders', 'unknown', 'RugCheck']);
      }
      if (full?.creator) ev.push(['creator', short(full.creator), 'RugCheck']);
      const dexLiq = positiveUsd(s.dex?.liquidity?.usd);
      const rcLiq = positiveUsd(full?.totalMarketLiquidity);
      if (dexLiq != null && rcLiq != null) {
        const ratio = rcLiq / dexLiq;
        if (ratio > 3 || ratio < 0.33)
          conflicts.push('Liquidity differs by source: DexScreener ' + fmt$(dexLiq) + ' vs RugCheck ' + fmt$(rcLiq) + '.');
      }
    } catch (e) {
      if (!conflicts.some(c => c.startsWith('RugCheck')))
        conflicts.push('RugCheck unavailable. Holder and LP data unknown.');
    }
    if (chain.mint && rcMint !== undefined &&
        (chain.mint.mint_authority || null) !== (rcMint || null))
      conflicts.push('Mint authority differs: Solana RPC vs RugCheck. Chain value shown.');
    const liq = positiveUsd(s.dex?.liquidity?.usd);
    const mcap = positiveUsd(s.dex?.marketCap) ?? positiveUsd(s.dex?.fdv);
    if (s.dex && liq == null) {
      if (!(s.conflicts || []).some(c => /liquidity/i.test(c)))
        conflicts.push('Liquidity not reported by DexScreener. Liquidity unknown, not zero.');
    } else if (liq != null && mcap) {
      const sharePct = liq / mcap * 100;
      ev.push(['liquidity share', sharePct.toFixed(1) + '% of market cap', 'DexScreener']);
      // Only call it thin when exit depth is small in absolute terms too.
      // A major token with millions in liquidity is not thin at 3 percent.
      if (liq < 25000 && sharePct < 2)
        flags.push('Thin liquidity: ' + fmt$(liq) + ', ' + sharePct.toFixed(1) + '% of market cap. Exit impact high.');
    } else if (liq != null && liq < 5000) {
      flags.push('Thin liquidity: ' + fmt$(liq) + '. Exit impact high.');
    }
  } else {
    // wallet / program / account footprint risk, honest and narrow
    ev.push(['owner program', chain.owner ? short(chain.owner) : 'none', 'Solana RPC']);
    ev.push(['executable', chain.executable ? 'yes, this is a program' : 'no', 'Solana RPC']);
    if (chain.executable) flags.push('Executable program account, not a normal wallet');
    const lamports = BigInt(chain.lamports || '0');
    const h = chain.holdings;
    if (lamports < 1000000n && h && h.nonzero_mints > 0)
      flags.push('Under 0.001 SOL while holding tokens, may not cover fees');
    if (chain.holdings_complete === false) {
      if (!(s.conflicts || []).some(c => /holding/i.test(c)))
        conflicts.push('Token holdings could not be loaded from public RPC. Holdings unknown, not zero.');
    } else if (lamports === 0n && h && h.nonzero_mints === 0)
      flags.push('Empty account: no SOL, no token holdings found');
    const a = chain.activity;
    if (a) {
      if (!a.sample) flags.push('No transactions found for this address');
      else {
        const ageDays = a.latest_at ? Math.floor((now - Date.parse(a.latest_at)) / 864e5) : null;
        if (ageDays != null) ev.push(['last active', ageDays + 'd ago', 'Solana RPC']);
        if (ageDays != null && ageDays > 180) flags.push('Dormant: no activity in over 180 days');
        if (a.sample >= 5 && a.failed / a.sample >= 0.5)
          flags.push('Half or more of the latest ' + a.sample + ' txns failed');
      }
    }
    const coverage = h && h.nonzero_mints ? h.priced_mints / h.nonzero_mints : 0;
    if (h && coverage >= 0.5 && h.known_value_usd >= 100 && h.top?.[0]?.value_usd != null) {
      const share = h.top[0].value_usd / h.known_value_usd;
      ev.push(['top holding share', Math.round(share * 100) + '% of priced holdings', 'DexScreener']);
      if (share > 0.7) flags.push('One holding is over 70% of priced holdings value');
    }
    if (h && h.complete && h.nonzero_mints > h.priced_mints)
      conflicts.push((h.nonzero_mints - h.priced_mints) + ' holding mint(s) have no DexScreener price. Value unknown, not zero.');
  }
  const cleanConflicts = dedupeConflicts(conflicts);
  return { agent: 'risk', evidence: ev, conflicts: cleanConflicts,
    flags: dedupeAgainstConflicts(flags, [...(s.conflicts || []), ...cleanConflicts]) };
}

export function verdict(s, r, opts = {}) {
  const now = opts.now || Date.now();
  const kind = s.kind || s.chain?.kind || 'unknown';
  const conflicts = dedupeConflicts([...(s.conflicts || []), ...(r.conflicts || [])]);
  const against = dedupeAgainstConflicts(r.flags || [], conflicts);
  const unknowns = [];
  let label = 'UNKNOWN';
  let note = 'Evidence verdict, not a safe score. Check conflicts and unknowns before any decision.';
  if (kind === 'token') {
    if (s.dex && against.length === 0) label = 'CLEANER';
    else if (s.dex && against.length <= 2) label = 'MIXED';
    else if (against.length > 2) label = 'RISKY';
    else unknowns.push('Market depth unknown: no pool or source unavailable.');
  } else if (kind === 'wallet' || kind === 'empty' || kind === 'account') {
    const chain = s.chain || {};
    const a = chain.activity;
    const incomplete = chain.holdings_complete === false ||
      (chain.holdings && chain.holdings.complete === false);
    const empty = !incomplete && BigInt(chain.lamports || '0') === 0n &&
      chain.holdings && chain.holdings.nonzero_mints === 0;
    const ageDays = a?.latest_at ? Math.floor((now - Date.parse(a.latest_at)) / 864e5) : null;
    if (incomplete) label = 'INCOMPLETE';
    else if (empty && (!a || !a.sample)) label = 'EMPTY';
    else if (ageDays != null && ageDays > 180) label = 'DORMANT';
    else if (a && a.sample) label = 'ACTIVE';
    else if (chain.lamports != null) label = 'FOOTPRINT';
    note = incomplete
      ? 'Balance and activity shown. Token holdings unknown, public RPC blocked that read. Not empty, not active.'
      : 'Wallet footprint only. Identity and reputation stay unknown. Not a trust score.';
    unknowns.push('Who controls this wallet is unknown from chain data alone.');
    if (!incomplete && chain.holdings && chain.holdings.nonzero_mints > chain.holdings.priced_mints)
      unknowns.push('Unpriced holdings are excluded from the value total, not valued at zero.');
  } else if (kind === 'program') {
    label = 'PROGRAM';
    note = 'Executable program account. Audit status unknown here.';
    unknowns.push('Program code safety is not checked by this network.');
  } else if (kind === 'token-account') {
    label = 'TOKEN ACCOUNT';
    note = 'Single token account, not a wallet or mint. Check its mint and owner instead.';
  } else {
    unknowns.push('Address kind unknown: sources unavailable or unclassified.');
  }
  return { agent: 'verdict', kind, kind_label: kindLabel(kind), label, note,
    for: (s.evidence || []).filter(e =>
      ['liquidity', 'volume 24h', 'LP locked', 'SOL balance', 'holdings value', 'latest activity'].includes(e[0])),
    against, conflicts,
    unknowns: dedupeAgainstConflicts(unknowns, conflicts) };
}

export async function runTrustNetwork(request, onStep = () => {}, opts = {}) {
  const address = extractAddress(request);
  const started = Date.now();
  onStep('trust_front', 'Checking address...');
  onStep('scout', 'Reading chain, market and holdings...');
  const s = await scout(address, opts);
  onStep('risk', 'Checking risk flags...');
  const r = await risk(address, s, opts);
  onStep('verdict', 'Building verdict...');
  const v = verdict(s, r, opts);
  return { address, kind: s.kind, kind_label: kindLabel(s.kind),
    verdict_label: v.label, front_agent: 'trust_front', scout: s, risk: r, verdict: v,
    elapsed_ms: Date.now() - started, checked_at: new Date().toISOString() };
}
export async function loadNetwork(url = './walletgpt_trust.network.json', opts = {}) {
  const net = await fetchJSON(url, opts);
  validateNetwork(net);
  return net;
}
if (typeof window !== 'undefined')
  window.TrustRuntime = { validateNetwork, runTrustNetwork, loadNetwork, scout, risk, verdict,
    isValidSolanaAddress, lamportsToSol, formatRawAmount };
