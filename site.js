import {runTrustNetwork,loadNetwork} from './runtime/runtime.js';
const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const rows=ev=>ev.length?ev.map(e=>`<div class="row"><span>${esc(e[0])}</span><b>${esc(e[1])}</b><i class="src">${esc(e[2]||'')}</i></div>`).join(''):'<p class="sub">No evidence returned.</p>';
loadNetwork().then(n=>{$('status').textContent='Ready · '+n.tools.length+' agents · no key needed';})
 .catch(()=>{$('status').textContent='Network file failed to load. Refresh to retry.';});
document.querySelectorAll('[data-ex]').forEach(b=>b.onclick=()=>{$('addr').value=b.dataset.ex;$('f').requestSubmit();});
$('savekey').onclick=()=>{localStorage.setItem('trust-byok',$('byok').value);$('status').textContent='Key saved in this browser only';};
$('f').onsubmit=async e=>{e.preventDefault();
 const go=$('go'),label=go.textContent;
 go.disabled=true;go.textContent='Running agents...';$('out').hidden=true;
 $('status').textContent='Checking...';
 try{const r=await runTrustNetwork($('addr').value,(a,m)=>{$('status').textContent=m;});
  $('label').textContent=r.verdict.label;$('vnote').textContent=r.verdict.note;
  $('scout').innerHTML=rows(r.scout.evidence);
  $('risk').innerHTML=rows(r.risk.evidence)+(r.verdict.against.length?'<p class="mono flags">FLAGS</p>'+r.verdict.against.map(f=>'<div class="row flag"><b>'+esc(f)+'</b></div>').join(''):'');
  const conf=[...new Set([...r.verdict.conflicts,...r.verdict.unknowns])];
  $('conf').innerHTML=conf.length?conf.map(c=>'<div class="row flag"><b>'+esc(c)+'</b></div>').join(''):'<p class="sub">No source conflicts detected.</p>';
  $('raw').textContent=JSON.stringify(r,(k,v)=>k==='dex'?undefined:v,2);
  $('out').hidden=false;
  $('status').textContent='Done in '+(r.elapsed_ms/1000).toFixed(1)+'s · '+r.verdict.label;
 }catch(err){$('status').textContent=err.message;}
 finally{go.disabled=false;go.textContent=label;}};
const q=new URLSearchParams(location.search).get('address');
if(q){$('addr').value=q;$('f').requestSubmit();}
