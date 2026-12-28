import { validateNetwork, verdict, scout, risk, extractAddress, isValidSolanaAddress,
  lamportsToSol, formatRawAmount, summarizeHoldings, short, compactAmount, dedupe,
  fmtUsd, usdValue, kindLabel, rpcCall, runTrustNetwork,
  dedupeConflicts, dedupeAgainstConflicts } from '../runtime/runtime.js';
import fs from 'node:fs';
import assert from 'node:assert/strict';

let n = 0;
const eq = (a, b, msg) => { assert.equal(a, b, msg); n++; };
const ok = (a, msg) => { assert.ok(a, msg); n++; };

const net = JSON.parse(fs.readFileSync(new URL('../walletgpt_trust.network.json', import.meta.url)));
const man = JSON.parse(fs.readFileSync(new URL('../agent-manifest.json', import.meta.url)));
ok(validateNetwork(net).ok, 'network valid');
eq(man.networks[0].front_man, 'trust_front', 'front agent');
ok(net.tools.some(t => t.name === 'scout') && net.tools.some(t => t.name === 'risk'), 'agents present');

// address validation: real decode, exactly 32 bytes
const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
const WIF = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm';
ok(isValidSolanaAddress(WALLET), 'wallet valid');
ok(isValidSolanaAddress(WIF), 'wif valid');
ok(isValidSolanaAddress('11111111111111111111111111111111'), 'system program valid');
eq(isValidSolanaAddress('not-an-address'), false, 'junk invalid');
eq(isValidSolanaAddress(WALLET.slice(0, 20)), false, 'truncated invalid');
eq(isValidSolanaAddress(WALLET + 'x'), false, 'overlong invalid');
eq(isValidSolanaAddress('0OIl' + WALLET.slice(4)), false, 'non base58 chars invalid');
eq(extractAddress('check this wallet ' + WALLET + ' please'), WALLET, 'extract from sentence');
assert.throws(() => extractAddress('hello there'), /Paste a Solana/); n++;
assert.throws(() => extractAddress(''), /Paste a Solana/); n++;
assert.throws(() => extractAddress(WALLET.slice(0, 30) + 'zz'), /not a valid Solana address/); n++;

// exact numeric scaling, integer math
eq(lamportsToSol(0), '0', 'zero sol');
eq(lamportsToSol(1), '0.000000001', 'one lamport');
eq(lamportsToSol(1000000000), '1', 'one sol');
eq(lamportsToSol(2500000000), '2.5', 'two point five sol');
eq(lamportsToSol('9000003444332308'), '9,000,003.444332308', 'huge balance exact, no float drift');
eq(formatRawAmount('1234567', 6), '1.234567', 'six decimals');
eq(formatRawAmount('1000000', 6), '1', 'trailing zeros trimmed');
eq(formatRawAmount('5', 9), '0.000000005', 'smallest unit');
eq(formatRawAmount('998877665544332211', 6), '998,877,665,544.332211', 'big supply exact');
eq(formatRawAmount('42', 0), '42', 'zero decimals');

// holdings: dedupe by token account, aggregate same mint, drop zero mints
const sum = summarizeHoldings([
  { pubkey: 'a1', mint: WIF, amount: '1500000', decimals: 6 },
  { pubkey: 'a1', mint: WIF, amount: '1500000', decimals: 6 },
  { pubkey: 'a2', mint: WIF, amount: '500000', decimals: 6 },
  { pubkey: 'a3', mint: 'So11111111111111111111111111111111111111112', amount: '0', decimals: 9 }
]);
eq(sum.token_accounts, 3, 'dedupe token accounts');
eq(sum.nonzero_mints, 1, 'zero mint excluded');
eq(sum.holdings[0].amount_raw, '2000000', 'aggregate raw per mint');
eq(sum.holdings[0].amount_ui, '2', 'aggregate ui amount');

// verdict labels per kind
eq(verdict({ kind: 'token', dex: {}, evidence: [], conflicts: [] },
  { flags: ['a', 'b', 'c'], conflicts: [] }).label, 'RISKY', 'token risky');
eq(verdict({ kind: 'token', dex: {}, evidence: [], conflicts: [] },
  { flags: [], conflicts: [] }).label, 'CLEANER', 'token cleaner');
