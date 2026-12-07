(()=>{"use strict";
const $=id=>document.getElementById(id),API="https://fapi.binance.com";
const fmt=n=>Number.isFinite(+n)?(+n).toLocaleString("en-US",{maximumFractionDigits:8}):"—";
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const set=(id,v)=>{const e=$(id);if(e)e.textContent=v};
async function get(url){const r=await fetch(API+url,{cache:"no-store"});if(!r.ok)throw Error("Binance HTTP "+r.status);return r.json()}
async function saved(){return new Promise((resolve,reject)=>{const req=indexedDB.open("gap-radar-pro-v1",6);req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result;try{const q=db.transaction("records").objectStore("records").get("gaps");q.onsuccess=()=>{resolve(q.result?.value||[]);db.close()};q.onerror=()=>{reject(q.error);db.close()}}catch(e){db.close();reject(e)}}})}
function ema(a,p){const k=2/(p+1);let v=a[0]||0;for(let i=1;i<a.length;i++)v=a[i]*k+v*(1-k);return v}
function pct(a,b){return b?Math.abs(a-b)/Math.abs(b)*100:Infinity}
async function pool(items,limit,fn){let i=0,out=[];await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{while(i<items.length){const n=i++;try{out[n]=await fn(items[n])}catch(e){out[n]={error:e.message,item:items[n]}}}}));return out}
const num=k=>({o:+k[1],h:+k[2],l:+k[3],c:+k[4],v:+k[5]});
function analyse(candles,direction,level){
 const a=candles.map(num),cl=a.map(x=>x.c),last=a.at(-1),prev=a.at(-2),e9=ema(cl.slice(-60),9),e21=ema(cl.slice(-70),21),e50=ema(cl.slice(-90),50);
 const trend=e9>e21&&e21>e50?"BULL":e9<e21&&e21<e50?"BEAR":"MIXED";
 const highs=a.slice(-30,-1).map(x=>x.h),lows=a.slice(-30,-1).map(x=>x.l),res=Math.max(...highs),sup=Math.min(...lows);
 const range=Math.max(1e-12,res-sup),mid=(res+sup)/2;
 const volBase=a.slice(-21,-1).reduce((s,x)=>s+x.v,0)/20,volRatio=last.v/(volBase||1);
 const recentRange=(last.h-last.l)/(last.c||1)*100,avgRange=a.slice(-11,-1).reduce((s,x)=>s+(x.h-x.l)/(x.c||1)*100,0)/10;
 const breakoutUp=last.c>res,breakoutDown=last.c<sup;
 const retestUp=prev.c>res&&last.l<=res*1.002&&last.c>=res,retestDown=prev.c<sup&&last.h>=sup*.998&&last.c<=sup;
 const sweepLow=last.l<Math.min(...lows)&&last.c>Math.min(...lows),sweepHigh=last.h>Math.max(...highs)&&last.c<Math.max(...highs);
 const fvgUp=a.length>3&&a.at(-1).l>a.at(-3).h,fvgDown=a.length>3&&a.at(-1).h<a.at(-3).l;
 const obUp=a.slice(-8,-1).reverse().find(x=>x.c<x.o),obDown=a.slice(-8,-1).reverse().find(x=>x.c>x.o);
 const nearSupport=pct(last.c,sup)<.45,nearResistance=pct(last.c,res)<.45;
 const channelPosition=(last.c-sup)/range;
 const aligned=(direction==="LONG"&&trend==="BULL")||(direction==="SHORT"&&trend==="BEAR");
 const pa=(direction==="LONG"?last.c>last.o:last.c<last.o);
 const sr=direction==="LONG"?nearSupport:nearResistance;
 const emaPass=aligned;
 const trendPass=aligned;
 const channelPass=direction==="LONG"?channelPosition<.35:channelPosition>.65;
 const retest=direction==="LONG"?retestUp:retestDown;
 const explosion=volRatio>=1.8&&recentRange>avgRange*1.25;
 const wyckoff=direction==="LONG"?sweepLow: sweepHigh;
 const smc=(direction==="LONG"?fvgUp&&!!obUp:fvgDown&&!!obDown);
 const elliott=aligned&&((direction==="LONG"&&last.c>e9)||(direction==="SHORT"&&last.c<e9));
 const gap=!!level&&pct(last.c,+level.fillLevel)<1.5;
 const checks=[
  ["Price action",pa],["Support / resistance",sr],["EMA 9/21/50",emaPass],
  ["Trend / channel",trendPass&&channelPass],["Breakout / retest",retest||((direction==="LONG"?breakoutUp:breakoutDown)&&explosion)],
  ["Expansion zone",explosion],["Elliott momentum proxy",elliott],["Wyckoff spring / upthrust proxy",wyckoff],
  ["SMC / ICT sweep + FVG proxy",smc],["Saved level / gap",gap]
 ];
 let score=checks.reduce((s,x)=>s+(x[1]?10:0),0);
 const notes=checks.map(([name,ok])=>(ok?"✓ ":"· ")+name);
 const context="1h trend "+trend+" · EMA9 "+fmt(e9)+" / EMA21 "+fmt(e21)+" / EMA50 "+fmt(e50)+" · support "+fmt(sup)+" · resistance "+fmt(res)+" · volume "+volRatio.toFixed(2)+"×";
 return {score,checks,notes,context,support:sup,resistance:res,trend,volRatio,breakoutUp,breakoutDown,retest,wyckoff,smc,gap,channelPosition,pa,sr,emaPass,trendPass,explosion};
}
function makeSetup(c){
 const risk=Math.abs(c.entry-c.stop);if(!(risk>0))return "";
 const sign=c.direction==="LONG"?1:-1;
 const tps=[1,2,3,4].map(r=>c.entry+sign*risk*r);
 return c.symbol+" "+c.direction+" TRADE SETUP\n\nENTRY: "+fmt(c.entry)+"\n\n"+tps.map((v,i)=>"TP"+(i+1)+" ("+(i+1)+"R): "+fmt(v)).join("\n")+"\n\nSL: "+fmt(c.stop)+"\nRISK 1% OR LESS\n\nINVALIDATION CONDITION: "+c.invalidation+".\n\nNOTE: TP levels are calculated R-multiple projections from Entry/SL, not independently detected chart targets. Agent verdict: "+c.verdict+".";

}
function card(c,i){
 const status=c.verdict==="APPROVED"?"<span class='pill long'>RESEARCH PASS</span>":c.verdict==="REJECTED"?"<span class='pill short'>REJECTED</span>":"<span class='pill'>WATCH</span>";
 const poly=c.polyvalent?c.polyvalent.notes.map(x=>"<li>"+esc(x)+"</li>").join(""):"";
 const canBuild=Number.isFinite(+c.entry)&&Number.isFinite(+c.stop)&&+c.entry>0&&+c.stop>0&&c.entry!==c.stop&&(c.direction==="LONG"||c.direction==="SHORT");
 const setup=canBuild?"<button class='primary full agent-view-setup' data-index='"+i+"'>EXTRACT SETUP / COPY</button>":"<p class='micro'>Setup unavailable: valid Entry, direction and Stop are required.</p>";
 return `<article class="gap-card"><div class="gap-card-head"><div><b>${esc(c.symbol)}</b><div class="micro">${esc(c.source)} · ${esc(c.tf||"1h")} · ${esc(c.direction||"—")}</div></div>${status}</div><div class="gap-meta"><div><small>ENTRY / REFERENCE</small><strong>${fmt(c.entry)}</strong></div><div><small>STOP</small><strong>${fmt(c.stop)}</strong></div><div><small>POLYVALENT</small><strong>${c.polyvalent?.score??0}/100</strong></div></div><p><b>SCOUT:</b> ${esc(c.scout)}</p><p><b>ANALYST:</b> ${esc(c.analysis)}</p><p><b>POLYVALENT · MULTI-SCHOOL REVIEW:</b></p><ul class="micro">${poly}</ul><p class="micro">${esc(c.polyvalent?.context||"")}</p><p><b>INVALIDATION:</b> ${esc(c.invalidation)}</p><p><b>SKEPTIC:</b> ${esc(c.skeptic)}</p><p><b>RISK:</b> ${esc(c.risk)}</p>${c.position?'<p><b>MAX POSITION:</b> '+fmt(c.position)+' USDT</p>':''}${setup}<p class="micro">${esc(c.limitations||"")}</p></article>`;
}
function showSetup(c){
 const text=makeSetup(c);if(!text)return;
 $("agentSetupText").textContent=text;$("agentSetupArea").classList.remove("hidden");
 $("agentSetupArea").scrollIntoView({behavior:"smooth",block:"nearest"});
}
async function run(){
 const btn=$("runAgents");if(btn.disabled)return;btn.disabled=true;btn.textContent="AGENTS WORKING…";
 ["scoutStatus","analystStatus","polyvalentStatus","skepticStatus","riskStatus"].forEach(x=>set(x,"RUNNING"));
 $("agentResults").innerHTML="";$("agentSetupArea").classList.add("hidden");
 try{
  const [levels,tickers,info]=await Promise.all([saved(),get("/fapi/v1/ticker/24hr"),get("/fapi/v1/exchangeInfo")]);
  const active=levels.filter(g=>g.status!=="FILLED"&&g.status!=="filled");
  const top=tickers.filter(t=>t.symbol.endsWith("USDT")&&+t.quoteVolume>0).sort((a,b)=>+b.quoteVolume-+a.quoteVolume).slice(0,12);
  const symbols=[...new Set([...active.sort((a,b)=>(b.rankScore||0)-(a.rankScore||0)).slice(0,12).map(g=>g.symbol),...top.map(t=>t.symbol)])].slice(0,18);
  const tmap=new Map(tickers.map(t=>[t.symbol,t])),imap=new Map(info.symbols.map(s=>[s.symbol,s]));
  set("scoutStatus","SCANNING");$("agentSummary").innerHTML="<b>SCOUT:</b> checking turnover, new contracts, saved levels and public order-book depth…";
  const rows=await pool(symbols,3,async symbol=>{
   const ticker=tmap.get(symbol);if(!ticker)return {error:"No ticker"};
   const [k1,k15,k5,depth]=await Promise.all([
    get("/fapi/v1/klines?symbol="+symbol+"&interval=1h&limit=100"),
    get("/fapi/v1/klines?symbol="+symbol+"&interval=15m&limit=100"),
    get("/fapi/v1/klines?symbol="+symbol+"&interval=5m&limit=100"),
    get("/fapi/v1/depth?symbol="+symbol+"&limit=20")
   ]);
   const closes=k1.map(k=>+k[4]),vols=k1.slice(0,-1).map(k=>+k[5]),last=closes.at(-1),avg=vols.reduce((a,b)=>a+b,0)/Math.max(1,vols.length),volRatio=+k1.at(-1)[5]/(avg||1);
   const bid=+depth.bids?.[0]?.[0],ask=+depth.asks?.[0]?.[0],spread=pct(ask,bid),bidUsd=(depth.bids||[]).reduce((s,x)=>s+(+x[0])*(+x[1]),0),askUsd=(depth.asks||[]).reduce((s,x)=>s+(+x[0])*(+x[1]),0),depthUsd=bidUsd+askUsd;
   const ema9=ema(closes.slice(-60),9),ema21=ema(closes.slice(-70),21),direction=last>=ema9&&ema9>=ema21?"LONG":last<=ema9&&ema9<=ema21?"SHORT":"NEUTRAL";
   const sym=imap.get(symbol),ageDays=sym?.onboardDate?Math.floor((Date.now()-sym.onboardDate)/86400000):null;
   const level=active.filter(g=>g.symbol===symbol).map(g=>({...g,dist:pct(last,+g.fillLevel)})).sort((a,b)=>a.dist-b.dist)[0];
   return {symbol,ticker,last,volRatio,spread,depthUsd,direction,ageDays,level,k1,k15,k5};
  });
  set("scoutStatus","DONE");
  let candidates=rows.filter(x=>!x.error).map(x=>{
   const savedLevel=x.level,entry=savedLevel?+savedLevel.fillLevel:x.last;
   const dir=savedLevel?(x.last>entry?"LONG":"SHORT"):x.direction;
   const near=savedLevel&&savedLevel.dist<=1.5,fresh=x.ageDays!==null&&x.ageDays<=14,volume=x.volRatio>=1.8,liquid=+x.ticker.quoteVolume>=10000000&&x.depthUsd>=100000;
   const scout=(volume?"unusual 1h volume "+x.volRatio.toFixed(1)+"×; ":"")+(fresh?"new contract ("+x.ageDays+"d); ":"")+(near?"saved level "+savedLevel.dist.toFixed(2)+"% away; ":"")+(liquid?"turnover/depth pass":"liquidity needs review");
   const sl=savedLevel?(dir==="LONG"?Math.min(+savedLevel.low,+savedLevel.fillLevel)*0.999:+savedLevel.high*1.001):(dir==="LONG"?x.last*0.99:x.last*1.01);
   const invalid=dir==="LONG"?"1h close below "+fmt(savedLevel?savedLevel.low:sl):"1h close above "+fmt(savedLevel?savedLevel.high:sl);
   const aligned=dir!=="NEUTRAL"&&x.direction===dir;
   let score=25+(volume?20:0)+(liquid?20:0)+(near?20:0)+(aligned?15:0);
   const reasons=[];if(x.spread>0.12)reasons.push("wide spread "+x.spread.toFixed(3)+"%");if(x.depthUsd<50000)reasons.push("thin top-20 book");if(+x.ticker.quoteVolume<3000000)reasons.push("low 24h turnover");if(!aligned)reasons.push("1h trend not aligned");if(dir==="NEUTRAL")reasons.push("no directional trend");if(!savedLevel&&!volume)reasons.push("no saved level and no volume trigger");
   return {symbol:x.symbol,source:savedLevel?"SAVED LEVEL PRIORITY":"LIVE MARKET SCOUT",tf:savedLevel?.tf||"1h",direction:dir,entry,stop:sl,score,verdict:"WATCH",scout:scout||"No unusual activity detected",analysis:aligned?"1h EMA trend supports the direction":"Trend confirmation is weak or contradictory",invalidation:invalid,skeptic:reasons.join("; "),limitations:"Public Binance market data only; news catalysts and wallet-link intelligence unavailable; Wyckoff/Elliott/SMC labels are heuristic candle-pattern proxies.",spread:x.spread,depthUsd:x.depthUsd,volRatio:x.volRatio,quoteVolume:+x.ticker.quoteVolume,reasons,k1:x.k1,k15:x.k15,k5:x.k5,level:savedLevel};
  });
  set("analystStatus","REVIEWED");
  set("polyvalentStatus","ANALYSING");
  $("agentSummary").innerHTML="<b>POLYVALENT:</b> cross-checking price action, S/R, EMA, trend/channel, retests, expansion, Elliott momentum, Wyckoff and SMC/ICT proxies against 1h / 15m / 5m candles and saved levels…";
  candidates=candidates.map(c=>{
   const raw=rows.find(x=>x.symbol===c.symbol),p1=analyse(raw.k1,c.direction,c.level),p15=analyse(raw.k15,c.direction,c.level),p5=analyse(raw.k5,c.direction,c.level);
   const avg=Math.round((p1.score*.5+p15.score*.3+p5.score*.2));
   const reasons=c.reasons.slice();
   if(avg<30)reasons.push("weak multi-school confluence");
   if(c.direction==="NEUTRAL")reasons.push("no directional bias for confluence");
   if(p1.trend!==p15.trend&&p15.trend!=="MIXED")reasons.push("1h / 15m trend conflict");
   const poly={score:avg,notes:[...p1.notes.filter((n,i)=>p1.checks[i][1]).slice(0,6), "15m "+p15.score+"/100 · 5m "+p5.score+"/100"],context:p1.context+" · MTF: 1h "+p1.score+"/100, 15m "+p15.score+"/100, 5m "+p5.score+"/100"};
   let total=c.score+Math.round(avg*.25);
   let verdict=total>=88&&reasons.length===0&&avg>=40&&c.direction!=="NEUTRAL"?"APPROVED":total>=58&&reasons.length<=2?"WATCH":"REJECTED";
   return {...c,polyvalent:poly,score:Math.min(100,total),verdict,analysis:c.analysis+" · Polyvalent confluence "+avg+"/100." ,skeptic:reasons.length?reasons.join("; "):"No major public-market red flag found; wallet ownership links cannot be verified."};
  });
  set("polyvalentStatus","DONE");set("skepticStatus","CHALLENGED");set("riskStatus","SIZING");
  const equity=+$("agentEquity").value,riskPct=Math.min(1,Math.max(.1,+$("agentRisk").value||1)),dailyPct=Math.min(5,Math.max(.1,+$("agentDaily").value||2));
  candidates.forEach(c=>{
   if(c.verdict!=="APPROVED"){c.risk="No position: not approved by the full review.";return}
   const stopPct=pct(c.entry,c.stop),riskBudget=equity*riskPct/100,raw=stopPct>0&&equity>0?riskBudget/(stopPct/100):0,dailyCap=equity*dailyPct/100;
   c.position=raw>0?Math.min(raw,equity*5):0;
   if(!equity||!raw){c.verdict="WATCH";c.position=0;c.risk="Enter account equity to calculate a maximum position; setup remains locked."}
   else c.risk="Risk budget "+fmt(riskBudget)+" USDT; daily loss cap "+fmt(dailyCap)+" USDT; size capped by 1% risk and 5× notional ceiling.";
  });
  set("riskStatus","DONE");
  $("agentSummary").innerHTML="<b>Completed:</b> "+candidates.length+" candidates · "+candidates.filter(c=>c.verdict==="APPROVED").length+" pass · "+candidates.filter(c=>c.verdict==="WATCH").length+" watch · "+candidates.filter(c=>c.verdict==="REJECTED").length+" rejected. Sequence: Scout → Analyst → Polyvalent → Skeptic → Risk. No orders sent.";
  $("agentResults").innerHTML=candidates.length?candidates.map(card).join(""):"<div class='card'>No usable live candidates. Check connection or run the level scanner first.</div>";
  $("agentResults").querySelectorAll(".agent-view-setup").forEach(b=>b.addEventListener("click",()=>showSetup(candidates[+b.dataset.index])));
 }catch(e){["scoutStatus","analystStatus","polyvalentStatus","skepticStatus","riskStatus"].forEach(x=>set(x,"ERROR"));$("agentSummary").textContent="Agent run stopped: "+e.message+" · No setup was approved.";console.error(e)}
 finally{btn.disabled=false;btn.textContent="▶ RUN AGENTS"}
}
function init(){
 const tab=document.querySelector('.tab[data-tab="signal"]');if(!tab)return;
 $("runAgents")?.addEventListener("click",run);
 $("copyAgentSetup")?.addEventListener("click",async()=>{const t=$("agentSetupText")?.textContent||"";if(!t)return;try{await navigator.clipboard.writeText(t);$("copyAgentSetup").textContent="COPIED";setTimeout(()=>$("copyAgentSetup").textContent="COPY SETUP",1600)}catch(e){$("copyAgentSetup").textContent="SELECT TEXT TO COPY"}});
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();