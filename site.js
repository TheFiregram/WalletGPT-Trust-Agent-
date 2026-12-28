import {runTrustNetwork,loadNetwork} from './runtime/runtime.js';
const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const rows=ev=>ev.length?ev.map(e=>`<div class="row"><span>${esc(e[0])}</span><b>${esc(e[1])} <i class="src">${esc(e[2]||'')}</i></b></div>`).join(''):'<p class="sub">No evidence returned.</p>';
loadNetwork().then(n=>{$('status').textContent='network loaded · '+n.tools.length+' agents · no key needed';})
 .catch(e=>{$('status').textContent='network error: '+e.message;});
document.querySelectorAll('[data-ex]').forEach(b=>b.onclick=()=>{$('addr').value=b.dataset.ex;$('f').requestSubmit();});
$('savekey').onclick=()=>{localStorage.setItem('trust-byok',$('byok').value);$('status').textContent='key saved in browser only';};
$('f').onsubmit=async e=>{e.preventDefault();$('go').disabled=true;$('out').hidden=true;
 try{const r=await runTrustNetwork($('addr').value,(a,m)=>{$('status').textContent=a+' · '+m;});
  $('label').textContent=r.verdict.label;$('vnote').textContent=r.verdict.note;
  $('scout').innerHTML=rows(r.scout.evidence);
  $('risk').innerHTML=rows(r.risk.evidence)+(r.risk.flags.length?'<p class="mono">FLAGS</p>'+r.risk.flags.map(f=>'<div class="row"><b>'+esc(f)+'</b></div>').join(''):'');
  const conf=[...r.verdict.conflicts,...r.verdict.unknowns];
  $('conf').innerHTML=conf.length?conf.map(c=>'<div class="row"><b>'+esc(c)+'</b></div>').join(''):'<p class="sub">No source conflicts detected.</p>';
  $('raw').textContent=JSON.stringify(r,(k,v)=>k==='dex'?undefined:v,2);
  $('out').hidden=false;$('status').textContent='done · '+r.kind+' · '+r.elapsed_ms+'ms · '+r.checked_at;
 }catch(err){$('status').textContent='error: '+err.message;}
 finally{$('go').disabled=false;}};
const q=new URLSearchParams(location.search).get('address');
if(q){$('addr').value=q;$('f').requestSubmit();}