const now = Date.parse('2026-12-28T00:00:00Z');
const walletScout = ageDays => ({ kind: 'wallet', evidence: [], conflicts: [],
  chain: { kind: 'wallet', lamports: '1000000000',
    holdings: { nonzero_mints: 1, priced_mints: 1 },
    activity: { sample: 5, failed: 0,
      latest_at: new Date(now - ageDays * 864e5).toISOString() } } });
eq(verdict(walletScout(1), { flags: [], conflicts: [] }, { now }).label, 'ACTIVE', 'wallet active');
eq(verdict(walletScout(400), { flags: [], conflicts: [] }, { now }).label, 'DORMANT', 'wallet dormant');
eq(verdict({ kind: 'empty', evidence: [], conflicts: [],
  chain: { kind: 'empty', lamports: '0', holdings: { nonzero_mints: 0, priced_mints: 0 },
    activity: { sample: 0, failed: 0, latest_at: null } } },
  { flags: [], conflicts: [] }, { now }).label, 'EMPTY', 'empty account');
eq(verdict({ kind: 'unknown', evidence: [], conflicts: ['Solana RPC unavailable'] },
  { flags: [], conflicts: [] }).label, 'UNKNOWN', 'degraded unknown');
eq(verdict({ kind: 'wallet', evidence: [], conflicts: [],
  chain: { kind: 'wallet', lamports: '5000000000',
    holdings: { nonzero_mints: 3, priced_mints: 1 }, activity: null } },
  { flags: [], conflicts: [] }, { now }).label, 'FOOTPRINT', 'wallet read, activity unknown');

// scout wallet happy path with mocked keyless sources
const rpcResult = (method, params) => {
  if (method === 'getAccountInfo') return { context: { slot: 123 },
    value: { lamports: 2500000000, owner: '11111111111111111111111111111111',
      executable: false, data: ['', 'base58'] } };
  if (method === 'getTokenAccountsByOwner') {
    const is2022 = params[1].programId.startsWith('Tokenz');
    return { context: { slot: 123 }, value: is2022 ? [] : [
      { pubkey: 'ta1', account: { data: { parsed: { info: { mint: WIF,
        tokenAmount: { amount: '1500000', decimals: 6 } } } } } },
      { pubkey: 'ta2', account: { data: { parsed: { info: { mint: 'So11111111111111111111111111111111111111112',
        tokenAmount: { amount: '0', decimals: 9 } } } } } }
    ] };
  }
  if (method === 'getSignaturesForAddress') return [
    { signature: 's1', blockTime: now / 1000 - 3600, err: null },
    { signature: 's2', blockTime: now / 1000 - 7200, err: { InstructionError: [0, 'Custom'] } }
  ];
  throw new Error('unexpected method ' + method);
};
const mockFetch = async (url, init = {}) => {
  const json = body => ({ ok: true, status: 200, json: async () => body });
  if (url.includes('dexscreener.com')) return json({ pairs: [
    { chainId: 'solana', baseToken: { address: WIF, symbol: 'WIF' },
      priceUsd: '2', liquidity: { usd: 1000000 } } ] });
  const body = JSON.parse(init.body);
  return json({ jsonrpc: '2.0', id: 1, result: rpcResult(body.method, body.params) });
};
const s = await scout(WALLET, { fetchImpl: mockFetch, now });
eq(s.kind, 'wallet', 'scout classifies wallet');
eq(s.chain.sol, '2.5', 'scout SOL balance exact');
eq(s.chain.holdings.token_accounts, 2, 'scout token account count');
eq(s.chain.holdings.nonzero_mints, 1, 'scout nonzero mints');
eq(s.chain.holdings.known_value_usd, 3, 'holdings value 1.5 WIF at $2');
eq(s.chain.holdings.top[0].amount_ui, '1.5', 'top holding amount scaled by decimals');
eq(s.chain.activity.failed, 1, 'failed txn counted');
ok(s.evidence.some(e => e[0] === 'SOL balance' && e[1] === '2.5 SOL'), 'evidence SOL row');
const r = await risk(WALLET, s, { fetchImpl: mockFetch, now });
eq(r.flags.length, 0, 'healthy wallet no flags');
eq(verdict(s, r, { now }).label, 'ACTIVE', 'mock wallet verdict active');

