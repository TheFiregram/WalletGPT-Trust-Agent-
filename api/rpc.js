// WalletGPT Trust Agent RPC proxy. Vercel serverless function, zero cost,
// no API key. Exists because public Solana RPC blocks browser-origin
// getTokenAccountsByOwner reads, so wallet holdings stay INCOMPLETE on
// static hosting. Server-side, the same keyless endpoints answer.
//
// Strictly read-only: only the three methods runtime/runtime.js actually
// calls are allowlisted. Everything else is rejected before any upstream
// request. Same-origin only, so this cannot become a free public relay.

const ALLOWED_METHODS = new Set([
  'getAccountInfo',
  'getTokenAccountsByOwner',
  'getSignaturesForAddress'
]);

const TOKEN_PROGRAMS = new Set([
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
]);

// Server-side order differs from the browser list: mainnet-beta is the
// endpoint that answers getTokenAccountsByOwner keyless from a server.
// Tested 28 Dec 2026: mainnet-beta 200 with accounts, PublicNode 403/429
// on token accounts, rpcnode.dev 403.
const UPSTREAMS = [
  'https://api.mainnet-beta.solana.com',
  'https://solana-rpc.publicnode.com',
  'https://public-solana-mainnet.rpcnode.dev'
];

const ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAX_BODY_BYTES = 16384;

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

// Returns an error string, or null when the request is safe to forward.
// Only the exact param shapes the runtime sends are accepted.
function validateRequest(body) {
  if (!isPlainObject(body)) return 'body must be a JSON object';
  if (body.jsonrpc !== undefined && body.jsonrpc !== '2.0') return 'jsonrpc must be 2.0';
  if (typeof body.method !== 'string' || !ALLOWED_METHODS.has(body.method))
    return 'method not allowlisted';
  const params = body.params;
  if (!Array.isArray(params) || params.length < 1 || params.length > 3)
    return 'params must be an array of 1 to 3 items';
  if (typeof params[0] !== 'string' || !ADDRESS_RE.test(params[0]))
    return 'first param must be a Solana address';

  if (body.method === 'getAccountInfo') {
    if (params.length > 2) return 'too many params';
    const cfg = params[1];
    if (cfg !== undefined && (!isPlainObject(cfg) || cfg.encoding !== 'jsonParsed' ||
        Object.keys(cfg).length !== 1))
      return 'getAccountInfo config must be exactly {encoding: jsonParsed}';
  }

  if (body.method === 'getTokenAccountsByOwner') {
    if (params.length !== 3) return 'getTokenAccountsByOwner needs 3 params';
    const filter = params[1];
    if (!isPlainObject(filter) || !TOKEN_PROGRAMS.has(filter.programId) ||
        Object.keys(filter).length !== 1)
      return 'filter must be exactly one known token programId';
    const cfg = params[2];
    if (!isPlainObject(cfg) || cfg.encoding !== 'jsonParsed' ||
        Object.keys(cfg).length !== 1)
      return 'config must be exactly {encoding: jsonParsed}';
  }

  if (body.method === 'getSignaturesForAddress') {
    if (params.length > 2) return 'too many params';
    const cfg = params[1];
    if (cfg !== undefined) {
      if (!isPlainObject(cfg)) return 'config must be an object';
      for (const key of Object.keys(cfg))
        if (key !== 'limit') return 'only limit config is allowlisted';
      if (cfg.limit !== undefined &&
          (!Number.isInteger(cfg.limit) || cfg.limit < 1 || cfg.limit > 20))
        return 'limit must be an integer from 1 to 20';
    }
  }
  return null;
}

async function callUpstream(url, body, fetchImpl, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: body.id ?? 1, method: body.method, params: body.params }),
      signal: controller.signal
    });
    if (!res.ok) throw new Error(new URL(url).host + ' HTTP ' + res.status);
    const data = await res.json();
    if (data.error) throw new Error(new URL(url).host + ' RPC ' +
      (data.error.message || data.error.code || 'error'));
    return { data, host: new URL(url).host };
  } finally {
    clearTimeout(timer);
  }
}

