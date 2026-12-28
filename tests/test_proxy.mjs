import { rpcCall, scout } from '../runtime/runtime.js';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { validateRequest, handleRpc, ALLOWED_METHODS } = require('../api/rpc.js')._test;

let n = 0;
const eq = (a, b, msg) => { assert.equal(a, b, msg); n++; };
const ok = (a, msg) => { assert.ok(a, msg); n++; };

const WALLET = '3GPVoUGHLowKZRQ43wa4zGTzvNPpQVBt9mPRca5zsGGY';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

// allowlist is exactly the three methods the runtime calls
eq([...ALLOWED_METHODS].sort().join(','),
  'getAccountInfo,getSignaturesForAddress,getTokenAccountsByOwner',
  'allowlist is only runtime methods');

// valid shapes pass
eq(validateRequest({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo',
  params: [WALLET, { encoding: 'jsonParsed' }] }), null, 'account info valid');
eq(validateRequest({ method: 'getTokenAccountsByOwner',
  params: [WALLET, { programId: TOKEN_PROGRAM }, { encoding: 'jsonParsed' }] }),
  null, 'token accounts valid');
eq(validateRequest({ method: 'getTokenAccountsByOwner',
  params: [WALLET, { programId: TOKEN_2022_PROGRAM }, { encoding: 'jsonParsed' }] }),
  null, 'token 2022 accounts valid');
eq(validateRequest({ method: 'getSignaturesForAddress',
  params: [WALLET, { limit: 20 }] }), null, 'signatures valid');

// everything else is rejected before upstream
for (const method of ['sendTransaction', 'requestAirdrop', 'getBalance',
    'getTokenSupply', 'getSlot', 'simulateTransaction', 'getProgramAccounts'])
  ok(validateRequest({ method, params: [WALLET] }) !== null, 'rejects ' + method);
ok(validateRequest(null) !== null, 'rejects null body');
ok(validateRequest({ method: 'getAccountInfo', params: 'x' }) !== null, 'rejects non-array params');
ok(validateRequest({ method: 'getAccountInfo', params: ['not an address'] }) !== null,
  'rejects bad address');
ok(validateRequest({ method: 'getAccountInfo',
  params: [WALLET, { encoding: 'base64' }] }) !== null, 'rejects other encodings');
ok(validateRequest({ method: 'getAccountInfo',
  params: [WALLET, { encoding: 'jsonParsed', dataSlice: { offset: 0, length: 8 } }] }) !== null,
  'rejects extra config keys');
ok(validateRequest({ method: 'getTokenAccountsByOwner',
  params: [WALLET, { mint: WALLET }, { encoding: 'jsonParsed' }] }) !== null,
  'rejects mint filter');
ok(validateRequest({ method: 'getTokenAccountsByOwner',
  params: [WALLET, { programId: WALLET }, { encoding: 'jsonParsed' }] }) !== null,
  'rejects unknown programId');
ok(validateRequest({ method: 'getSignaturesForAddress',
  params: [WALLET, { limit: 1000 }] }) !== null, 'rejects oversized limit');
ok(validateRequest({ method: 'getSignaturesForAddress',
  params: [WALLET, { before: 'sig' }] }) !== null, 'rejects paging config');

// handleRpc: rejection never touches upstream
let upstreamCalls = 0;
const countingFetch = async () => { upstreamCalls++; throw new Error('must not be called'); };
const rejected = await handleRpc({ method: 'sendTransaction', params: ['x'] },
  { fetchImpl: countingFetch });
eq(rejected.status, 400, 'disallowed method returns 400');
eq(upstreamCalls, 0, 'disallowed method never reaches upstream');

// handleRpc: first upstream fails, second answers, host reported
const fallbackFetch = async url => {
  if (url.includes('mainnet-beta'))
    return { ok: false, status: 429, json: async () => ({}) };
  return { ok: true, status: 200,
    json: async () => ({ jsonrpc: '2.0', id: 1, result: { value: [] } }) };
};
const proxied = await handleRpc({ jsonrpc: '2.0', id: 7, method: 'getTokenAccountsByOwner',
  params: [WALLET, { programId: TOKEN_PROGRAM }, { encoding: 'jsonParsed' }] },
  { fetchImpl: fallbackFetch });
eq(proxied.status, 200, 'proxy falls back across upstreams');
eq(proxied.host, 'solana-rpc.publicnode.com', 'proxy reports answering host');
eq(proxied.payload.id, 7, 'proxy preserves request id');

// handleRpc: every upstream down is an honest 502, no fake result
const allDown = await handleRpc({ method: 'getAccountInfo',
  params: [WALLET, { encoding: 'jsonParsed' }] },
  { fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }) });