// scout degraded: every RPC endpoint down, DexScreener empty
const downFetch = async url => {
  if (url.includes('dexscreener.com'))
    return { ok: true, status: 200, json: async () => ({ pairs: null }) };
  return { ok: false, status: 503, json: async () => ({}) };
};
const sd = await scout(WALLET, { fetchImpl: downFetch });
eq(sd.kind, 'unknown', 'rpc down kind unknown');
eq(sd.chain.sol, null, 'rpc down balance unknown, not zero');
ok(sd.conflicts.some(c => c.includes('RPC unavailable')), 'rpc down conflict labelled');
eq(verdict(sd, { flags: [], conflicts: [] }).label, 'UNKNOWN', 'rpc down verdict unknown');

// risk token: chain authorities still flag when RugCheck is down
const tokenScout = { kind: 'token', dex: null, evidence: [], conflicts: [],
  chain: { kind: 'token', mint: { mint_authority: WALLET, freeze_authority: null,
    supply_raw: '1000', decimals: 6, supply_ui: '0.001' } } };
const rt = await risk(WIF, tokenScout, { fetchImpl: downFetch });
ok(rt.flags.includes('Mint authority still active'), 'chain mint authority flags without RugCheck');
ok(rt.conflicts.some(c => c.includes('RugCheck unavailable')), 'rugcheck down labelled');

// browser-check regressions: incomplete holdings, dedupe, truncation, supply, liquidity
eq(short('none, unfunded account'), 'none, unfunded account', 'short never mangles plain words');
eq(short(WALLET), '9WzD...AWWM', 'short truncates addresses only');
eq(compactAmount('998836088306527', 6), '998.84M', 'supply compact, no broken ellipsis');
eq(compactAmount('1500000', 6), '1.5', 'small supply stays exact');
eq(dedupe(['a', 'a', 'b', '']).join(','), 'a,b', 'conflicts deduped');

const incompleteScout = (lamports, sample) => ({ kind: 'wallet', evidence: [],
  conflicts: ['Token holdings could not be loaded from public RPC. Holdings unknown, not zero.',
    'Token holdings could not be loaded from public RPC. Holdings unknown, not zero.'],
  chain: { kind: 'wallet', lamports, holdings_complete: false,
    holdings: { complete: false, token_accounts: 0, nonzero_mints: 0, priced_mints: 0 },
    activity: { sample, failed: 0, latest_at: sample ? new Date(now - 864e5).toISOString() : null } } });
eq(verdict(incompleteScout('0', 0), { flags: [], conflicts: [] }, { now }).label,
  'INCOMPLETE', 'zero SOL plus blocked holdings is not EMPTY');
eq(verdict(incompleteScout('9000003444332308', 5), { flags: [], conflicts: [] }, { now }).label,
  'INCOMPLETE', 'active wallet plus blocked holdings is not ACTIVE');
eq(verdict(incompleteScout('0', 0), { flags: [], conflicts: [] }, { now }).conflicts.length,
  1, 'duplicate conflict line shown once');

// scout end to end: balance reads, token accounts blocked with 403
const blockedFetch = async (url, init = {}) => {
  const body = JSON.parse(init.body);
  if (body.method === 'getTokenAccountsByOwner')
    return { ok: false, status: 403, json: async () => ({}) };
  return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1,
    result: rpcResult(body.method, body.params) }) };
};
const sb = await scout(WALLET, { fetchImpl: blockedFetch, now });
eq(sb.chain.holdings_complete, false, 'blocked token accounts mark holdings incomplete');
eq(sb.chain.sol, '2.5', 'balance still exact when holdings blocked');
ok(sb.evidence.some(e => e[0] === 'token holdings' && e[1].startsWith('unknown')),
  'holdings evidence says unknown, not zero');
ok(!sb.evidence.some(e => e[1].includes('0 total')), 'no fake zero token accounts row');
eq(sb.conflicts.filter(c => c.includes('Holdings unknown')).length, 1, 'holdings conflict once, plain');
ok(!sb.conflicts.join(' ').includes('HTTP'), 'no HTTP codes in user conflicts');
const rb = await risk(WALLET, sb, { fetchImpl: blockedFetch, now });
ok(!rb.flags.some(f => f.startsWith('Holdings unknown')),
  'holdings unknown not duplicated as a flag, conflicts carry it once');
ok(!rb.flags.some(f => f.startsWith('Empty account')), 'no empty flag when holdings unknown');
eq(verdict(sb, rb, { now }).label, 'INCOMPLETE', 'blocked holdings verdict incomplete end to end');

