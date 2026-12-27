// WalletGPT Trust Agent runtime. Browser execution, no server, no key required.
// Validates the published network, runs front -> scout -> risk -> verdict.
// Evidence is deterministic from public APIs. Optional BYOK only narrates.
const ADDR=/[1-9A-HJ-NP-Za-km-z]{32,44}/;
export function validateNetwork(net){
  if(!net||!Array.isArray(net.tools)) throw new Error('network.tools missing');
  const names=new Set();
  for(const t of net.tools){ if(!t.name) throw new Error('agent without name');
    if(names.has(t.name)) throw new Error('duplicate agent '+t.name); names.add(t.name); }
  for(const t of net.tools) for(const ref of (t.tools||[]))
    if(typeof ref==='string' && !ref.startsWith('http') && !names.has(ref))
      throw new Error('missing agent reference '+ref);
  return {ok:true,agents:[...names]};
}
async function getJSON(url,ms=12000){
  const c=new AbortController(); const id=setTimeout(()=>c.abort(),ms);
  try{ const r=await fetch(url,{signal:c.signal,headers:{accept:'application/json'}});
    if(!r.ok) throw new Error(url.split('/')[2]+' HTTP '+r.status); return await r.json();
  } finally{ clearTimeout(id); }
}
const fmt$=n=>n==null||isNaN(n)?'unknown':'$'+Number(n).toLocaleString('en-US',{maximumFractionDigits:n<1?6:0});
export async function scout(address){
  const ev=[],conflicts=[]; let dex=null;
  try{ const d=await getJSON('https://api.dexscreener.com/latest/dex/tokens/'+address);
    const pairs=(d.pairs||[]).filter(p=>p.chainId==='solana')
      .sort((a,b)=>(b.liquidity?.usd||0)-(a.liquidity?.usd||0));
    dex=pairs[0]||null;
    if(dex){ ev.push(['token',dex.baseToken.symbol+' / '+dex.baseToken.name,'DexScreener']);
      ev.push(['price',fmt$(dex.priceUsd),'DexScreener']);
      ev.push(['market cap',fmt$(dex.marketCap??dex.fdv),'DexScreener']);
      ev.push(['liquidity',fmt$(dex.liquidity?.usd),'DexScreener']);
      ev.push(['volume 24h',fmt$(dex.volume?.h24),'DexScreener']);
      ev.push(['txns 24h',String((dex.txns?.h24?.buys||0)+(dex.txns?.h24?.sells||0)),'DexScreener']);
      if(dex.pairCreatedAt) ev.push(['pair age',Math.max(0,Math.round((Date.now()-dex.pairCreatedAt)/864e5))+'d','DexScreener']);
      if(pairs.length>1) conflicts.push(pairs.length+' Solana pools found, showing deepest liquidity pool only.');
    } else ev.push(['market','no Solana pool found, may be a wallet','DexScreener']);
  }catch(e){ conflicts.push('DexScreener unavailable: '+e.message); }
  return {agent:'scout',evidence:ev,conflicts,dex};
}
export async function risk(address,dex){
  const ev=[],conflicts=[],flags=[]; let rc=null;
  try{ rc=await getJSON('https://api.rugcheck.xyz/v1/tokens/'+address+'/report/summary');
    if(rc){ if(rc.score!=null) ev.push(['rugcheck score',String(rc.score)+' (lower is cleaner, source-defined)','RugCheck']);
      for(const r of (rc.risks||[])){ flags.push(r.name+': '+(r.description||r.level||''));
        ev.push(['risk flag',r.name+' '+(r.level||''),'RugCheck']); }
      if(rc.lpLockedPct!=null) ev.push(['LP locked',Number(rc.lpLockedPct).toFixed(1)+'%','RugCheck']);
    }
  }catch(e){ conflicts.push('RugCheck unavailable: '+e.message); }
  try{ const full=await getJSON('https://api.rugcheck.xyz/v1/tokens/'+address+'/report');
    const t=full?.token||{};
    ev.push(['mint authority',t.mintAuthority?'ACTIVE '+t.mintAuthority:'revoked / none','RugCheck']);
    ev.push(['freeze authority',t.freezeAuthority?'ACTIVE '+t.freezeAuthority:'revoked / none','RugCheck']);
    if(t.mintAuthority) flags.push('Mint authority still active');
    if(t.freezeAuthority) flags.push('Freeze authority still active');
    const holders=full?.topHolders||[];
    if(holders.length){ const top10=holders.slice(0,10).reduce((s,h)=>s+(h.pct||0),0);
      ev.push(['top 10 holders',top10.toFixed(1)+'%','RugCheck']);
      if(top10>40) flags.push('Top 10 holders above 40%'); }
    if(full?.creator) ev.push(['creator',full.creator,'RugCheck']);
    if(dex && full?.totalMarketLiquidity!=null && dex.liquidity?.usd){
      const ratio=full.totalMarketLiquidity/dex.liquidity.usd;
      if(ratio>3||ratio<0.33) conflicts.push('Liquidity differs by source: DexScreener '+fmt$(dex.liquidity.usd)+' vs RugCheck '+fmt$(full.totalMarketLiquidity)+'.');
    }
  }catch(e){ if(!conflicts.some(c=>c.startsWith('RugCheck'))) conflicts.push('RugCheck full report unavailable: '+e.message); }
  if(dex?.liquidity?.usd!=null && dex.liquidity.usd<5000) flags.push('Liquidity under $5k, exit impact high');
  return {agent:'risk',evidence:ev,conflicts,flags};
}
export function verdict(s,r){
  const against=r.flags, conflicts=[...s.conflicts,...r.conflicts];
  let label='UNKNOWN';
  if(s.dex && against.length===0) label='CLEANER';
  else if(s.dex && against.length<=2) label='MIXED';
  else if(against.length>2) label='RISKY';
  return {agent:'verdict',label,
    note:'Evidence verdict, not a safe score. Check conflicts and unknowns before any decision.',
    for:s.evidence.filter(e=>['liquidity','volume 24h','LP locked'].includes(e[0])),
    against,conflicts,
    unknowns:conflicts.length?['Any source listed unavailable above.']:[]};
}
export async function runTrustNetwork(request,onStep=()=>{}){
  const m=String(request).match(ADDR);
  if(!m) throw new Error('Paste a Solana wallet or token address.');
  const address=m[0]; const started=Date.now();
  onStep('trust_front','address '+address);
  onStep('scout','market evidence');
  const s=await scout(address);
  onStep('risk','authorities, concentration, LP');
  const r=await risk(address,s.dex);
  onStep('verdict','evidence synthesis');
  const v=verdict(s,r);
  return {address,front_agent:'trust_front',scout:s,risk:r,verdict:v,
    elapsed_ms:Date.now()-started,checked_at:new Date().toISOString()};
}
export async function loadNetwork(url='./walletgpt_trust.network.json'){
  const net=await getJSON(url); validateNetwork(net); return net;
}
if(typeof window!=='undefined') window.TrustRuntime={validateNetwork,runTrustNetwork,loadNetwork,scout,risk,verdict};