// Core logic, injectable for tests. Returns {status, payload, host}.
async function handleRpc(body, opts = {}) {
  const invalid = validateRequest(body);
  if (invalid) {
    return { status: 400, host: null,
      payload: { jsonrpc: '2.0', id: (body && body.id) ?? null,
        error: { code: -32602, message: 'Rejected: ' + invalid } } };
  }
  const fetchImpl = opts.fetchImpl || fetch;
  const upstreams = opts.upstreams || UPSTREAMS;
  const errors = [];
  for (const url of upstreams) {
    try {
      const { data, host } = await callUpstream(url, body, fetchImpl, opts.timeoutMs || 10000);
      return { status: 200, host,
        payload: { jsonrpc: '2.0', id: body.id ?? 1, result: data.result } };
    } catch (e) {
      errors.push(e.message);
    }
  }
  return { status: 502, host: null,
    payload: { jsonrpc: '2.0', id: body.id ?? 1,
      error: { code: -32000, message: 'All public RPC upstreams failed: ' + errors.join('; ') } } };
}

function sendJson(res, status, payload, extraHeaders) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  // Short shared cache only. POST responses are not stored by most CDNs,
  // this is a hint for any layer that can, never long-lived chain data.
  res.setHeader('cache-control', status === 200
    ? 'public, s-maxage=10, stale-while-revalidate=20'
    : 'no-store');
  for (const [k, v] of Object.entries(extraHeaders || {})) res.setHeader(k, v);
  res.end(JSON.stringify(payload));
}

async function handler(req, res) {
  // Same-origin friendly CORS: reflect Origin only when it matches Host.
  // Cross-origin callers get no allowance, so the proxy stays tied to the
  // deployed site instead of becoming an open relay on Olayemi quota.
  const origin = req.headers && req.headers.origin;
  const host = req.headers && req.headers.host;
  const cors = {};
  let sameOrigin = true;
  if (origin) {
    try { sameOrigin = new URL(origin).host === host; } catch (e) { sameOrigin = false; }
    if (sameOrigin) {
      cors['access-control-allow-origin'] = origin;
      cors['vary'] = 'Origin';
    }
  }
  if (req.method === 'OPTIONS') {
    res.statusCode = sameOrigin ? 204 : 403;
    for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
    res.setHeader('access-control-allow-methods', 'POST, OPTIONS');
    res.setHeader('access-control-allow-headers', 'content-type');
    res.end();
    return;
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { jsonrpc: '2.0', id: null,
      error: { code: -32600, message: 'POST only' } }, cors);
    return;
  }
  if (!sameOrigin) {
    sendJson(res, 403, { jsonrpc: '2.0', id: null,
      error: { code: -32600, message: 'Same-origin only' } }, cors);
    return;
  }
  const length = Number(req.headers && req.headers['content-length']);
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) {
    sendJson(res, 413, { jsonrpc: '2.0', id: null,
      error: { code: -32600, message: 'Body too large' } }, cors);
    return;
  }
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (e) { body = null; }
  }
  if (body == null && typeof req.on === 'function') {
    // Raw Node request without a parsed body (local runs, some hosts).
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        sendJson(res, 413, { jsonrpc: '2.0', id: null,
          error: { code: -32600, message: 'Body too large' } }, cors);
        return;
      }
      chunks.push(chunk);
    }
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch (e) { body = null; }
  }
  const { status, payload, host: rpcHost } = await handleRpc(body);
  sendJson(res, status, payload,
    { ...cors, ...(rpcHost ? { 'x-rpc-host': rpcHost } : {}) });
}

module.exports = handler;
module.exports._test = { ALLOWED_METHODS, UPSTREAMS, validateRequest, handleRpc };