// liquidity wording: major token depth is not thin, small pool is
const majorScout = { kind: 'token', evidence: [], conflicts: [],
  dex: { liquidity: { usd: 3207504.54 }, marketCap: 108000000 },
  chain: { kind: 'token', mint: { mint_authority: null, freeze_authority: null } } };
const rm = await risk(WIF, majorScout, { fetchImpl: downFetch });
ok(!rm.flags.some(f => f.startsWith('Thin liquidity')), 'millions in liquidity is not thin');
ok(rm.evidence.some(e => e[0] === 'liquidity share' && e[1] === '3.0% of market cap'),
  'liquidity share shown with numbers');
const thinScout = { ...majorScout, dex: { liquidity: { usd: 8000 }, marketCap: 2000000 } };
const rthin = await risk(WIF, thinScout, { fetchImpl: downFetch });
ok(rthin.flags.some(f => f.startsWith('Thin liquidity: $8,000, 0.4%')), 'small pool flagged with numbers');

// consistency pass: status label, kind row, unknown money, dedupe, timing
eq(fmtUsd(null), 'unknown', 'null money unknown');
eq(fmtUsd(undefined), 'unknown', 'missing money unknown');
eq(fmtUsd(''), 'unknown', 'blank money unknown, never $0');
eq(fmtUsd('abc'), 'unknown', 'non numeric money unknown');
eq(fmtUsd(0), '$0', 'reported zero stays $0');
eq(usdValue(''), null, 'blank usd value null');
eq(kindLabel('empty'), 'empty account', 'kind label empty');
eq(kindLabel('wallet'), 'wallet', 'kind label wallet');
eq(kindLabel(''), 'unknown', 'kind label fallback');
ok(sb.evidence[0][0] === 'kind' && sb.evidence[0][1] === 'wallet',
  'kind row first with a value');
const siteJs = fs.readFileSync(new URL('../site.js', import.meta.url), 'utf8');
ok(siteJs.includes("'s · '+r.verdict.label"), 'status line uses verdict label');
ok(!siteJs.includes('r.kind'), 'status line never uses kind as verdict');
ok(siteJs.includes('r.verdict.against'), 'flags section renders deduped against list');

// full run: headline, status source and JSON label all INCOMPLETE
const fullRun = await runTrustNetwork(WALLET,
  () => {}, { fetchImpl: blockedFetch, now, rpcSession: { blocked: new Set() } });
eq(fullRun.verdict.label, 'INCOMPLETE', 'full run headline incomplete');
eq(fullRun.verdict_label, fullRun.verdict.label, 'JSON verdict_label matches headline');
eq(fullRun.kind_label, 'wallet', 'JSON kind label present');
ok(!fullRun.verdict.against.some(f => /holding/i.test(f)),
  'against has no holdings duplicate');
eq(fullRun.verdict.conflicts.filter(c => /holding/i.test(c)).length, 1,
  'holdings problem appears once across sections');

// empty account kind row shows a value, verdict still INCOMPLETE when blocked
const emptyFetch = async (url, init = {}) => {
  const body = JSON.parse(init.body);
  if (body.method === 'getAccountInfo')
    return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1,
      result: { context: { slot: 9 }, value: null } }) };
  if (body.method === 'getTokenAccountsByOwner')
    return { ok: false, status: 403, json: async () => ({}) };
  return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1,
    result: rpcResult(body.method, body.params) }) };
};
const se = await scout('3GPVoUGHLowKZRQ43wa4zGTzvNPpQVBt9mPRca5zsGGY',
  { fetchImpl: emptyFetch, now, rpcSession: { blocked: new Set() } });
eq(se.kind, 'empty', 'unfunded address kind empty');
eq(se.evidence[0][1], 'empty account', 'kind row value not blank for empty');
eq(verdict(se, await risk(WALLET, se, { fetchImpl: emptyFetch, now }), { now }).label,
  'INCOMPLETE', 'empty plus blocked holdings verdict incomplete, not EMPTY');