eq(allDown.status, 502, 'all upstreams down returns 502');
ok(!('result' in allDown.payload), 'no fake result when upstreams down');

// runtime: proxy first when available
const jsonRes = (body, status = 200, headers = {}) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: k => headers[k.toLowerCase()] ?? null },
  json: async () => body
});
let proxyHits = 0, directHits = 0;
const proxyFirstFetch = async url => {
  if (String(url).includes('/api/rpc')) {
    proxyHits++;
    return jsonRes({ jsonrpc: '2.0', id: 1, result: { via: 'proxy' } },
      200, { 'x-rpc-host': 'api.mainnet-beta.solana.com' });
  }
  directHits++;
  return jsonRes({ jsonrpc: '2.0', id: 1, result: { via: 'direct' } });
};
const state1 = { available: null };
const viaProxy = await rpcCall('getAccountInfo', [WALLET, { encoding: 'jsonParsed' }],
  { fetchImpl: proxyFirstFetch, rpcProxyUrl: '/api/rpc', proxyState: state1 });
eq(viaProxy.result.via, 'proxy', 'runtime uses proxy first');
eq(viaProxy.host, 'api.mainnet-beta.solana.com', 'runtime shows upstream host from proxy');
eq(directHits, 0, 'direct endpoints untouched when proxy works');
eq(state1.available, true, 'proxy marked available');

// runtime: static host 404 falls back to direct and stops probing
proxyHits = 0; directHits = 0;
const staticFetch = async url => {
  if (String(url).includes('/api/rpc')) { proxyHits++; return jsonRes(null, 404); }
  directHits++;
  return jsonRes({ jsonrpc: '2.0', id: 1, result: { via: 'direct' } });
};
const state2 = { available: null };
const viaDirect = await rpcCall('getAccountInfo', [WALLET, { encoding: 'jsonParsed' }],
  { fetchImpl: staticFetch, rpcProxyUrl: '/api/rpc', proxyState: state2,
    rpcEndpoints: ['https://solana-rpc.publicnode.com'] });
eq(viaDirect.result.via, 'direct', 'static 404 falls back to direct RPC');
eq(state2.available, false, 'proxy marked unavailable on static host');
await rpcCall('getAccountInfo', [WALLET, { encoding: 'jsonParsed' }],
  { fetchImpl: staticFetch, rpcProxyUrl: '/api/rpc', proxyState: state2,
    rpcEndpoints: ['https://solana-rpc.publicnode.com'] });
eq(proxyHits, 1, 'proxy probed once per session, not per call');

// runtime: no proxy configured in Node, direct only, unchanged behavior
let sawProxy = false;
const directOnlyFetch = async url => {
  if (String(url).includes('/api/rpc')) sawProxy = true;
  return jsonRes({ jsonrpc: '2.0', id: 1, result: { via: 'direct' } });
};
await rpcCall('getAccountInfo', [WALLET, { encoding: 'jsonParsed' }],
  { fetchImpl: directOnlyFetch, rpcEndpoints: ['https://solana-rpc.publicnode.com'] });
eq(sawProxy, false, 'no implicit proxy outside a browser page');

// end to end: scout through a working proxy gets complete holdings
const scoutFetch = async (url, init = {}) => {
  if (String(url).includes('dexscreener.com'))
    return jsonRes({ pairs: [] });
  const body = JSON.parse(init.body);
  const result = body.method === 'getAccountInfo'
    ? { context: { slot: 9 }, value: { lamports: 1000000000,
        owner: '11111111111111111111111111111111', executable: false, data: ['', 'base58'] } }
    : body.method === 'getTokenAccountsByOwner'
      ? { context: { slot: 9 }, value: body.params[1].programId === TOKEN_PROGRAM
          ? [{ pubkey: 'ta1', account: { data: { parsed: { info: {
              mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
              tokenAmount: { amount: '2000000', decimals: 6 } } } } } }]
          : [] }
      : [{ signature: 's1', blockTime: Math.floor(Date.now() / 1000) - 60, err: null }];
  return jsonRes({ jsonrpc: '2.0', id: 1, result },
    200, { 'x-rpc-host': 'api.mainnet-beta.solana.com' });
};
const s = await scout(WALLET, { fetchImpl: scoutFetch, rpcProxyUrl: '/api/rpc',
  proxyState: { available: null } });
eq(s.chain.holdings_complete, true, 'proxy scout holdings complete');
eq(s.chain.holdings.nonzero_mints, 1, 'proxy scout sees the holding');
eq(s.chain.sol, '1', 'proxy scout balance exact');

console.log('all ' + n + ' proxy tests pass');
