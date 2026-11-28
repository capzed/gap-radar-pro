(() => {
"use strict";
const TF=["1M","1w","1d","4h","1h","15m","5m","3m","1m"], API="https://fapi.binance.com", VISION_API_URL="https://YOUR-WORKER-SUBDOMAIN.workers.dev", $=id=>document.getElementById(id);
const STAGES=[{tf:"1M",count:50},{tf:"1w",count:50},{tf:"1d",count:50},{tf:"4h",count:50},{tf:"1h",count:50},{tf:"15m",count:50},{tf:"5m",count:50},{tf:"3m",count:20},{tf:"1m",count:20}];
const STABLE=new Set(["USDT","USDC","BUSD","FDUSD","TUSD","USDP","DAI","USDE","UST","USTC","USDS","EUR","TRY","BRL","GBP","AUD"]);
let db, dbReady, markets=[], running=false, stop=false, sourceImage=null, png=null, apiQueue=Promise.resolve(), lastApiStart=0;
const state={gaps:[],history:[],opportunities:[]};
const say=s=>{const t=$("toast");t.textContent=s;t.classList.add("show");setTimeout(()=>t.classList.remove("show"),2500)};
function openDB(){return new Promise((ok,no)=>{let settled=false;const timer=setTimeout(()=>{if(!settled){settled=true;no(Error("LOCAL DATABASE TIMEOUT — close other LeveL Radar tabs, then reload"))}},12000);let r=indexedDB.open("gap-radar-pro-v1",6);r.onupgradeneeded=e=>{let tx=e.target.transaction;let s=r.result.objectStoreNames.contains("records")?tx.objectStore("records"):r.result.createObjectStore("records",{keyPath:"key"});let q=s.openCursor();q.onsuccess=()=>{let cur=q.result;if(cur){if(["gaps"].includes(cur.key)||["cursor:","previous:","backfillDone:","recent:","sync:","dailyCheckpoint:"].some(p=>String(cur.key).startsWith(p)))cur.delete();cur.continue()}else s.put({key:"schemaVersion",value:6})};q.onerror=()=>{try{tx.abort()}catch(_){}}};r.onblocked=()=>{if(!settled){settled=true;clearTimeout(timer);no(Error("DATABASE BLOCKED — close every old LeveL Radar tab and reload"))}};r.onsuccess=()=>{if(settled){r.result.close();return}settled=true;clearTimeout(timer);db=r.result;db.onversionchange=()=>db.close();ok()};r.onerror=()=>{if(!settled){settled=true;clearTimeout(timer);no(r.error||Error("IndexedDB open failed"))}}})}
function get(k){return new Promise(ok=>{let r=db.transaction("records").objectStore("records").get(k);r.onsuccess=()=>ok(r.result&&r.result.value)})}
function put(k,v){return new Promise((ok,no)=>{let t=db.transaction("records","readwrite");t.objectStore("records").put({key:k,value:v});t.oncomplete=ok;t.onerror=()=>no(t.error)})}
const fmt=n=>Number(n).toLocaleString("en-US",{maximumFractionDigits:8});
const esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
async function api(url){
 const path=url.replace("https://fapi.binance.com","");
 const hosts=["https://fapi.binance.com","https://fapi1.binance.com","https://fapi2.binance.com","https://fapi3.binance.com"];
 const run=async()=>{
  let networkErrors=[];
  for(const host of hosts){
   for(let attempt=0;attempt<4;attempt++){
    const wait=Math.max(0,500-(Date.now()-lastApiStart));
    if(wait)await new Promise(r=>setTimeout(r,wait));
    lastApiStart=Date.now();
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),10000);
    try{
     const response=await fetch(host+path,{signal:controller.signal,cache:"no-store"});
     clearTimeout(timer);
     if(response.status===429||response.status===418){
      const retryAfter=Number(response.headers.get("Retry-After"))*1000;
      const backoff=Math.min(30000,Math.max(retryAfter||0,2000*Math.pow(2,attempt)));
      $("progressTitle").textContent="BINANCE RATE LIMIT · WAITING";
      $("progressDetail").textContent="HTTP "+response.status+" · automatic cooldown "+Math.ceil(backoff/1000)+"s · request queue protected";
      await new Promise(r=>setTimeout(r,backoff));
      if(attempt===3)throw Error("BINANCE RATE LIMIT — HTTP "+response.status+" after 4 attempts. Wait a minute, then retry.");
      continue;
     }
     if(!response.ok)throw Error("HTTP "+response.status);
     return await response.json();
    }catch(e){
     clearTimeout(timer);
     if(String(e.message).includes("BINANCE RATE LIMIT"))throw e;
     if(String(e.message).startsWith("HTTP "))throw e;
     networkErrors.push(host+" "+(e.name==="AbortError"?"timeout":e.message));
     break;
    }
   }
  }
  throw Error("BINANCE CONNECTION FAILED — "+networkErrors.join(" | "));
 };
 const task=apiQueue.then(run,run);
 apiQueue=task.catch(()=>{});
 return task;
}
async function loadMarkets(){$("marketStat").textContent="…";$("progressTitle").textContent="CONNECTING TO BINANCE";$("progressDetail").textContent="Step 1/2 · Loading exchange contracts and 24h volumes";$("progressWrap").classList.remove("hidden");const task=Promise.all([api(API+"/fapi/v1/exchangeInfo"),api(API+"/fapi/v1/ticker/24hr")]);let a=await Promise.race([task,new Promise((_,reject)=>setTimeout(()=>reject(Error("BINANCE MARKET LOAD TIMEOUT — API access may be blocked by your network")) ,22000))]);if(!Array.isArray(a[0].symbols)||!Array.isArray(a[1]))throw Error("Unexpected Binance market response");let tv=new Map(a[1].map(x=>[x.symbol,+x.quoteVolume]));markets=a[0].symbols.filter(s=>s.contractType==="PERPETUAL"&&s.quoteAsset==="USDT"&&s.status==="TRADING"&&!STABLE.has(s.baseAsset)).map(s=>({symbol:s.symbol,volume:tv.get(s.symbol)||0})).sort((x,y)=>y.volume-x.volume).slice(0,50);$("marketStat").textContent=markets.length;if(!markets.length)throw Error("Binance returned no USDT perpetual markets")}
function gapStatus(g,ks){const structural=g.gapDirection||g.direction;for(let k of ks){if(+k[0]<=g.createdAt)continue;let lo=+k[3],hi=+k[2];if(structural==="SHORT"&&lo<=g.fillLevel)return"FILLED";if(structural==="LONG"&&hi>=g.fillLevel)return"FILLED"}return"ACTIVE"}
function applyLivePrice(g,price){if(!Number.isFinite(price)||price<=0)return;g.lastPrice=price;g.direction=price>g.fillLevel?"LONG":"SHORT";const d=price>g.high?price-g.high:price<g.low?g.low-price:0;g.distancePct=d/price*100}
function applySymbolPrice(symbol,tf,price){state.gaps.filter(g=>g.symbol===symbol&&(!tf||g.tf===tf)).forEach(g=>applyLivePrice(g,price))}
function detect(symbol,tf,ks){let out=[];for(let i=1;i<ks.length;i++){let prevClose=+ks[i-1][4],b=ks[i],o=+b[1],lo=0,hi=0,dir="";if(o>prevClose){dir="SHORT";lo=prevClose;hi=o}else if(o<prevClose){dir="LONG";lo=o;hi=prevClose}else continue;let stillOpen=true;for(let j=i;j<ks.length;j++){if(dir==="SHORT"&&+ks[j][3]<=prevClose){stillOpen=false;break}if(dir==="LONG"&&+ks[j][2]>=prevClose){stillOpen=false;break}}if(!stillOpen)continue;let size=Math.abs(o-prevClose)/prevClose*100,last=+ks[ks.length-1][4],dist=last>hi?last-hi:last<lo?lo-last:0,dp=dist/last*100,cl=ks.slice(-21,-1).map(k=>+k[4]),mean=cl.reduce((x,y)=>x+y,0)/Math.max(1,cl.length),vol=+ks[ks.length-1][5],av=ks.slice(-21,-1).reduce((x,k)=>x+(+k[5]),0)/Math.max(1,cl.length),tech=Math.min(100,Math.round(35+Math.min(1,size/.15)*20+((dir==="LONG"?last>=mean:last<=mean)?20:0)+(vol>av*1.15?10:0)+(["4h","1d","1w","1M"].includes(tf)?10:0))),prox=Math.max(0,Math.min(100,Math.round(100-dp*160))),id=[symbol,tf,b[0],dir].join("_");out.push({id,symbol,tf,direction:last>prevClose?"LONG":"SHORT",gapDirection:dir,low:lo,high:hi,fillLevel:prevClose,createdAt:+b[0],sizePct:size,lastPrice:last,distancePct:dp,technicalScore:tech,proximityScore:prox,rankScore:Math.round(tech*.6+prox*.4),status:"ACTIVE"})}return out}
function progress(n,total,detail){$("progressWrap").classList.remove("hidden");$("progressPct").textContent=Math.round(n/total*100)+"%";$("progressBar").style.width=(n/total*100)+"%";$("progressDetail").textContent=detail}
function intervalMs(tf){const m=tf.match(/^(\d+)([mhdw])$/);if(!m)return 60000;const n=+m[1],u=m[2];return n*(u==="m"?60000:u==="h"?3600000:u==="d"?86400000:604800000)}
async function fetchKlinePage(symbol,tf,startTime){let url=API+"/fapi/v1/klines?symbol="+symbol+"&interval="+tf+"&limit=1500&startTime="+startTime;for(let attempt=0;attempt<5;attempt++){try{return await api(url)}catch(e){if(String(e.message).includes("BINANCE RATE LIMIT")||(!String(e.message).includes("429")&&!String(e.message).includes("418")))throw e;await new Promise(r=>setTimeout(r,1500*(attempt+1)))}}throw Error("Binance rate limit — retry scan later")}
async function fetchLatestPage(symbol,tf){let url=API+"/fapi/v1/klines?symbol="+symbol+"&interval="+tf+"&limit=1500";for(let attempt=0;attempt<5;attempt++){try{return await api(url)}catch(e){if(String(e.message).includes("BINANCE RATE LIMIT")||(!String(e.message).includes("429")&&!String(e.message).includes("418")))throw e;await new Promise(r=>setTimeout(r,1500*(attempt+1)))}}throw Error("Binance rate limit — retry scan later")}
async function scan(){
 if(running)return;
 running=true;stop=false;$("scanBtn").disabled=true;$("scanBtn").textContent="SCANNING…";$("progressWrap").classList.remove("hidden");$("progressTitle").textContent="STARTING SCAN";$("progressDetail").textContent="Step 0/3 · Waiting for local database";$("progressPct").textContent="0%";$("progressBar").style.width="0%";
 try{
  if(!db&&dbReady){$("progressDetail").textContent="Step 1/3 · Opening local database";await dbReady;}
  if(!db)throw Error("Local database is not ready. Reload the app.");
  await loadMarkets();
  let stageIndex=await get("sync:stageIndex");
  if(stageIndex===undefined||stageIndex===null)stageIndex=0;
  let mode=await get("sync:mode")||"initial";
  let completed=0,added=0,removed=0,errors=0;
  const saveGap=g=>{const old=state.gaps.find(x=>x.id===g.id);if(!old){state.gaps.push(g);added++}else Object.assign(old,g)};
  const applyCandlePage=(symbol,tf,page)=>{
   if(!page.length)return;
   const before=state.gaps.length;
   state.gaps=state.gaps.filter(g=>{
    if(g.symbol!==symbol||g.tf!==tf||g.status==="FILLED")return true;
    if(gapStatus(g,page)==="FILLED"){removed++;return false}
    return true;
   });
   if(state.gaps.length!==before)state.opportunities=state.opportunities.filter(g=>state.gaps.some(x=>x.id===g.id));
  };
  if(mode==="initial"&&stageIndex<STAGES.length){
   const stage=STAGES[stageIndex],stageMarkets=markets.slice(0,stage.count);
   $("progressTitle").textContent="HISTORICAL SYNC · "+stage.tf.toUpperCase();
   $("progressDetail").textContent="Stage "+(stageIndex+1)+"/9 · Top "+stage.count+" · chronological archive";
   let index=0;
   const worker=async()=>{
    while(!stop){
     const m=stageMarkets[index++];if(!m)return;
     const key="backfillDone:"+m.symbol+":"+stage.tf;
     try{
      const done=await get(key);
      if(!done){
       let cursor=await get("cursor:"+m.symbol+":"+stage.tf);
       if(cursor===undefined||cursor===null)cursor=0;
       const page=await fetchKlinePage(m.symbol,stage.tf,cursor);
       if(page.length){
        const previous=await get("previous:"+m.symbol+":"+stage.tf);
        const candles=previous?[previous,...page]:page;
        for(const g of detect(m.symbol,stage.tf,candles))saveGap(g);
        applyCandlePage(m.symbol,stage.tf,page);
        const last=page[page.length-1];
        await put("previous:"+m.symbol+":"+stage.tf,last);
        await put("cursor:"+m.symbol+":"+stage.tf,+last[0]+1);
        if(page.length<1500)await put(key,true);
       }else await put(key,true);
      }
     }catch(e){errors++;console.warn("Historical stage",stage.tf,m.symbol,e)}
     completed++;progress(completed,stageMarkets.length,"STAGE "+(stageIndex+1)+"/9 · "+stage.tf+" · "+m.symbol+" · "+completed+"/"+stageMarkets.length);
    }
   };
   await Promise.all(Array.from({length:4},worker));
   const flags=await Promise.all(stageMarkets.map(m=>get("backfillDone:"+m.symbol+":"+stage.tf)));
   const stageDone=flags.every(Boolean);
   if(stageDone){stageIndex++;await put("sync:stageIndex",stageIndex);if(stageIndex>=STAGES.length){mode="daily";await put("sync:mode","daily")}}
   await put("gaps",state.gaps);
   await refreshLiveDistances();
   state.opportunities=state.gaps.filter(g=>g.status!=="FILLED").sort((a,b)=>b.rankScore-a.rankScore).slice(0,50);
   render();await put("lastScan",Date.now());$("lastScan").textContent=new Date().toLocaleTimeString();
   if(stageDone)say("Stage "+stage.tf+" completed · "+(stageIndex<STAGES.length?"Next: "+STAGES[stageIndex].tf:"Initial archive complete. Next scans update the last 24 hours.")+(removed?" · "+removed+" levels removed":""));
   else say("Stage "+stage.tf+" batch saved · Press SCAN to continue historical pages"+(errors?" · "+errors+" errors":""));
   return;
  }
  if(mode==="daily"||stageIndex>=STAGES.length){
   mode="daily";await put("sync:mode","daily");
   $("progressTitle").textContent="DAILY UPDATE · LAST 24 HOURS";
   $("progressDetail").textContent="Refreshing each market/timeframe from its last checkpoint minus 24 hours";
   const work=[];
   for(const stage of STAGES){
    for(const m of markets.slice(0,stage.count))work.push({symbol:m.symbol,tf:stage.tf});
   }
   let index=0;
   const worker=async()=>{
    while(!stop){
     const w=work[index++];if(!w)return;
     try{
      const checkpoint=await get("dailyCheckpoint:"+w.symbol+":"+w.tf);
      const start=checkpoint?Math.max(0,checkpoint-86400000):Math.max(0,Date.now()-86400000);
      const page=await fetchKlinePage(w.symbol,w.tf,start);
      if(page.length){
       for(const g of detect(w.symbol,w.tf,page))saveGap(g);
       applyCandlePage(w.symbol,w.tf,page);
      }
      await put("dailyCheckpoint:"+w.symbol+":"+w.tf,Date.now());
     }catch(e){errors++;console.warn("Daily update",w,e)}
     completed++;progress(completed,work.length,"DAILY · "+w.symbol+" · "+w.tf+" · "+completed+"/"+work.length);
    }
   };
   await Promise.all(Array.from({length:4},worker));
   await put("gaps",state.gaps);
   await refreshLiveDistances();
   state.opportunities=state.gaps.filter(g=>g.status!=="FILLED").sort((a,b)=>b.rankScore-a.rankScore).slice(0,50);
   render();await put("lastScan",Date.now());$("lastScan").textContent=new Date().toLocaleTimeString();
   say("Daily update complete · "+added+" new levels · "+removed+" removed"+(errors?" · "+errors+" errors":"")+(stop?" · stopped":""));
   return;
  }
 }catch(e){
  console.error("Scan failed",e);
  $("progressWrap").classList.remove("hidden");
  $("progressTitle").textContent="SCAN PAUSED · CONNECTION ERROR";
  $("progressDetail").textContent=e.message;
  $("progressPct").textContent="—";
  $("progressBar").style.width="0%";
  say("Scan error: "+e.message);
 }
 finally{running=false;$("scanBtn").disabled=false;$("scanBtn").textContent="▶ SCAN"}
}
async function specialScan(){
 if(running)return;
 let raw=$("specialSymbol").value.trim().toUpperCase().replace(/[^A-Z0-9]/g,"");
 if(!raw){say("Enter a coin symbol, for example ADA");$("specialSymbol").focus();return}
 const symbol=raw.endsWith("USDT")?raw:raw+"USDT";
 running=true;stop=false;$("scanBtn").disabled=true;$("specialScanBtn").disabled=true;$("specialScanBtn").textContent="ANALYZING…";
 $("progressWrap").classList.remove("hidden");$("progressTitle").textContent="SPÉCIAL SCAN · "+symbol;$("progressPct").textContent="0%";$("progressBar").style.width="0%";
 try{
  if(!db&&dbReady)await dbReady;if(!db)throw Error("Local database is not ready. Reload the app.");
  $("progressDetail").textContent="Verifying Binance USDⓈ-M perpetual contract";
  const info=await api(API+"/fapi/v1/exchangeInfo");
  const contract=info.symbols.find(x=>x.symbol===symbol&&x.contractType==="PERPETUAL"&&x.quoteAsset==="USDT"&&x.status==="TRADING");
  if(!contract)throw Error(symbol+" is not an active Binance USDT perpetual contract");
  let added=0,removed=0,done=0,found=[];
  for(const tf of TF){
   if(stop)break;
   $("progressDetail").textContent="Analyzing "+symbol+" · "+tf+" · "+(done+1)+"/"+TF.length;
   const page=await fetchLatestPage(symbol,tf);
   if(page.length){
    const levels=detect(symbol,tf,page);
    for(const g of levels){const old=state.gaps.find(x=>x.id===g.id);if(old)Object.assign(old,g);else{state.gaps.push(g);added++}found.push(g)}
    const before=state.gaps.length;
    state.gaps=state.gaps.filter(g=>{if(g.symbol!==symbol||g.tf!==tf||g.status==="FILLED")return true;if(gapStatus(g,page)==="FILLED"){removed++;return false}return true});
    const price=+page[page.length-1][4];applySymbolPrice(symbol,tf,price);
   }
   done++;progress(done,TF.length,"SPECIAL · "+symbol+" · "+tf+" · "+done+"/"+TF.length);
  }
  await put("gaps",state.gaps);
  await refreshLiveDistances();
  state.opportunities=state.gaps.filter(g=>g.status!=="FILLED"&&g.symbol===symbol).sort((a,b)=>b.rankScore-a.rankScore);
  $("searchFilter").value=symbol.replace(/USDT$/,"");$("directionFilter").value="ALL";$("tfFilter").value="ALL";
  tab("radar");render();
  say("Special scan complete · "+symbol+" · "+state.opportunities.length+" active levels · "+added+" new · "+removed+" removed"+(stop?" · stopped":""));
 }catch(e){$("progressTitle").textContent="SPÉCIAL SCAN · ERROR";$("progressDetail").textContent=e.message;say(e.message)}
 finally{running=false;$("scanBtn").disabled=false;$("specialScanBtn").disabled=false;$("specialScanBtn").textContent="✦ SPÉCIAL SCAN"}
}
async function refreshLiveDistances(){
 try{
  const tickers=await api(API+"/fapi/v1/ticker/price"),prices=new Map(tickers.map(x=>[x.symbol,+x.price]));
  let updated=0;
  state.gaps.forEach(g=>{const p=prices.get(g.symbol);if(!p)return;applyLivePrice(g,p);updated++});
  await put("gaps",state.gaps);renderGaps();say("Live prices refreshed · "+updated+" levels updated");
 }catch(e){say("Price refresh failed: "+e.message)}
}
async function readAllRecords(){return new Promise((ok,no)=>{const req=db.transaction("records").objectStore("records").getAll();req.onsuccess=()=>ok(req.result||[]);req.onerror=()=>no(req.error||Error("Could not read local database"))})}
async function restoreLocalSnapshotIfNeeded(){const backup=await get("databaseBackup");if(!backup||!Array.isArray(backup.records))return false;const current=await readAllRecords();const hasLevels=current.some(r=>r.key==="gaps");if(hasLevels)return false;for(const record of backup.records){if(record&&typeof record.key==="string")await put(record.key,record.value)}return true}
async function saveDatabase(){
 if(!db&&dbReady)await dbReady;if(!db)throw Error("Local database is not ready");
 if(running){stop=true;$("saveDatabase").textContent="WAITING…";while(running)await new Promise(resolve=>setTimeout(resolve,150))}
 $("saveDatabase").disabled=true;$("saveDatabase").textContent="SAVING…";
 try{
  await put("gaps",state.gaps);await put("history",state.history);
  const records=(await readAllRecords()).filter(r=>r.key!=="databaseBackup");
  const backup={format:"GAP_RADAR_PRO_DATABASE",version:1,savedAt:new Date().toISOString(),records};
  await put("databaseBackup",backup);
  await put("lastSaved",Date.now());
  const blob=new Blob([JSON.stringify(backup)],{type:"application/json"});
  const url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download="gap-radar-pro-database-backup.json";a.click();
  setTimeout(()=>URL.revokeObjectURL(url),3000);
  $("connection").innerHTML="<i></i> DATABASE SAVED";
  say("Database saved · "+state.gaps.length+" levels · scan progress secured · backup downloaded");
 }finally{$("saveDatabase").disabled=false;$("saveDatabase").textContent="SAVE";if(running===false&&stop){$("scanBtn").textContent="▶ SCAN"}}
}
function exportLevelsBackup(){const backup={format:"GAP_RADAR_PRO_LEVELS",version:1,exportedAt:new Date().toISOString(),levels:state.gaps};const blob=new Blob([JSON.stringify(backup,null,2)],{type:"application/json"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="gap-radar-levels-backup.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);say("Backup exported · "+state.gaps.length+" levels")}
async function importLevelsBackup(file){const raw=await file.text();let data;try{data=JSON.parse(raw)}catch(_){throw Error("Invalid JSON file")}const incoming=Array.isArray(data)?data:(data&&Array.isArray(data.levels)?data.levels:null);if(!incoming)throw Error("No levels array found in this backup");const valid=incoming.filter(g=>g&&typeof g==="object"&&typeof g.id==="string"&&typeof g.symbol==="string"&&TF.includes(g.tf)&&["LONG","SHORT"].includes(g.direction)&&Number.isFinite(Number(g.low))&&Number.isFinite(Number(g.high))&&Number.isFinite(Number(g.fillLevel))&&Number.isFinite(Number(g.createdAt)));if(!valid.length)throw Error("No valid LeveL Radar levels found");const merged=new Map(state.gaps.filter(g=>g&&g.id).map(g=>[g.id,g]));let added=0,updated=0;for(const item of valid){const old=merged.has(item.id);merged.set(item.id,{...item,low:Number(item.low),high:Number(item.high),fillLevel:Number(item.fillLevel),createdAt:Number(item.createdAt),status:item.status||"ACTIVE"});if(old)updated++;else added++}state.gaps=Array.from(merged.values());await put("gaps",state.gaps);render();say("Import complete · "+added+" added · "+updated+" updated · "+state.gaps.length+" total levels")}
async function getRecentMarker(symbol,tf){const t=await get("recent:"+symbol+":"+tf);return !!t&&Date.now()-t<60*60*1000}


const tfPriority={"1M":8,"1w":7,"1d":6,"4h":5,"1h":5,"15m":4,"5m":3,"3m":2,"1m":1};
let topCandidates=[],selectedTop=null,topRiskMode="safe";
function ema(values,period){if(!values.length)return 0;let k=2/(period+1),v=values[0];for(let i=1;i<values.length;i++)v=values[i]*k+v*(1-k);return v}
function rsiValue(closes){if(closes.length<16)return 50;let gains=0,losses=0;for(let i=closes.length-14;i<closes.length;i++){let d=closes[i]-closes[i-1];if(d>0)gains+=d;else losses-=d}let rs=(gains/14)/Math.max(losses/14,1e-12);return 100-100/(1+rs)}
function analyzeCandles(ks,dir){
 const c=ks.map(k=>+k[4]),last=ks[ks.length-1],prev=ks[ks.length-2],vol=ks.map(k=>+k[5]),buy=ks.map(k=>Number(k[9]||0));
 const e9=ema(c.slice(-40),9),e21=ema(c.slice(-60),21),trend=e9>e21?1:e9<e21?-1:0;
 const channel=ks.slice(-20),hi=Math.max(...channel.map(k=>+k[2])),lo=Math.min(...channel.map(k=>+k[3])),pos=(+last[4]-lo)/Math.max(hi-lo,1e-12);
 const rsi=rsiValue(c),rsiPrev=rsiValue(c.slice(0,-1)),mom=(c[c.length-1]-c[Math.max(0,c.length-4)])/Math.max(c[Math.max(0,c.length-4)],1e-12)*100;
 const avgVol=vol.slice(-21,-1).reduce((a,b)=>a+b,0)/Math.max(1,vol.slice(-21,-1).length),volRatio=+last[5]/Math.max(avgVol,1e-12);
 const delta=buy.length&&+last[5]>0?(2*Number(last[9]||0)-Number(last[5]))/Number(last[5]):0;
 const candleRange=Math.max(1e-12,+last[2]- +last[3]),lowerWick=Math.min(+last[1],+last[4])- +last[3],upperWick=+last[2]-Math.max(+last[1],+last[4]);
 const rejection=dir==="LONG"?lowerWick/candleRange:upperWick/candleRange;
 const sign=dir==="LONG"?1:-1;
 let score=50,trendScore=trend*sign,channelScore=(pos-.5)*2*sign;
 score+=trendScore*13+channelScore*9;
 if((dir==="LONG"&&rsi<42&&rsi>rsiPrev)||(dir==="SHORT"&&rsi>58&&rsi<rsiPrev))score+=12;
 if((dir==="LONG"&&delta>0.08)||(dir==="SHORT"&&delta<-.08))score+=10;
 if(volRatio>1.25&&((dir==="LONG"&&+last[4]>+last[1])||(dir==="SHORT"&&+last[4]<+last[1])))score+=7;
 if(rejection>.35)score+=Math.min(8,rejection*10);
 if(mom*sign>0)score+=7;else score-=5;
 score=Math.max(0,Math.min(100,Math.round(score)));
 return {score,trend:trendScore>0?"UP":trendScore<0?"DOWN":"FLAT",rsi:+rsi.toFixed(1),delta:+(delta*100).toFixed(1),volume:+volRatio.toFixed(2),momentum:+mom.toFixed(3),channel:channelScore>0?"BULL":"BEAR",rejection:+rejection.toFixed(2)};
}
async function getAnalysis(symbol,tf,dir){
 const key="analysis:"+symbol+":"+tf,cached=await get(key);
 if(cached&&Date.now()-cached.at<5*60*1000)return cached.value;
 const ks=await api(API+"/fapi/v1/klines?symbol="+symbol+"&interval="+tf+"&limit=100");
 if(!Array.isArray(ks)||ks.length<25)throw Error("Insufficient "+tf+" candles for "+symbol);
 const value=analyzeCandles(ks,dir);value.price=+ks[ks.length-1][4];await put(key,{at:Date.now(),value});return value;
}
function setupPrice(value){return Number(value).toPrecision(12).replace(/(?:\.0+|(?:(\.\d*?)0+))$/,"$1").replace(/\.$/,"")}
function topSetupText(c,mode){
 const entry=Number(c.entry),dir=c.direction,levels=mode==="safe"?[.3,.5,1,2]:[.6,1,2,4],slPct=mode==="safe"?1:2;
 const price=p=>setupPrice(entry*(1+(dir==="LONG"?1:-1)*p/100));
 const sl=price(-slPct),tps=levels.map(price);
 return {symbol:c.symbol,dir,entry,sl,tps,slPct,levels,mode,text:c.symbol+" "+dir+" TRADE SETUP\n\nENTRY: "+setupPrice(entry)+"\n\n"+tps.map((p,i)=>"TP"+(i+1)+": "+p).join("\n")+"\n\nSL: "+sl+"\n\nINVALIDATION CONDITION: Invalid if hits TP3 before entry."};
}
function previewTopLevel(index){
 selectedTop=topCandidates[index];if(!selectedTop)return;
 const s=topSetupText(selectedTop,topRiskMode),el=$("topPreview");
 el.classList.remove("hidden");
 el.innerHTML="<div class='section-head'><div><h2>SETUP PREVIEW · "+esc(s.symbol)+" "+s.dir+"</h2><p>ENTRY is the exact saved level (reference price) · live 5m price is used only for direction and analysis.</p></div><div class='button-row'><button id='safeRisk' class='"+(topRiskMode==="safe"?"primary":"secondary")+"'>SL -1% / TP4 +2%</button><button id='wideRisk' class='"+(topRiskMode==="wide"?"primary":"secondary")+"'>SL -2% / TP4 +4%</button></div></div><pre class='top-setup-text'>"+esc(s.text)+"</pre><button id='copyTopSetup' class='primary full'>COPY SETUP</button>";
 $("safeRisk").addEventListener("click",()=>{topRiskMode="safe";previewTopLevel(topCandidates.indexOf(selectedTop))});
 $("wideRisk").addEventListener("click",()=>{topRiskMode="wide";previewTopLevel(topCandidates.indexOf(selectedTop))});
 $("copyTopSetup").addEventListener("click",async()=>{try{await navigator.clipboard.writeText(s.text);say("Setup copied")}catch(e){say("Clipboard unavailable — select and copy the setup")}});
}
async function findTopLevels(){
 if(running)return;if(!db&&dbReady)await dbReady;if(!db){say("Local database is not ready");return}
 const storedLevels=await get("gaps");if(Array.isArray(storedLevels))state.gaps=storedLevels;const pool=state.gaps.filter(g=>g&&g.status!=="FILLED"&&g.symbol&&Number.isFinite(Number(g.fillLevel))&&Number(g.fillLevel)>0);
 if(!pool.length){say("No active saved levels. Run SCAN first.");return}
 const tfWeight={"1M":1,"1w":2,"1d":3,"4h":5,"1h":8,"15m":7,"5m":6,"3m":3,"1m":2};
 const chosen=pool.slice().sort((a,b)=>(tfWeight[b.tf]||0)-(tfWeight[a.tf]||0)||(b.technicalScore||0)-(a.technicalScore||0)).slice(0,50);
 const symbols=[...new Set(chosen.map(g=>g.symbol))];let done=0,errors=0,analyses=new Map();
 $("topLevelsBtn").disabled=true;$("topLevelsBtn").textContent="ANALYZING SAVED LEVELS…";
 $("progressWrap").classList.remove("hidden");$("progressTitle").textContent="TOP LEVELS · TECHNICAL ANALYSIS";$("progressPct").textContent="0%";
 try{
  for(const symbol of symbols){
   if(!analyses.has(symbol)){
    const levels=chosen.filter(g=>g.symbol===symbol),dir=levels[0].direction;
    try{
     const parts=await Promise.all(["1h","15m","5m"].map(tf=>getAnalysis(symbol,tf,"LONG")));
     analyses.set(symbol,{h1:parts[0],m15:parts[1],m5:parts[2]});
    }catch(e){errors++;console.warn("Top level analysis",symbol,e)}
   }
   done++;progress(done,symbols.length,"Analyzing "+symbol+" · "+done+"/"+symbols.length+" symbols · 1h / 15m / 5m");
  }
  topCandidates=chosen.map(g=>{
   const a=analyses.get(g.symbol);if(!a)return null;
   const price=a.m5.price,dir=price>g.fillLevel?"LONG":"SHORT";
   const h1=analyzeCandlesForDirection(a.h1,dir),m15=analyzeCandlesForDirection(a.m15,dir),m5=analyzeCandlesForDirection(a.m5,dir);
   const multi=Math.round(h1.score*.4+m15.score*.35+m5.score*.25);
   const dist=Math.abs(price-g.fillLevel)/Math.max(price,1e-12)*100;
   const tf=tfWeight[g.tf]||0,tfScore=Math.min(100,tf*12);
   const levelScore=Number(g.technicalScore||0)*.2+Number(g.rankScore||0)*.15;
   const score=Math.max(0,Math.min(100,Math.round(multi*.65+tfScore*.15+levelScore*.2-Math.min(20,dist*8))));
   const reasons=[h1.trend,m15.channel,m5.rsi<35||m5.rsi>65?"RSI REVERSAL":"RSI "+m5.rsi,m5.delta>8?"BUY DELTA":m5.delta< -8?"SELL DELTA":"DELTA NEUTRAL",m5.volume>1.25?"VOLUME SPIKE":"VOLUME NORMAL",m5.momentum>0?"MOMENTUM +":"MOMENTUM -"];
   return {...g,entry:Number(g.fillLevel),livePrice:price,direction:dir,score,analysis:{h1,m15,m5},reasons:reasons.slice(0,4)};
  }).filter(Boolean).sort((a,b)=>b.score-a.score).slice(0,50);
  renderTopLevels();$("topLevelsArea").classList.remove("hidden");
  say("Top scan complete · "+topCandidates.length+" levels ranked"+(errors?" · "+errors+" symbols unavailable":""));
 }catch(e){say("Top scan failed: "+e.message)}
 finally{$("topLevelsBtn").disabled=false;$("topLevelsBtn").textContent="✦ FIND TOP 50 · NEXT 30 MIN"}
}
function analyzeCandlesForDirection(a,dir){
 const sign=dir==="LONG"?1:-1,score=50+(a.score-50)*sign;
 return {...a,score:Math.max(0,Math.min(100,Math.round(score))),trend:sign===1?a.trend:(a.trend==="UP"?"DOWN":a.trend==="DOWN"?"UP":"FLAT"),channel:sign===1?a.channel:(a.channel==="BULL"?"BEAR":"BULL"),delta:+(a.delta*sign).toFixed(1),momentum:+(a.momentum*sign).toFixed(3)};
}
function renderTopLevels(){
 $("topLevelsRows").innerHTML=topCandidates.map((c,i)=>"<tr><td class='symbol-cell'>"+(i+1)+" · "+esc(c.symbol)+"</td><td><span class='pill "+c.direction.toLowerCase()+"'>"+c.direction+"</span></td><td>"+esc(c.tf)+"</td><td>"+fmt(c.entry)+"</td><td class='score'>"+c.score+"/100</td><td>"+c.analysis.h1.score+" / "+c.analysis.m15.score+" / "+c.analysis.m5.score+"</td><td>"+esc(c.reasons.join(" · "))+"</td><td><button class='secondary preview-top' data-index='"+i+"'>PREVIEW</button></td></tr>").join("")||"<tr><td colspan='8' class='empty'>No levels could be analyzed.</td></tr>";
 $("topLevelsRows").querySelectorAll(".preview-top").forEach(b=>b.addEventListener("click",()=>previewTopLevel(+b.dataset.index)));
}

function renderRadar(){let d=$("directionFilter").value,t=$("tfFilter").value,q=$("searchFilter").value.toUpperCase().replace(/[^A-Z0-9]/g,"").replace(/USDT$/,""),rows=state.opportunities.filter(g=>(d==="ALL"||g.direction===d)&&(t==="ALL"||g.tf===t)&&g.symbol.replace(/USDT$/,"").includes(q));$("opportunities").innerHTML=rows.length?rows.map((g,i)=>"<tr><td class='symbol-cell'>"+(i+1)+" · "+esc(g.symbol)+"</td><td><span class='pill "+g.direction.toLowerCase()+"'>"+g.direction+"</span></td><td>"+g.tf+"</td><td>"+fmt(g.low)+" – "+fmt(g.high)+"</td><td>"+g.distancePct.toFixed(3)+"%</td><td class='score'>"+g.technicalScore+"/100</td><td class='score'>"+g.proximityScore+"/100</td><td>"+g.status+"</td></tr>").join(""):"<tr><td colspan='8' class='empty'>No matching saved levels. Press SCAN to scan.</td></tr>"}
const savedPreviewModes=new Map();
async function livePriceFor(symbol){
 const data=await api(API+"/fapi/v1/ticker/price?symbol="+encodeURIComponent(symbol));
 const row=Array.isArray(data)?data[0]:data;
 const p=Number(row&&row.price);
 if(!Number.isFinite(p)||p<=0)throw Error("Live price unavailable for "+symbol);
 return p;
}
async function studySavedLevel(id){
 const g=state.gaps.find(x=>x.id===id);if(!g)return;
 const target=$("study-"+id);if(!target)return;
 target.classList.remove("hidden");target.innerHTML="<p class='micro'>STUDY IN PROGRESS · FETCHING LIVE PRICE AND 1H / 15M / 5M CONFLUENCE…</p>";
 try{
  const price=await livePriceFor(g.symbol),dir=price>Number(g.fillLevel)?"LONG":"SHORT";
  const [h1,m15,m5]=await Promise.all(["1h","15m","5m"].map(tf=>getAnalysis(g.symbol,tf,"LONG")));
  const analyses=[{tf:"1H",a:analyzeCandlesForDirection(h1,dir)},{tf:"15M",a:analyzeCandlesForDirection(m15,dir)},{tf:"5M",a:analyzeCandlesForDirection(m5,dir)}];
  const multi=Math.round(analyses[0].a.score*.4+analyses[1].a.score*.35+analyses[2].a.score*.25);
  const distance=Math.abs(price-Number(g.fillLevel))/price*100;
  const nearby=state.gaps.filter(x=>x.id!==g.id&&x.symbol===g.symbol&&x.status!=="FILLED"&&Math.abs(Number(x.fillLevel)-Number(g.fillLevel))/Number(g.fillLevel)*100<=.25).sort((a,b)=>Math.abs(Number(a.fillLevel)-Number(g.fillLevel))-Math.abs(Number(b.fillLevel)-Number(g.fillLevel))).slice(0,5);
  const tfWeight={"1M":9,"1w":8,"1d":7,"4h":6,"1h":5,"15m":4,"5m":3,"3m":2,"1m":1};
  const tfLabel=(tfWeight[g.tf]||0)>=6?"HIGH":(tfWeight[g.tf]||0)>=4?"MEDIUM":"LOW";
  const distLabel=distance<=.15?"VERY CLOSE":distance<=.5?"CLOSE":distance<=1.5?"MODERATE":"FAR";
  target.innerHTML="<div class='study-head'><b>STUDY · "+esc(g.symbol)+" · "+esc(g.tf)+"</b><span class='pill "+dir.toLowerCase()+"'>"+dir+"</span></div><div class='study-grid'><div><small>LIVE PRICE</small><strong>"+fmt(price)+"</strong></div><div><small>ENTRY LEVEL</small><strong>"+fmt(g.fillLevel)+"</strong></div><div><small>DISTANCE</small><strong>"+distance.toFixed(3)+"% · "+distLabel+"</strong></div><div><small>TIMEFRAME WEIGHT</small><strong>"+tfLabel+"</strong></div><div><small>MTF CONFLUENCE</small><strong>"+multi+"/100</strong></div><div><small>NEARBY SAVED LEVELS</small><strong>"+nearby.length+"</strong></div></div><div class='study-tfs'>"+analyses.map(x=>"<span><b>"+x.tf+"</b> "+x.a.score+"/100 · "+x.a.trend+" · RSI "+x.a.rsi+" · "+x.a.channel+"</span>").join("")+"</div><p class='micro'>"+(nearby.length?"Nearby levels: "+nearby.map(x=>esc(x.tf)+" "+fmt(x.fillLevel)).join(" · "):"No other saved level within 0.25%.")+" · Confluence is a technical score, not a guaranteed activation probability.</p>";
 }catch(e){target.innerHTML="<p class='micro danger-text'>STUDY FAILED · "+esc(e.message)+"</p>"}
}
async function previewSavedLevel(id,mode){
 const g=state.gaps.find(x=>x.id===id);if(!g)return;
 const target=$("preview-"+id);if(!target)return;
 savedPreviewModes.set(id,mode||savedPreviewModes.get(id)||"safe");
 target.classList.remove("hidden");target.innerHTML="<p class='micro'>PREPARING PREVIEW · VERIFYING LIVE DIRECTION…</p>";
 try{
  const price=await livePriceFor(g.symbol),dir=price>Number(g.fillLevel)?"LONG":"SHORT";
  const c={symbol:g.symbol,direction:dir,entry:Number(g.fillLevel)};
  const s=topSetupText(c,savedPreviewModes.get(id));
  target.innerHTML="<div class='study-head'><b>SETUP PREVIEW · "+esc(s.symbol)+"</b><span class='pill "+dir.toLowerCase()+"'>"+dir+"</span></div><p class='micro'>ENTRY = exact Saved Level ("+fmt(g.fillLevel)+"). Live price determines direction only ("+fmt(price)+"). SL / TP are proposed percentage levels, not market-structure guarantees.</p><div class='button-row'><button class='"+(savedPreviewModes.get(id)==="safe"?"primary":"secondary")+" saved-safe'>SL -1% · TP +0.3/+0.5/+1/+2%</button><button class='"+(savedPreviewModes.get(id)==="wide"?"primary":"secondary")+" saved-wide'>SL -2% · TP +0.6/+1/+2/+4%</button></div><pre class='top-setup-text'>"+esc(s.text)+"</pre><button class='primary full saved-copy'>COPY SETUP</button>";
  target.querySelector(".saved-safe").addEventListener("click",()=>previewSavedLevel(id,"safe"));
  target.querySelector(".saved-wide").addEventListener("click",()=>previewSavedLevel(id,"wide"));
  target.querySelector(".saved-copy").addEventListener("click",async()=>{try{await navigator.clipboard.writeText(s.text);say("Setup copied")}catch(e){say("Clipboard unavailable — select and copy the setup")}});
 }catch(e){target.innerHTML="<p class='micro danger-text'>PREVIEW FAILED · "+esc(e.message)+"</p>"}
}
function renderGaps(){
 let s=$("gapStatus").value,q=$("gapSearch").value.toUpperCase().replace(/[^A-Z0-9]/g,"").replace(/USDT$/,""),sort=$("gapSort").value,dir=$("gapSortDir").value==="asc"?1:-1,tfRank={"1M":9,"1w":8,"1d":7,"4h":6,"1h":5,"15m":4,"5m":3,"3m":2,"1m":1},list=state.gaps.filter(g=>(s==="ALL"||g.status===s)&&(g.symbol.replace(/USDT$/,"")+" "+g.tf).includes(q));
 list.sort((a,b)=>{let av,bv;if(sort==="tf"){av=tfRank[a.tf]||0;bv=tfRank[b.tf]||0}else if(sort==="distance"){av=Number.isFinite(a.distancePct)?a.distancePct:Infinity;bv=Number.isFinite(b.distancePct)?b.distancePct:Infinity;return(av-bv)*dir}else if(sort==="tech"){av=a.technicalScore||0;bv=b.technicalScore||0}else if(sort==="rank"){av=a.rankScore||0;bv=b.rankScore||0}else{av=a.createdAt||0;bv=b.createdAt||0}return(av-bv)*dir||((b.rankScore||0)-(a.rankScore||0))});
 $("gapCards").innerHTML=list.length?list.slice(0,300).map(g=>"<article class='gap-card'><div class='gap-card-head'><b>"+esc(g.symbol)+" · "+g.tf+"</b><span class='pill "+g.direction.toLowerCase()+"'>"+g.direction+"</span></div><div class='gap-meta'><div><small>ENTRY LEVEL</small><strong>"+fmt(g.fillLevel)+"</strong></div><div><small>LOW / HIGH</small><strong>"+fmt(g.low)+" / "+fmt(g.high)+"</strong></div><div><small>DISTANCE</small><strong>"+(Number.isFinite(g.distancePct)?g.distancePct.toFixed(3)+"%":"—")+"</strong></div><div><small>TECH / OVERALL</small><strong>"+(g.technicalScore||0)+" / "+(g.rankScore||0)+"</strong></div></div><p class='micro'>"+g.status+" · "+new Date(g.createdAt).toLocaleString()+" · "+g.sizePct.toFixed(4)+"%</p><div class='saved-actions' style='display:flex!important;visibility:visible!important;opacity:1!important;gap:9px;margin-top:13px;width:100%'><button type='button' class='secondary saved-study' data-id='"+esc(g.id)+"' style='display:block!important;visibility:visible!important;opacity:1!important;flex:1;min-height:42px'>STUDY</button><button type='button' class='secondary saved-preview' data-id='"+esc(g.id)+"' style='display:block!important;visibility:visible!important;opacity:1!important;flex:1;min-height:42px'>PREVIEW</button></div><div id='study-"+esc(g.id)+"' class='saved-result hidden'></div><div id='preview-"+esc(g.id)+"' class='saved-result hidden'></div></article>").join(""):"<div class='empty'>No levels in this filter.</div>";
 $("gapCards").querySelectorAll(".saved-study").forEach(b=>b.addEventListener("click",()=>studySavedLevel(b.dataset.id)));
 $("gapCards").querySelectorAll(".saved-preview").forEach(b=>b.addEventListener("click",()=>previewSavedLevel(b.dataset.id)));
 let active=state.gaps.filter(g=>g.status==="ACTIVE").length;$("gapCount").textContent=active;$("activeStat").textContent=active;
}
function renderHistory(){$("historyList").innerHTML=state.history.length?state.history.slice().reverse().map(h=>"<article class='gap-card'><b>"+esc(h.symbol)+" "+h.direction+" · "+esc(h.timeframe)+"</b><p>"+esc(h.entry)+" · "+h.tpCount+" targets · SL "+esc(h.sl)+"</p><small>"+new Date(h.createdAt).toLocaleString()+"</small></article>").join(""):"<div class='empty'>No generated scans saved yet.</div>"}
function render(){renderRadar();renderGaps();renderHistory()}
function tab(id){document.querySelectorAll(".tab").forEach(x=>x.classList.toggle("active",x.dataset.tab===id));document.querySelectorAll(".panel").forEach(x=>x.classList.toggle("active",x.id===id))}
function normalizeOCRPrice(raw){
 let s=String(raw).replace(/\s/g,"");
 if(s.includes(",")&&s.includes(".")){
  if(s.lastIndexOf(",")>s.lastIndexOf("."))s=s.replace(/\./g,"").replace(",",".");
  else s=s.replace(/,/g,"");
 }else if(s.includes(",")){
  const parts=s.split(",");
  s=parts[0]+(/^0+$/.test(parts[0])||parts[1].length!==3?".":"")+parts[1];
 }
 const parts=s.split("."),whole=(parts[0]||"0").replace(/^0+(?=\d)/,"");
 return parts.length>1?(whole||"0")+"."+parts.slice(1).join(""):(whole||"0");
}
function ocrPriceCandidates(text){
 const re=/(?:0+[.,]\d{2,}|\d{1,3}(?:\.\d{3})+,\d+|\d{1,3}(?:[ ,]\d{3})+(?:[.,]\d+)?|\d+[.,]\d{2,})/g;
 return (String(text).match(re)||[]).map(normalizeOCRPrice).filter(v=>Number.isFinite(Number(v))&&Number(v)>0)
}
function yellowBoxScore(canvas,box){
 if(!canvas||!box)return 0;
 const x0=Math.max(0,Math.floor((box.x0||0)-5)),x1=Math.min(canvas.width,Math.ceil((box.x1||0)+5));
 const y0=Math.max(0,Math.floor((box.y0||0)-4)),y1=Math.min(canvas.height,Math.ceil((box.y1||0)+4));
 if(x1<=x0||y1<=y0)return 0;
 const ctx=canvas.getContext("2d",{willReadFrequently:true}),data=ctx.getImageData(x0,y0,x1-x0,y1-y0).data;
 let yellow=0,total=data.length/4;
 for(let i=0;i<data.length;i+=4){const r=data[i],g=data[i+1],b=data[i+2];if(r>150&&g>125&&b<145&&r>=g*.88&&g>b*1.12)yellow++}
 return yellow/Math.max(1,total);
}
function detectColorBands(canvas,kind){
 if(!canvas)return [];
 const ctx=canvas.getContext("2d",{willReadFrequently:true}),w=canvas.width,h=canvas.height,xStart=0,rw=w;
 const d=ctx.getImageData(xStart,0,rw,h).data,rows=[];
 const match=(r,g,b)=>kind==="yellow"?(r>170&&g>120&&b<130&&r>g*1.05&&g>b*1.35):kind==="red"?(r>150&&g<100&&b<120&&r>g*1.5):(g>85&&g>r*1.25&&g>b*1.08&&r<150);
 for(let y=0;y<h;y++){let count=0;for(let x=0;x<rw;x++){let i=(y*rw+x)*4;if(match(d[i],d[i+1],d[i+2]))count++}rows.push(count)}
 const threshold=Math.max(7,Math.floor(rw*.018)),groups=[];let start=-1,last=-1;
 for(let y=0;y<h;y++){if(rows[y]>=threshold){if(start<0)start=y;last=y}else if(start>=0&&y-last>2){if(last-start+1>=8)groups.push([start,last]);start=-1}}
 if(start>=0&&last-start+1>=8)groups.push([start,last]);
 return groups.map(([y0,y1])=>{
  const colCounts=new Uint16Array(rw);for(let y=y0;y<=y1;y++)for(let x=0;x<rw;x++){let i=(y*rw+x)*4;if(match(d[i],d[i+1],d[i+2]))colCounts[x]++}
  const minCount=Math.max(3,Math.floor((y1-y0+1)*.28));let xs=[];for(let x=0;x<rw;x++)if(colCounts[x]>=minCount)xs.push(x);
  if(!xs.length)return null;
  const x0=Math.max(0,Math.min(...xs)-4)+xStart,x1=Math.min(w,Math.max(...xs)+5)+xStart;
  if(x1-x0<24)return null;
  return {x0,y0:Math.max(0,y0-1),x1,y1:Math.min(h,y1+2),centerY:(y0+y1)/2};
 }).filter(Boolean);
}
function tagColorScores(canvas,box){
 if(!canvas||!box)return {yellow:0,green:0,red:0};
 const x0=Math.max(0,Math.floor(box.x0-6)),x1=Math.min(canvas.width,Math.ceil(box.x1+6));
 const y0=Math.max(0,Math.floor(box.y0-5)),y1=Math.min(canvas.height,Math.ceil(box.y1+5));
 if(x1<=x0||y1<=y0)return {yellow:0,green:0,red:0};
 const d=canvas.getContext("2d",{willReadFrequently:true}).getImageData(x0,y0,x1-x0,y1-y0).data;
 let yellow=0,green=0,red=0,total=d.length/4;
 for(let i=0;i<d.length;i+=4){
  const r=d[i],g=d[i+1],b=d[i+2];
  if(r>135&&g>105&&b<155&&r>=g*.84&&g>b*1.06)yellow++;
  if(g>65&&g>r*1.16&&g>b*1.06)green++;
  if(r>95&&r>g*1.28&&r>b*1.16)red++;
 }
 return {yellow:yellow/total,green:green/total,red:red/total};
}
async function readColorPriceTags(canvas){
 const out={yellow:[],red:[],green:[]};
 const result=await Tesseract.recognize(canvas,"eng",{tessedit_pageseg_mode:"11"});
 const words=(result.data.words||[]).map(w=>{
  const b=w.bbox||{};
  return {text:String(w.text||"").trim(),confidence:Number(w.confidence||0),
   box:{x0:Number(b.x0||0),y0:Number(b.y0||0),x1:Number(b.x1||0),y1:Number(b.y1||0)}};
 }).filter(w=>w.text&&w.box.x1>w.box.x0&&w.box.y1>w.box.y0);
 const center=b=>(b.y0+b.y1)/2;
 const height=b=>b.y1-b.y0;
 const labels=[];
 // TP1–TP5 are yellow text labels. Keep them separate from the yellow price boxes.
 for(let i=0;i<words.length;i++){
  const w=words[i],token=w.text.toUpperCase().replace(/[^A-Z0-9]/g,"");
  let m=token.match(/^TP0?([1-5])[A-Z]?$/);
  if(!m&&token==="TP"&&words[i+1]){
   const n=words[i+1],digit=n.text.replace(/[^1-5]/g,"");
   if(digit&&Math.abs(center(w.box)-center(n.box))<=Math.max(12,height(w.box)*.7))m=[token+digit,digit[0]];
  }
  if(m&&tagColorScores(canvas,w.box).yellow>=.012){
   const label=Number(m[1]);
   if(!labels.some(x=>x.kind==="tp"&&x.label===label&&Math.abs(center(x.box)-center(w.box))<Math.max(8,height(w.box)*.55)))
    labels.push({kind:"tp",label,box:w.box,confidence:w.confidence});
  }
  if(/^SL$|^STOPLOSS?$/.test(token))labels.push({kind:"sl",box:w.box,confidence:w.confidence});
 }
 // Also accept a TP label recognized as part of an OCR line, but only if the
 // corresponding pixels are actually yellow.
 for(const line of result.data.lines||[]){
  const box=line.bbox||{},m=String(line.text||"").toUpperCase().replace(/[^A-Z0-9]/g," ").match(/\bTP\s*0?([1-5])\b/);
  if(!m||!(box.x1>box.x0&&box.y1>box.y0))continue;
  const b={x0:Number(box.x0),y0:Number(box.y0),x1:Number(box.x1),y1:Number(box.y1)};
  if(tagColorScores(canvas,b).yellow<.012)continue;
  const label=Number(m[1]);
  if(!labels.some(x=>x.kind==="tp"&&x.label===label&&Math.abs(center(x.box)-center(b))<Math.max(8,height(b)*.5)))
   labels.push({kind:"tp",label,box:b,confidence:Number(line.confidence||0)});
 }
 // Price values live inside broad, filled yellow horizontal rectangles. Detect
 // those shapes independently, then OCR only their dark lettering.
 const boxes=[];
 for(const band of detectColorBands(canvas,"yellow")){
  const bw=band.x1-band.x0,bh=band.y1-band.y0,ratio=bw/Math.max(1,bh);
  if(bw<Math.max(58,canvas.width*.055)||bh<9||bh>90||ratio<2.4)continue;
  const x0=Math.max(0,Math.floor(band.x0)),y0=Math.max(0,Math.floor(band.y0));
  const x1=Math.min(canvas.width,Math.ceil(band.x1)),y1=Math.min(canvas.height,Math.ceil(band.y1));
  const pixels=canvas.getContext("2d",{willReadFrequently:true}).getImageData(x0,y0,x1-x0,y1-y0).data;
  let yellow=0,total=pixels.length/4;
  for(let p=0;p<pixels.length;p+=4){const r=pixels[p],g=pixels[p+1],b=pixels[p+2];if(r>170&&g>120&&b<130&&r>g*1.05&&g>b*1.35)yellow++}
  if(yellow/Math.max(1,total)<.28)continue;
  const crop=document.createElement("canvas"),scale=4;
  crop.width=(x1-x0)*scale;crop.height=(y1-y0)*scale;
  const cx=crop.getContext("2d",{willReadFrequently:true});cx.imageSmoothingEnabled=false;
  cx.drawImage(canvas,x0,y0,x1-x0,y1-y0,0,0,crop.width,crop.height);
  const im=cx.getImageData(0,0,crop.width,crop.height),d=im.data;
  for(let p=0;p<d.length;p+=4){
   const r=d[p],g=d[p+1],b=d[p+2],gray=.299*r+.587*g+.114*b;
   const v=gray<145?0:255;d[p]=d[p+1]=d[p+2]=v;
  }
  cx.putImageData(im,0,0);
  const tag=await Tesseract.recognize(crop,"eng",{tessedit_pageseg_mode:"7",tessedit_char_whitelist:"0123456789,.",preserve_interword_spaces:"1"});
  const nums=ocrPriceCandidates(String(tag.data.text||""));
  if(nums.length)boxes.push({value:nums.sort((a,b)=>b.length-a.length)[0],box:band,confidence:Number(tag.data.confidence||0),fill:yellow/Math.max(1,total)});
 }
 // Match by the shared horizontal price line (Y coordinate), not OCR order
 // and not by assuming that the TP text is inside the price rectangle.
 const used=new Set();
 for(const label of labels.filter(x=>x.kind==="tp")){
  const candidates=boxes.map((p,i)=>({...p,index:i,dy:Math.abs(center(p.box)-center(label.box))}))
   .filter(p=>!used.has(p.index)&&p.dy<=Math.max(22,Math.max(height(p.box),height(label.box))*.85))
   .sort((a,b)=>a.dy-b.dy||b.fill-a.fill||b.confidence-a.confidence);
  if(!candidates.length)continue;
  const p=candidates[0];used.add(p.index);
  out.yellow.push({value:p.value,label:label.label,y:center(label.box),confidence:Math.min(label.confidence,p.confidence),raw:"TP"+label.label+" "+p.value});
 }
 return out;
}
async function readRedPriceTags(canvas){
 const out=[];
 for(const band of detectColorBands(canvas,"red")){
  const crop=document.createElement("canvas"),cw=band.x1-band.x0,ch=band.y1-band.y0,scale=4;
  crop.width=cw*scale;crop.height=ch*scale;
  const cx=crop.getContext("2d");cx.imageSmoothingEnabled=false;
  cx.drawImage(canvas,band.x0,band.y0,cw,ch,0,0,crop.width,crop.height);
  const result=await Tesseract.recognize(crop,"eng",{tessedit_pageseg_mode:"7",tessedit_char_whitelist:"0123456789,."});
  const nums=ocrPriceCandidates(String(result.data.text||""));
  if(nums.length)out.push({value:nums[nums.length-1],confidence:Number(result.data.confidence||0),y:band.centerY});
 }
 return out;
}
function parseOCRResult(data,canvas){
 const lines=(data.lines||[]).map(line=>({text:String(line.text||"").trim(),confidence:Number(line.confidence||0),box:line.bbox||{x0:0,x1:0,y0:0,y1:0}})).filter(x=>x.text);
 const full=lines.map(x=>x.text).join("\n"),upper=full.toUpperCase();
 const symbol=upper.match(/\b[A-Z0-9]{2,15}USDT(?:\.P)?\b/);if(symbol&&!$("symbol").value.trim())$("symbol").value=symbol[0].replace(".P","");
 const direction=upper.match(/\b(LONG|SHORT)\b/);if(direction&&!$("direction").value)$("direction").value=direction[1];
 const assignments={};
 function choose(key,candidates){const valid=candidates.filter(x=>x.value&&x.confidence>=38).sort((a,b)=>b.score-a.score);if(valid.length&&!$(key).value.trim()){$(key).value=valid[0].value;assignments[key]=valid[0].confidence}}
 // TP fields are assigned only by readColorPriceTags after matching label and colored price by Y position.
 for(const [key,re] of [["sl",/\bSL\b|STOP\s*LOSS|STOPLOSS/i]]){
  const found=[];lines.forEach((line,index)=>{if(re.test(line.text)){let nums=ocrPriceCandidates(line.text);if(!nums.length&&lines[index+1]&&Math.abs((lines[index+1].box.y0||0)-(line.box.y1||0))<100)nums=ocrPriceCandidates(lines[index+1].text);if(nums.length)found.push({value:nums[nums.length-1],confidence:line.confidence,score:line.confidence+25})}});
  choose(key,found);
 }
 // TP labels and colored price boxes are matched by their vertical Y alignment.
 return {lines:lines.length,assignments,full};
}
function makeOCRVariants(file){
 return new Promise((resolve,reject)=>{const img=new Image(),url=URL.createObjectURL(file);img.onload=()=>{try{const w=img.naturalWidth,h=img.naturalHeight,variants=[];const make=(sx,sy,sw,sh,name,preserveColor=false)=>{const scale=Math.min(3,Math.max(1.5,2400/Math.max(sw,sh))),cv=document.createElement("canvas");cv.width=Math.round(sw*scale);cv.height=Math.round(sh*scale);const cx=cv.getContext("2d",{willReadFrequently:true});cx.drawImage(img,sx,sy,sw,sh,0,0,cv.width,cv.height);if(!preserveColor){const im=cx.getImageData(0,0,cv.width,cv.height),d=im.data;for(let i=0;i<d.length;i+=4){const gray=.299*d[i]+.587*d[i+1]+.114*d[i+2],v=Math.max(0,Math.min(255,(gray-118)*1.65+128));d[i]=d[i+1]=d[i+2]=v}cx.putImageData(im,0,0)}variants.push({name,canvas:cv})};make(0,0,w,h,"full enhanced");make(Math.floor(w*.52),0,w-Math.floor(w*.52),h,"right price labels");make(Math.floor(w*.28),0,w-Math.floor(w*.28),h,"chart and right labels");make(Math.floor(w*.58),0,w-Math.floor(w*.58),h,"yellow target labels color",true);make(Math.floor(w*.45),0,w-Math.floor(w*.45),h,"right chart color",true);URL.revokeObjectURL(url);resolve(variants)}catch(e){URL.revokeObjectURL(url);reject(e)}};img.onerror=()=>{URL.revokeObjectURL(url);reject(Error("Cannot decode chart image"))};img.src=url})
}
async function readImage(){
 if(!sourceImage){say("Upload a chart first");return}
 if(!VISION_API_URL||VISION_API_URL.includes("YOUR-WORKER-SUBDOMAIN")){$("ocrStatus").textContent="AI vision is prepared but the Cloudflare Worker URL must be configured after deployment.";say("Cloudflare AI endpoint not configured");return}
 $("readImage").disabled=true;$("ocrStatus").textContent="Sending chart to AI vision for direct visual analysis…";
 const manualKeys=new Set(["symbol","direction","tp1","tp2","tp3","tp4","tp5","sl","timeframe"].filter(k=>$(k).value.trim()));
 try{
  if(sourceImage.size>8*1024*1024)throw Error("Image is larger than 8 MB. Please upload a smaller screenshot.");
  const dataUrl=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||""));reader.onerror=()=>reject(Error("Could not read image file"));reader.readAsDataURL(sourceImage)});
  const comma=dataUrl.indexOf(",");if(comma<0)throw Error("Invalid image data");
  const response=await fetch(VISION_API_URL,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({mimeType:sourceImage.type||"image/png",imageBase64:dataUrl.slice(comma+1)})});
  const payload=await response.json().catch(()=>({error:"Invalid response from AI service"}));
  if(!response.ok)throw Error(payload.error||("AI service returned HTTP "+response.status));
  const result=payload.result||payload;
  const price=v=>{if(v===null||v===undefined||v==="")return "";const n=String(v).replace(/,/g,"").trim();return /^\d+(?:\.\d+)?$/.test(n)?n:""};
  if(!manualKeys.has("symbol")&&typeof result.symbol==="string"&&/^[A-Z0-9]{2,15}USDT(?:\.P)?$/i.test(result.symbol.trim()))$("symbol").value=result.symbol.toUpperCase().replace(".P","");
  if(!manualKeys.has("direction")&&["LONG","SHORT"].includes(String(result.direction||"").toUpperCase()))$("direction").value=String(result.direction).toUpperCase();
  if(!manualKeys.has("timeframe")&&typeof result.timeframe==="string"&&result.timeframe.length<=8)$("timeframe").value=result.timeframe;
  const tps=result.take_profits||result.tps||{};
  let found=[];
  for(let i=1;i<=5;i++){const key="tp"+i;const val=price(tps["TP"+i]??tps[key]??result[key]);if(val&&!manualKeys.has(key)){$(key).value=val;found.push(key.toUpperCase())}}
  const stop=price(result.stop_loss??result.sl);if(stop&&!manualKeys.has("sl")){$("sl").value=stop;found.push("SL")}
  const confidence=result.confidence&&typeof result.confidence==="object"?result.confidence:{};
  const uncertain=Array.isArray(result.uncertain_fields)?result.uncertain_fields:[];
  const missing=["TP1","TP2","TP3","TP4","TP5","SL"].filter(k=>k==="SL"?!price(result.stop_loss??result.sl):!price(tps[k]??tps[k.toLowerCase()]));
  const notes=uncertain.length?" · Needs visual check: "+uncertain.join(", "):"";
  $("ocrStatus").textContent="AI vision complete · Detected: "+(found.join(", ")||"no new levels")+". Missing/unreadable: "+(missing.join(", ")||"none")+". Entry is manual. Verify every value before generating."+notes;
  say(found.length?"AI extracted "+found.length+" chart values":"AI could not read reliable levels");
 }catch(e){$("ocrStatus").textContent="AI vision failed: "+e.message+". You can enter values manually.";say("AI analysis failed")}
 finally{$("readImage").disabled=false}
}
function values(){return{symbol:$("symbol").value.trim().toUpperCase(),dir:$("direction").value,entry:$("entry").value.trim(),sl:$("sl").value.trim(),tps:[1,2,3,4,5].map(i=>$("tp"+i).value.trim()).filter(Boolean)}}
function cleanLevel(value){return String(value).replace(/,/g,"").replace(/\s+/g,"").trim()}
function signalText(v){return v.symbol+" "+v.dir+" TRADE SETUP\n\nENTRY: "+cleanLevel(v.entry)+"\n\n"+v.tps.map((x,i)=>"TP"+(i+1)+": "+cleanLevel(x)).join("\n")+"\n\nSL: "+cleanLevel(v.sl)+"\n\nINVALIDATION CONDITION: Invalid if hits TP3 before entry."}
function validate(){let v=values(),bad=[];if(!v.symbol)bad.push("symbol");if(!v.dir)bad.push("direction");if(!v.entry||!Number.isFinite(+v.entry))bad.push("valid entry");if(v.tps.length<2)bad.push("at least 2 TPs");if(v.tps.some(x=>!Number.isFinite(+x)))bad.push("valid TP prices");if(!v.sl||!Number.isFinite(+v.sl))bad.push("valid stop loss");$("validation").textContent=bad.length?"Missing or invalid: "+bad.join(", ")+". No values will be invented.":"Fields complete. Review all values before export.";return !bad.length}
async function draw(v){let c=document.createElement("canvas");c.width=1536;c.height=933;let x=c.getContext("2d"),all=[+v.entry,+v.sl,...v.tps.map(Number)],mi=Math.min(...all),ma=Math.max(...all),pad=(ma-mi)*.13||1,lo=mi-pad,hi=ma+pad,top=140,bottom=820,left=110,right=1390,py=n=>bottom-(n-lo)/(hi-lo)*(bottom-top);x.fillStyle="#081329";x.fillRect(0,0,1536,933);x.fillStyle="#e9f0ff";x.font="bold 30px Arial";x.fillText(v.symbol+" · "+($("timeframe").value||"TRADE SETUP")+" · LeveL Radar PRO",55,60);x.fillStyle="#8ea1bd";x.font="18px Arial";x.fillText(v.dir+" POSITION | ENTRY "+fmt(v.entry),55,94);let ye=py(+v.entry),ys=py(+v.sl);x.fillStyle="#301b31";x.fillRect(left,Math.min(ye,ys),right-left,Math.abs(ys-ye));x.fillStyle="#103c37";let yt=py(+v.tps[v.tps.length-1]);x.fillRect(left,Math.min(ye,yt),right-left,Math.abs(ye-yt));function line(y,col,label,val){x.strokeStyle=col;x.lineWidth=2;x.beginPath();x.moveTo(left,y);x.lineTo(right,y);x.stroke();x.fillStyle=col;x.font="bold 20px Arial";x.fillText(label,650,y-9);x.fillText(fmt(val),right+12,y+7)}line(ye,"#c9d7eb","ENTRY",+v.entry);v.tps.forEach((n,i)=>line(py(+n),"#f4dc4e","TP"+(i+1),+n));line(ys,"#ff405f","SL",+v.sl);x.strokeStyle="#283b5a";for(let i=0;i<=8;i++){let y=top+(bottom-top)*i/8;x.beginPath();x.moveTo(left,y);x.lineTo(right,y);x.stroke()}x.fillStyle="#8395b2";x.font="15px Arial";x.fillText("LeveL Radar PRO · GENERATED LEVEL MAP · VERIFY BEFORE SHARING",55,890);return new Promise(ok=>c.toBlob(ok,"image/png"))}
async function generate(){if(sourceImage&&[1,2].filter(i=>$("tp"+i).value.trim()).length<2)await readImage();if(!validate())return;let v=values();png=await draw(v);$("generatedPreview").src=URL.createObjectURL(png);$("signalText").textContent=signalText(v);$("resultArea").classList.remove("hidden");state.history.push({symbol:v.symbol,direction:v.dir,timeframe:$("timeframe").value,entry:v.entry,sl:v.sl,tpCount:v.tps.length,createdAt:Date.now()});await put("history",state.history);renderHistory();say("Setup and PNG generated")}
function bind(){document.querySelectorAll(".tab").forEach(b=>b.addEventListener("click",()=>tab(b.dataset.tab)));$("scanBtn").addEventListener("click",scan);$("topLevelsBtn").addEventListener("click",findTopLevels);$("specialScanBtn").addEventListener("click",specialScan);$("specialSymbol").addEventListener("keydown",e=>{if(e.key==="Enter")specialScan()});$("refreshDistances").addEventListener("click",refreshLiveDistances);$("saveDatabase").addEventListener("click",()=>saveDatabase().catch(e=>say("Save failed: "+e.message)));$("stopScan").addEventListener("click",()=>stop=true);["directionFilter","tfFilter","searchFilter"].forEach(id=>$(id).addEventListener("input",renderRadar));["gapStatus","gapSearch","gapSortDir"].forEach(id=>$(id).addEventListener("input",renderGaps));$("gapSort").addEventListener("change",()=>{$("gapSortDir").value=$("gapSort").value==="distance"?"asc":"desc";renderGaps()});$("refreshMarkets").addEventListener("click",()=>loadMarkets().then(()=>say("Markets refreshed")).catch(e=>say(e.message)));$("chartFile").addEventListener("change",e=>{let f=e.target.files[0];if(!f)return;sourceImage=f;$("sourcePreview").src=URL.createObjectURL(f);$("sourcePreview").classList.remove("hidden");$("ocrStatus").textContent="Image loaded. Automatic TP detection starting…";readImage()});$("readImage").addEventListener("click",readImage);$("generateSignal").addEventListener("click",generate);$("copyText").addEventListener("click",async()=>{try{await navigator.clipboard.writeText($("signalText").textContent);say("Setup copied")}catch(e){say("Select and copy the text")}});$("saveImage").addEventListener("click",()=>{if(!png)return;let a=document.createElement("a");a.href=URL.createObjectURL(png);a.download=$("symbol").value+"_"+$("direction").value+"_setup.png";a.click()});$("copyImage").addEventListener("click",async()=>{try{await navigator.clipboard.write([new ClipboardItem({"image/png":png})]);say("Image copied")}catch(e){say("Save PNG, then share from gallery")}});$("exportGaps").addEventListener("click",exportLevelsBackup);$("importGaps").addEventListener("click",()=>$("importGapsFile").click());$("importGapsFile").addEventListener("change",async e=>{const f=e.target.files&&e.target.files[0];if(!f)return;try{await importLevelsBackup(f)}catch(err){say("Import failed: "+err.message)}finally{e.target.value=""}});$("clearHistory").addEventListener("click",async()=>{if(confirm("Delete locally saved signal history?")){state.history=[];await put("history",[]);renderHistory()}});TF.forEach(tf=>{let o=document.createElement("option");o.value=tf;o.textContent=tf;$("tfFilter").append(o)})}
async function init(){bind();if("serviceWorker"in navigator)navigator.serviceWorker.register("./sw.js?v=42").catch(e=>console.warn("Service worker",e));try{dbReady=openDB();await dbReady;await restoreLocalSnapshotIfNeeded();state.gaps=await get("gaps")||[];state.gaps.forEach(g=>{if(!g.gapDirection)g.gapDirection=g.direction});state.history=await get("history")||[];let last=await get("lastScan");if(last)$("lastScan").textContent=new Date(last).toLocaleTimeString();state.opportunities=state.gaps.filter(g=>g.status!=="FILLED").sort((a,b)=>b.rankScore-a.rankScore).slice(0,50);render();$("connection").innerHTML="<i></i> LOCAL STORAGE READY";refreshLiveDistances();}catch(e){$("connection").textContent="STORAGE ERROR";console.error("Initialization failed",e);say("Database error: "+(e.message||"reload the app"))}}
let deferred;window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();deferred=e;$("installBtn").classList.remove("hidden")});$("installBtn").addEventListener("click",()=>{if(deferred){deferred.prompt();deferred=null}});init();
})();