// token with unreported market fields: unknown everywhere, never $0
const noMarketFetch = async (url, init = {}) => {
  const json = (body, status = 200) => ({ ok: status === 200, status,
    json: async () => body });
  if (url.includes('dexscreener.com')) return json({ pairs: [
    { chainId: 'solana', baseToken: { address: WIF, symbol: 'WIF', name: 'dogwifhat' },
      priceUsd: null, marketCap: null, fdv: '', liquidity: { usd: null },
      volume: {}, txns: {} } ] });
  if (url.includes('rugcheck')) return json({}, 503);
  const body = JSON.parse(init.body);
  if (body.method === 'getAccountInfo') return json({ jsonrpc: '2.0', id: 1,
    result: { context: { slot: 9 }, value: { lamports: 1000000,
      owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', executable: false,
      data: { parsed: { type: 'mint', info: { supply: '1000000', decimals: 6,
        mintAuthority: null, freezeAuthority: null } } } } } });
  return json({ jsonrpc: '2.0', id: 1, result: rpcResult(body.method, body.params) });
};
const st = await scout(WIF, { fetchImpl: noMarketFetch, now });
eq(st.dex.liquidity.usd, null, 'unreported liquidity null in JSON');
eq(st.dex.priceUsd, null, 'unreported price null in JSON');
eq(st.dex.marketCap, null, 'unreported market cap null in JSON');
eq(st.dex.volume.h24, null, 'unreported volume null in JSON');
for (const row of ['price', 'market cap', 'liquidity', 'volume 24h', 'txns 24h'])
  eq(st.evidence.find(e => e[0] === row)[1], 'unknown', row + ' unknown, not $0');
ok(!JSON.stringify(st.evidence).includes('$0'), 'no $0 anywhere in evidence');
const rt2 = await risk(WIF, st, { fetchImpl: noMarketFetch, now });
ok(!rt2.flags.some(f => /liquidity/i.test(f)), 'no thin liquidity $0 flag');
const vt = verdict(st, rt2, { now });
eq(vt.conflicts.filter(c => /liquidity/i.test(c)).length, 1,
  'liquidity unknown once across sections');
ok(!vt.against.some(f => /liquidity/i.test(f)), 'liquidity not in flags too');

// cross-section dedupe keeps risk flags, drops unavailable repeats, counts right
eq(dedupeConflicts(['Holdings unknown a', 'Token holdings could not load. Holdings unknown',
  'RugCheck unavailable x', 'RugCheck unavailable y']).length, 2,
  'conflicts deduped by topic');
eq(dedupeAgainstConflicts(['Holdings unknown: blocked', 'Mint authority still active'],
  ['Token holdings could not be loaded. Holdings unknown, not zero.']).join(','),
  'Mint authority still active', 'flags keep only risk flags');
const vcount = verdict({ kind: 'token', dex: {}, evidence: [],
  conflicts: ['Liquidity not reported. Liquidity unknown, not zero.'] },
  { flags: ['Liquidity unknown', 'Mint authority still active'], conflicts: [] });
eq(vcount.against.length, 1, 'verdict count after dedupe');
eq(vcount.label, 'MIXED', 'label from deduped count');

// 403 host not retried for token accounts in same session
let rpcHits = 0;
const always403 = async () => { rpcHits++;
  return { ok: false, status: 403, json: async () => ({}) }; };
const session = { blocked: new Set() };
const rpcOpts = { fetchImpl: always403, useProxy: false, rpcSession: session,
  rpcEndpoints: ['https://a.example', 'https://b.example'] };
await assert.rejects(() => rpcCall('getTokenAccountsByOwner', [WALLET], rpcOpts)); n++;
eq(rpcHits, 2, 'first token account read tries each host once');
await assert.rejects(() => rpcCall('getTokenAccountsByOwner', [WALLET], rpcOpts)); n++;
eq(rpcHits, 2, 'second token account read skips 403 hosts, no wasted wait');

// holdings and activity reads overlap instead of stacking
let concurrent = 0, maxConcurrent = 0;
const slowFetch = async (url, init = {}) => {
  const body = JSON.parse(init.body);
  if (body.method !== 'getAccountInfo') {
    concurrent++; maxConcurrent = Math.max(maxConcurrent, concurrent);
    await new Promise(res => setTimeout(res, 60));
    concurrent--;
  }
  if (url.includes('dexscreener.com'))
    return { ok: true, status: 200, json: async () => ({ pairs: [] }) };
  return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1,
    result: rpcResult(body.method, body.params) }) };
};
const t0 = Date.now();
await scout(WALLET, { fetchImpl: slowFetch, now, rpcSession: { blocked: new Set() } });
ok(maxConcurrent >= 2, 'holdings and activity run in parallel');
ok(Date.now() - t0 < 175, 'parallel reads beat sequential stacking');


console.log('all ' + n + ' tests pass', validateNetwork(net));
