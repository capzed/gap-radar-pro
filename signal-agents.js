(()=>{"use strict";
const $=id=>document.getElementById(id),API="https://fapi.binance.com";
const fmt=n=>Number.isFinite(+n)?(+n).toLocaleString("en-US",{maximumFractionDigits:6}):"—";
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const set=(id,v)=>{const e=$(id);if(e)e.textContent=v};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function get(url){const r=await fetch(API+url,{cache:"no-store"});if(!r.ok)throw Error("Binance HTTP "+r.status);return r.json()}
async function saved(){return new Promise((resolve,reject)=>{const req=indexedDB.open("gap-radar-pro-v1",6);req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result;try{const q=db.transaction("records").objectStore("records").get("gaps");q.onsuccess=()=>{resolve(q.result?.value||[]);db.close()};q.onerror=()=>{reject(q.error);db.close()}}catch(e){db.close();reject(e)}}})}
function ema(values,p){const k=2/(p+1);let v=values[0]||0;for(let i=1;i<values.length;i++)v=values[i]*k+v*(1-k);return v}
function pct(a,b){return b?Math.abs(a-b)/b*100:Infinity}
async function pool(items,limit,fn){let i=0,out=[];const workers=Array.from({length:Math.min(limit,items.length)},async()=>{while(i<items.length){const n=i++;try{out[n]=await fn(items[n])}catch(e){out[n]={error:e.message,item:items[n]}}}});await Promise.all(workers);return out}
function card(c){const status=c.verdict==="APPROVED"?"<span class='pill long'>RESEARCH PASS</span>":c.verdict==="REJECTED"?"<span class='pill short'>REJECTED</span>":"<span class='pill'>WATCH</span>";return `<article class="gap-card"><div class="gap-card-head"><div><b>${esc(c.symbol)}</b><div class="micro">${esc(c.source)} · ${esc(c.tf||"1h")} · ${esc(c.direction||"—")}</div></div>${status}</div><div class="gap-meta"><div><small>ENTRY / REFERENCE</small><strong>${fmt(c.entry)}</strong></div><div><small>STOP</small><strong>${fmt(c.stop)}</strong></div><div><small>ANALYST SCORE</small><strong>${c.score}/100</strong></div></div><p><b>SCOUT:</b> ${esc(c.scout)}</p><p><b>ANALYST:</b> ${esc(c.analysis)}</p><p><b>INVALIDATION:</b> ${esc(c.invalidation)}</p><p><b>SKEPTIC:</b> ${esc(c.skeptic)}</p><p><b>RISK:</b> ${esc(c.risk)}</p>${c.position?'<p><b>MAX POSITION:</b> '+fmt(c.position)+' USDT</p>':''}<p class="micro">${esc(c.limitations||"")}</p></article>`}
async function run(){
 const btn=$("runAgents");if(btn.disabled)return;btn.disabled=true;btn.textContent="AGENTS WORKING…";["scoutStatus","analystStatus","skepticStatus","riskStatus"].forEach(x=>set(x,"RUNNING"));$("agentResults").innerHTML="";
 try{
  const [levels,tickers,info]=await Promise.all([saved(),get("/fapi/v1/ticker/24hr"),get("/fapi/v1/exchangeInfo")]);
  const active=levels.filter(g=>g.status!=="FILLED"&&g.status!=="filled");
  const top=tickers.filter(t=>t.symbol.endsWith("USDT")&&+t.quoteVolume>0).sort((a,b)=>+b.quoteVolume-+a.quoteVolume).slice(0,12);
  const symbols=[...new Set([...active.sort((a,b)=>(b.rankScore||0)-(a.rankScore||0)).slice(0,12).map(g=>g.symbol),...top.map(t=>t.symbol)])].slice(0,18);
  const tmap=new Map(tickers.map(t=>[t.symbol,t])), imap=new Map(info.symbols.map(s=>[s.symbol,s]));
  set("scoutStatus","SCANNING");$("agentSummary").innerHTML="<b>SCOUT:</b> checking live 24h turnover, saved-level proximity, newly listed contracts and public order-book depth…";
  const rows=await pool(symbols,3,async symbol=>{
   const ticker=tmap.get(symbol);if(!ticker)return {error:"No ticker"};
   const [klines,depth]=await Promise.all([get("/fapi/v1/klines?symbol="+symbol+"&interval=1h&limit=30"),get("/fapi/v1/depth?symbol="+symbol+"&limit=20")]);
   const closes=klines.map(k=>+k[4]),vols=klines.slice(0,-1).map(k=>+k[5]),last=closes.at(-1),avg=vols.reduce((a,b)=>a+b,0)/Math.max(1,vols.length),volRatio=+klines.at(-1)[5]/(avg||1);
   const bid=+depth.bids?.[0]?.[0],ask=+depth.asks?.[0]?.[0],spread=pct(ask,bid),bidUsd=(depth.bids||[]).reduce((s,x)=>s+(+x[0])*(+x[1]),0),askUsd=(depth.asks||[]).reduce((s,x)=>s+(+x[0])*(+x[1]),0),depthUsd=bidUsd+askUsd;
   const ema9=ema(closes.slice(-20),9),ema21=ema(closes.slice(-25),21),direction=last>=ema9&&ema9>=ema21?"LONG":last<=ema9&&ema9<=ema21?"SHORT":"NEUTRAL";
   const sym=imap.get(symbol),ageDays=sym?.onboardDate?Math.floor((Date.now()-sym.onboardDate)/86400000):null;
   const level=active.filter(g=>g.symbol===symbol).map(g=>({...g,dist:pct(last,+g.fillLevel)})).sort((a,b)=>a.dist-b.dist)[0];
   return {symbol,ticker,last,volRatio,spread,depthUsd,direction,ema9,ema21,ageDays,level};
  });
  set("scoutStatus","DONE");
  const candidates=rows.filter(x=>!x.error).map(x=>{
   const savedLevel=x.level,entry=savedLevel?+savedLevel.fillLevel:x.last;
   const dir=savedLevel?(x.last>entry?"LONG":"SHORT"):x.direction;
   const near=savedLevel&&savedLevel.dist<=1.5;
   const fresh=x.ageDays!==null&&x.ageDays<=14,volume=x.volRatio>=1.8,liquid=+x.ticker.quoteVolume>=10000000&&x.depthUsd>=100000;
   const scout=(volume?"unusual 1h volume "+x.volRatio.toFixed(1)+"×; ":"")+(fresh?"new contract ("+x.ageDays+"d); ":"")+(near?"saved level "+savedLevel.dist.toFixed(2)+"% away; ":"")+(liquid?"turnover/depth pass":"liquidity needs review");
   const sl=savedLevel?(dir==="LONG"?Math.min(+savedLevel.low,+savedLevel.fillLevel)*0.999:+savedLevel.high*1.001):(dir==="LONG"?x.last*0.99:x.last*1.01);
   const invalid=dir==="LONG"?"1h close below "+fmt(savedLevel? savedLevel.low:sl):"1h close above "+fmt(savedLevel?savedLevel.high:sl);
   const aligned=dir!=="NEUTRAL"&&x.direction===dir;
   let score=25+(volume?20:0)+(liquid?20:0)+(near?20:0)+(aligned?15:0);
   const reasons=[];if(x.spread>0.12)reasons.push("wide spread "+x.spread.toFixed(3)+"%");if(x.depthUsd<50000)reasons.push("thin top-20 book");if(+x.ticker.quoteVolume<3000000)reasons.push("low 24h turnover");if(!aligned)reasons.push("1h trend not aligned");if(dir==="NEUTRAL")reasons.push("no directional trend");if(!savedLevel&&!volume)reasons.push("no saved level and no volume trigger");
   const verdict=score>=70&&reasons.length===0&&dir!=="NEUTRAL"?"APPROVED":score>=45&&reasons.length<=1?"WATCH":"REJECTED";
   return {symbol:x.symbol,source:savedLevel?"SAVED LEVEL PRIORITY":"LIVE MARKET SCOUT",tf:savedLevel?.tf||"1h",direction:dir,entry,stop:sl,score,verdict,scout:scout||"No unusual activity detected",analysis:aligned?"1h EMA9/EMA21 trend supports the direction": "Trend confirmation is weak or contradictory",invalidation:invalid,skeptic:reasons.length?reasons.join("; "):"No major public-market red flag found; on-chain wallet links not verifiable",limitations:"Catalyst/news feed unavailable · connected-wallet analysis unavailable · delta unavailable · depth is a snapshot",spread:x.spread,depthUsd:x.depthUsd,volRatio:x.volRatio,quoteVolume:+x.ticker.quoteVolume};
  }).sort((a,b)=>((b.verdict==="APPROVED")-(a.verdict==="APPROVED"))||b.score-a.score);
  set("analystStatus","REVIEWED");set("skepticStatus","CHALLENGED");set("riskStatus","SIZING");
  const equity=+$("agentEquity").value,riskPct=Math.min(1,Math.max(.1,+$("agentRisk").value||1)),dailyPct=Math.min(5,Math.max(.1,+$("agentDaily").value||2));
  candidates.forEach(c=>{
   if(c.verdict!=="APPROVED"){c.risk="No position: not approved by the full review.";return}
   const stopPct=pct(c.entry,c.stop),riskBudget=equity*riskPct/100,raw=stopPct>0&&equity>0?riskBudget/(stopPct/100):0;
   const dailyCap=equity*dailyPct/100;
   c.position=raw>0?Math.min(raw,equity*5):0;
   if(!equity||!raw){c.verdict="WATCH";c.position=0;c.risk="Enter account equity to calculate a defensible maximum position; trade remains blocked."}
   else c.risk="Risk budget "+fmt(riskBudget)+" USDT; daily loss cap "+fmt(dailyCap)+" USDT; size capped by 1% risk and 5× notional ceiling.";
  });
  set("riskStatus","DONE");
  $("agentSummary").innerHTML="<b>Completed:</b> "+candidates.length+" candidates · "+candidates.filter(c=>c.verdict==="APPROVED").length+" pass · "+candidates.filter(c=>c.verdict==="WATCH").length+" watch · "+candidates.filter(c=>c.verdict==="REJECTED").length+" rejected. Saved levels are checked first. No orders were sent.";
  $("agentResults").innerHTML=candidates.length?candidates.map(card).join(""):"<div class='card'>No usable live candidates. Check connection or run the level scanner first.</div>";
 }catch(e){["scoutStatus","analystStatus","skepticStatus","riskStatus"].forEach(x=>set(x,"ERROR"));$("agentSummary").textContent="Agent run stopped: "+e.message+" · No setup was approved.";console.error(e)}
 finally{btn.disabled=false;btn.textContent="▶ RUN AGENTS"}
}
function init(){const tab=document.querySelector('.tab[data-tab="signal"]');if(!tab)return;tab.addEventListener("click",()=>{});$("runAgents")?.addEventListener("click",run)}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();