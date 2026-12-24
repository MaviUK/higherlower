// Browser app. Questions are drawn server-side; only the publishable key is used.
const KEY = "sb_publishable_GDPYMWrkdJd0g6D5N0LdGA_j1U3-RXi";
const BASE_METRICS = [
  ["goals","Goals"],["appearances","Appearances"],["assists","Assists"],
  ["minutes","Minutes played"],["yellow_cards","Yellow cards"],["red_cards","Red cards"],
  ["wins","Wins"],["draws","Draws"],["losses","Losses"],
  ["international_caps","Senior international caps"],["international_goals","Senior international goals"],
  ["height_cm","Height (cm)"],["weight_kg","Weight (kg)"]
];
const DERIVED_METRICS = [
  ["win_percentage","Win percentage (%)"],["goals_per_appearance","Goals per appearance"],
  ["assists_per_appearance","Assists per appearance"],["minutes_per_appearance","Minutes per appearance"]
];
export const METRICS = [...BASE_METRICS,...DERIVED_METRICS];
export const CATEGORY_MIN_ANSWERS=5;
const COMPETITIVE_MODES=["ranked","daily","friend"];
const STATS_MODES=["practice",...COMPETITIVE_MODES];
// Only accept known, internally consistent counts. No answer values or names
// are stored in practice statistics.
export function personalStatsRows(value,allowedModes=STATS_MODES){
  const rows=[],seen=new Set();
  if(!Array.isArray(value))return rows;
  for(const row of value){
    if(!row||!allowedModes.includes(row.mode)||!METRICS.some(([key])=>key===row.metric))continue;
    const {mode,metric,attempted,correct,timeouts}=row,key=mode+"|"+metric;
    if(seen.has(key)||![attempted,correct,timeouts].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1_000_000_000)||attempted===0||correct+timeouts>attempted)continue;
    seen.add(key);rows.push({mode,metric,attempted,correct,timeouts});
  }
  return rows;
}
export function recordPracticeAnswer(rows,metric,correct,timedOut){
  const valid=personalStatsRows(rows,["practice"]);
  if(!METRICS.some(([key])=>key===metric)||typeof correct!=="boolean"||typeof timedOut!=="boolean"||(correct&&timedOut))return valid;
  const row=valid.find(r=>r.metric===metric);
  if(row){
    if(row.attempted<1_000_000_000){row.attempted++;row.correct+=Number(correct);row.timeouts+=Number(timedOut);}
  }else valid.push({mode:"practice",metric,attempted:1,correct:Number(correct),timeouts:Number(timedOut)});
  return valid;
}
export function summarizePersonalStats(rows,scope){
  const allowed=scope==="competitive"?COMPETITIVE_MODES:STATS_MODES.includes(scope)?[scope]:[];
  const grouped=new Map();
  for(const row of personalStatsRows(rows,allowed)){
    const current=grouped.get(row.metric)||{metric:row.metric,attempted:0,correct:0,timeouts:0};
    current.attempted+=row.attempted;current.correct+=row.correct;current.timeouts+=row.timeouts;grouped.set(row.metric,current);
  }
  const accuracy=(correct,attempted)=>attempted?Math.round(correct/attempted*1000)/10:null;
  const categories=[...grouped.values()].map(row=>({...row,accuracy:accuracy(row.correct,row.attempted)})).sort((a,b)=>b.attempted-a.attempted||a.metric.localeCompare(b.metric));
  const totals=categories.reduce((sum,row)=>({attempted:sum.attempted+row.attempted,correct:sum.correct+row.correct,timeouts:sum.timeouts+row.timeouts}),{attempted:0,correct:0,timeouts:0});
  const eligible=categories.filter(row=>row.attempted>=CATEGORY_MIN_ANSWERS);
  const max=Math.max(...eligible.map(row=>row.accuracy)),min=Math.min(...eligible.map(row=>row.accuracy));
  // No artificial winner or loser when the qualifying categories tie.
  const distinct=eligible.length>=2&&max!==min;
  return {...totals,wrong:totals.attempted-totals.correct-totals.timeouts,accuracy:accuracy(totals.correct,totals.attempted),categories,
    strongest:distinct?eligible.filter(row=>row.accuracy===max):[],weakest:distinct?eligible.filter(row=>row.accuracy===min):[],eligible:eligible.length};
}
const BIO = new Set(["international_caps","international_goals","height_cm","weight_kg"]);
export const hasValue = (player, metric) => typeof player[metric] === "number" && Number.isFinite(player[metric]);
// Compare the same rounded values the player actually sees. Missing counts stay unknown.
export function withDerivedMetrics(player) {
  const n = player.appearances;
  const ratio = (key,scale,decimals,capAtAppearances=false) => {
    const value=player[key];
    if(!Number.isSafeInteger(n)||n<=0||!Number.isFinite(value)||value<0||(capAtAppearances&&value>n)) return null;
    return Number((value/n*scale).toFixed(decimals));
  };
  return {...player,
    win_percentage:ratio("wins",100,1,true),
    goals_per_appearance:ratio("goals",1,2),
    assists_per_appearance:ratio("assists",1,2),
    minutes_per_appearance:ratio("minutes",1,1)
  };
}
export function availableMetrics(players) {
  return METRICS.filter(([metric]) => new Set(players.filter(p => hasValue(p,metric)).map(p => p[metric])).size > 1);
}
export function pairKey(a,b,metric) { return [a.slug,b.slug].sort().join("|")+"|"+metric; }
const pick = (items,rng) => items[Math.floor(rng()*items.length)];
export function nextRound(players, mode, used, previous=null, rng=Math.random) {
  const metrics = availableMetrics(players).map(([key])=>key).filter(key=>mode==="mixed" || mode===key);
  const options = (anchors) => {
    const result=[];
    for(const a of anchors) for(const metric of metrics) {
      if(!hasValue(a,metric)) continue;
      for(const b of players) {
        if(a.slug===b.slug || !hasValue(b,metric) || a[metric]===b[metric] || used.has(pairKey(a,b,metric))) continue;
        result.push({a,b,metric});
      }
    }
    return result;
  };
  const continued = previous ? options([previous]) : [];
  if(continued.length) return pick(continued,rng);
  // Avoid allocating every possible pair when the catalogue grows to 300+ players.
  const anchors=players.slice();
  while(anchors.length) {
    const i=Math.floor(rng()*anchors.length);
    const anchor=anchors.splice(i,1)[0];
    const fresh=options([anchor]);
    if(fresh.length) return pick(fresh,rng);
  }
  return null;
}
export function isCorrect(round, guess) {
  if(!round || !["higher","lower"].includes(guess)) return false;
  const {a,b,metric}=round;
  if(!hasValue(a,metric)||!hasValue(b,metric)||a[metric]===b[metric]) return false;
  return guess==="higher" ? b[metric]>a[metric] : b[metric]<a[metric];
}
export function formatValue(value,metric) {
  const perGame = metric==="goals_per_appearance"||metric==="assists_per_appearance";
  const fixedOne = metric==="win_percentage"||metric==="minutes_per_appearance";
  const digits=perGame?2:1;
  return new Intl.NumberFormat("en-GB",{minimumFractionDigits:perGame?2:fixedOne?1:0,maximumFractionDigits:digits}).format(value)+(metric==="win_percentage"?"%":"");
}
const RANK_API="https://stayxudhioyzpcpdaqwh.supabase.co/functions/v1/ranked-leaderboard";
export const validNickname=name=>typeof name==="string"&&name===name.trim()&&/^[A-Za-z0-9][A-Za-z0-9 _-]{1,23}$/.test(name);
export const ACHIEVEMENTS=[
  ["debut","⚽","Debut","First correct answer",1],
  ["on_fire","🔥","On Fire","5 consecutive correct answers",5],
  ["clinical","🎯","Clinical","10 consecutive correct answers",10],
  ["world_class","⭐","World Class","25 consecutive correct answers",25],
  ["legend","👑","Legend","50 consecutive correct answers",50],
  ["centurion","💯","Centurion","100 consecutive correct answers",100],
  ["perfect_day","🏆","Perfect Day","Complete the daily challenge with 10/10",null],
  ["regular","📅","Regular","Answer on 7 consecutive UK calendar days",null]
];
// Streak celebrations are repeatable feedback within a run, not permanent
// achievements or bonus points. A resumed score or duplicate reply does not fire.
export function streakMilestone(previous,next,correct){
  if(correct!==true||!Number.isSafeInteger(previous)||previous<0||next!==previous+1||next<5)return null;
  const award=ACHIEVEMENTS.find(a=>a[4]===next);
  return award?{streak:next,title:award[2],symbol:award[1]}:null;
}
export function achievementState(data,previousCodes=null){
  const known=new Set(ACHIEVEMENTS.map(a=>a[0]));
  const earned=new Map((Array.isArray(data?.earned)?data.earned:[]).filter(x=>x&&known.has(x.code)&&typeof x.unlocked_at==="string").map(x=>[x.code,x.unlocked_at]));
  const safeInt=(value,max)=>Number.isInteger(value)&&value>=0?Math.min(value,max):0;
  return {earned,peak:safeInt(data?.peak_streak,1000),days:safeInt(data?.consecutive_days,7),
    newlyEarned:previousCodes===null?[]:[...earned.keys()].filter(code=>!previousCodes.has(code))};
}
export function parseChallengeId(value){
  return typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)?value.toLowerCase():null;
}
export function friendResult(data){
  const complete=data?.state==="complete";
  const players=[1,2].map(slot=>{
    const player=Array.isArray(data?.players)?data.players.find(p=>p?.slot===slot):null;
    return {slot,nickname:typeof player?.nickname==="string"?player.nickname:slot===1?"Host":"Awaiting friend",
      joined:!!player,finished:player?.finished===true,score:complete&&Number.isInteger(player?.score)&&player.score>=0&&player.score<=10?player.score:null,
      winner:complete&&data.winner_slot===slot};
  });
  const winner=players.find(p=>p.winner);
  const title=complete?(winner?winner.nickname+" wins!":data.winner_slot===0?"It's a draw!":"Challenge complete"):data?.state==="expired"?"Challenge expired":data?.state==="waiting"?"Waiting for a friend":"Challenge in progress";
  return {players,title,complete};
}
export function buildShareCard(kind,data){
  const number=(n,max)=>Number.isInteger(n)&&n>=0&&n<=max;
  const name=validNickname(data?.nickname)?data.nickname:null;
  if(kind==="ranked"&&name&&number(data.score,1000)&&number(data.best,1000)&&data.best>=data.score){
    return {kind,label:"RANKED STREAK",name,value:String(data.score),detail:"Consecutive correct answers",extra:"Personal best: "+data.best,text:name+" scored "+data.score+" in HigherLower! Personal best: "+data.best+". Can you beat it?"};
  }
  if(kind==="daily"&&name&&number(data.score,10)&&/^\d{4}-\d{2}-\d{2}$/.test(data.day||"")){
    return {kind,label:"DAILY CHALLENGE",name,value:data.score+"/10",detail:data.day+" • UK daily challenge",extra:data.score===10?"Perfect Day!":"One attempt. Same questions.",text:name+" scored "+data.score+"/10 on HigherLower's daily challenge ("+data.day+"). Can you beat it?"};
  }
  if(kind==="badges"&&name&&Array.isArray(data.codes)){
    const badges=ACHIEVEMENTS.filter(a=>data.codes.includes(a[0]));
    if(!badges.length)return null;
    const names=badges.map(a=>a[2]);
    return {kind,label:"TROPHY CABINET",name,value:badges.length+"/8",detail:"Achievements unlocked",extra:names.join(" • "),text:name+" has unlocked "+badges.length+"/8 HigherLower achievements: "+names.join(", ")+"."};
  }
  if(kind==="friend"&&parseChallengeId(data?.id)&&data.result?.complete){
    const players=data.result.players;
    if(!Array.isArray(players)||players.length!==2||players.some(p=>!validNickname(p.nickname)||!number(p.score,10)))return null;
    const [a,b]=players;
    return {kind,label:"HEAD-TO-HEAD",name:a.nickname+" vs "+b.nickname,value:a.score+"–"+b.score,detail:data.result.title,extra:"Same 10 questions. One attempt each.",challengeId:parseChallengeId(data.id),text:"HigherLower head-to-head: "+a.nickname+" "+a.score+"–"+b.score+" "+b.nickname+". "+data.result.title};
  }
  return null;
}
export function scorecardLink(origin,pathname,card){
  const url=new URL(pathname,origin);url.search="";url.hash="";
  if(card?.kind==="friend"&&parseChallengeId(card.challengeId))url.searchParams.set("challenge",card.challengeId);
  return url.href;
}
export function recentPracticePairs(value){
  return Array.isArray(value)?value.filter(k=>typeof k==="string"&&k.length<=100&&/^pl-[0-9]+\|pl-[0-9]+\|[a-z_]+$/.test(k)&&METRICS.some(([m])=>m===k.split("|")[2])).slice(-600):[];
}
export function publicProfileLink(origin,pathname,nickname){
  if(!validNickname(nickname))return null;
  const url=new URL(pathname,origin);url.search="";url.hash="";url.searchParams.set("profile",nickname);return url.href;
}
export function normalizeRecoveryCode(value){
  if(typeof value!=="string")return null;
  const code=value.trim().toLowerCase().replace(/^hl-/,"").replace(/[\s-]/g,"");
  return /^[0-9a-f]{64}$/.test(code)?code:null;
}
export function formatRecoveryCode(code){
  return /^[0-9a-f]{64}$/.test(code||"")?"HL-"+code.match(/.{8}/g).join("-"):null;
}
// Only release the explicitly selected, metadata-checked provisional photo catalogue.
export function portraitCatalog(data){
  const map=new Map();
  if(data?.status!=="provisional"||!Array.isArray(data.portraits)||data.portraits.length>300)return map;
  for(const p of data.portraits){
    if(!p||typeof p.name!=="string"||!p.name.trim()||typeof p.author!=="string"||!p.author.trim()||typeof p.license!=="string"||!p.license.trim()||typeof p.title!=="string"||!p.title.trim())continue;
    if(typeof p.url!=="string"||!/^https:\/\/(?:upload|thumb)\.wikimedia\.org\/wikipedia\/commons\//.test(p.url))continue;
    if(typeof p.source!=="string"||!/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/.test(p.source))continue;
    if(typeof p.license_url!=="string"||!/^https:\/\/creativecommons\.org\/(?:licenses\/(?:by|by-sa)\/(?:1\.0|2\.0|2\.5|3\.0|4\.0)\/|licenses\/by-sa\/3\.0\/at\/|publicdomain\/zero\/1\.0\/)$/.test(p.license_url))continue;
    if(map.has(p.name))return new Map();
    map.set(p.name,p);
  }
  return map;
}

// Canonicalize tracking-only query parameters. Use only alternate Commons
// thumbnail hosts for the same file and size, never the potentially huge original.
export function portraitImageURLs(value){
  let url;
  try{url=new URL(value);}catch{return [];}
  if(url.protocol!=="https:"||url.username||url.password||url.port||
    !["thumb.wikimedia.org","upload.wikimedia.org"].includes(url.hostname)||
    !url.pathname.startsWith("/wikipedia/commons/"))return [];
  for(const key of [...url.searchParams.keys()])if(key.startsWith("utm_"))url.searchParams.delete(key);
  url.hash="";
  const urls=[url.href];
  if(url.pathname.startsWith("/wikipedia/commons/thumb/")){
    url.hostname=url.hostname==="thumb.wikimedia.org"?"upload.wikimedia.org":"thumb.wikimedia.org";
    urls.push(url.href);
  }
  return urls;
}

// Share in-flight and loaded portraits across the two cards and recent rounds.
// A failure isn't cached permanently, and every attempt has a bounded lifetime.
export function createPortraitLoader({makeImage=()=>new Image(),limit=24,timeoutMs=4500}={}){
  const cache=new Map();
  const loadOne=url=>new Promise(resolve=>{
    const img=makeImage();
    img.alt="";img.decoding="async";img.referrerPolicy="no-referrer";
    let timer,settled=false;
    const finish=ok=>{
      if(settled)return;
      settled=true;clearTimeout(timer);
      img.removeEventListener("load",loaded);img.removeEventListener("error",failed);
      if(!ok)img.removeAttribute("src");
      resolve(ok?img:null);
    };
    const loaded=()=>finish(img.naturalWidth>0&&img.naturalHeight>0);
    const failed=()=>finish(false);
    img.addEventListener("load",loaded,{once:true});
    img.addEventListener("error",failed,{once:true});
    timer=setTimeout(failed,timeoutMs);
    img.src=url;
  });
  return value=>{
    const urls=portraitImageURLs(value);
    if(!urls.length)return Promise.resolve(null);
    const key=urls[0];
    if(cache.has(key)){
      const hit=cache.get(key);cache.delete(key);cache.set(key,hit);return hit;
    }
    const pending=(async()=>{
      for(const url of urls){const img=await loadOne(url);if(img)return img;}
      return null;
    })();
    cache.set(key,pending);
    while(cache.size>Math.max(1,limit))cache.delete(cache.keys().next().value);
    pending.then(img=>{if(!img&&cache.get(key)===pending)cache.delete(key);});
    return pending;
  };
}

export const ROUND_TIME_MS=15000;
export function remainingRoundTime(deadline,now){
  return Math.max(0,Math.min(ROUND_TIME_MS,deadline-now));
}
export const AUTO_ADVANCE_MS=2000;
// Cancel stale callbacks as well as pending timers when switching rounds.
export function createAutoAdvance({advance,canAdvance,delay=AUTO_ADVANCE_MS,schedule=setTimeout,cancel=clearTimeout}){
  let timer=null,generation=0;
  function stop(){
    generation++;
    if(timer!==null)cancel(timer);
    timer=null;
  }
  function arm(){
    stop();
    if(!canAdvance())return false;
    const version=generation;
    timer=schedule(()=>{
      if(version!==generation)return;
      timer=null;generation++;
      if(canAdvance())advance();
    },delay);
    return true;
  }
  return {arm,stop};
}
function mount() {
  const $=id=>document.getElementById(id);
  const label=key=>METRICS.find(([k])=>k===key)?.[1] || key;
  const initial=name=>name.trim().split(/\s+/).slice(0,2).map(s=>s[0]).join("").toUpperCase();

  // A failed or slow image never blocks a game. Generation checks avoid stale portraits
  // when a new round or completed challenge replaces the cards.
  const portraitVersions={left:0,right:0};
  const loadPortrait=createPortraitLoader();
  const portraits=fetch("./portraits.json",{signal:AbortSignal.timeout(10000)})
    .then(r=>{if(!r.ok)throw Error("Portrait catalogue unavailable");return r.json();})
    .then(portraitCatalog).catch(()=>new Map());
  function refreshPhotoCredits(){
    $("photo-credits").hidden=$("left-photo-credit").hidden&&$("right-photo-credit").hidden;
  }
  function renderPortrait(side,name,allowPhoto=true,fallback=initial(name)){
    const version=++portraitVersions[side],tile=$(side+"-initials"),credit=$(side+"-photo-credit");
    tile.textContent=fallback;tile.classList.remove("has-photo");credit.hidden=true;credit.replaceChildren();refreshPhotoCredits();
    if(!allowPhoto)return;
    portraits.then(async catalogue=>{
      if(version!==portraitVersions[side])return;
      const p=catalogue.get(name);if(!p)return;
      const img=await loadPortrait(p.url);
      if(!img||version!==portraitVersions[side])return;
      // The challenger often becomes the known player. Move the cached image
      // into the new tile; clone only if another visible card still needs it.
      const display=img.isConnected&&img.parentNode!==tile?img.cloneNode():img;
      if(display!==img)display.referrerPolicy="no-referrer";
      const source=document.createElement("a");source.href=p.source;source.textContent=name+" — "+p.author+" · "+p.title.replace(/^File:/,"");
      source.target="_blank";source.rel="noopener noreferrer";
      const licence=document.createElement("a");licence.href=p.license_url;licence.textContent=p.license;licence.target="_blank";licence.rel="noopener noreferrer";
      tile.replaceChildren(display);tile.classList.add("has-photo");
      credit.replaceChildren(source,document.createTextNode(" · "),licence);credit.hidden=false;refreshPhotoCredits();
    }).catch(()=>{}); // Keep initials if the image cannot be loaded.
  }

  let catalogueCount=0, mode="mixed", score=0, best=0, round=null, used=new Set(), phase="loading";
  const practiceHistoryKey="higherlower-practice-recent-v2";
  let practiceRecent=[];
  try{practiceRecent=recentPracticePairs(JSON.parse(localStorage.getItem(practiceHistoryKey)||"[]"));}catch{}
  let ranked=false, daily=false, friend=false, dailyDay="", boardMode="all", runId=null, rankedQuestion=null, pendingQuestion=null, pendingGuess=null, busy=false, boardVersion=0;
  const autoNextKey="higherlower-auto-next-v1";
  const autoNext=$("auto-next");
  let autoEligible=false;
  try{autoNext.checked=localStorage.getItem(autoNextKey)!=="off";}catch{}
  function canAdvanceAutomatically(){
    if(!autoEligible||!autoNext.checked||busy||recoveryBusy||phase!=="revealed"||document.hidden||$("game").hidden||
      $("next").hidden||document.querySelector("dialog[open]")||!(ranked?pendingQuestion:round))return false;
    // Never pull a player back to a game they have scrolled away from.
    const rect=$("game").getBoundingClientRect();
    return rect.bottom>0&&rect.top<window.innerHeight;
  }
  const autoAdvance=createAutoAdvance({advance:advanceRound,canAdvance:canAdvanceAutomatically});
  function scheduleCorrectReveal(){autoEligible=true;autoAdvance.arm();}
  autoNext.addEventListener("change",()=>{
    try{localStorage.setItem(autoNextKey,autoNext.checked?"on":"off");}catch{}
    if(autoNext.checked)autoAdvance.arm();else autoAdvance.stop();
  });
  document.addEventListener("visibilitychange",()=>{if(document.hidden)autoAdvance.stop();});
  window.addEventListener("pagehide",()=>autoAdvance.stop());
  let roundDeadline=null, roundClock=null;
  function paintClock(ms){
    const seconds=Math.ceil(ms/1000);
    $("timer").hidden=false;
    $("timer").dataset.urgent=String(ms<=5000);
    $("timer-seconds").textContent=seconds+"s";
    $("timer-bar").style.width=(ms/ROUND_TIME_MS*100)+"%";
    $("timer").setAttribute("aria-label",seconds+" seconds remaining");
  }
  function stopClock(hide=true){
    if(roundClock!==null)clearInterval(roundClock);
    roundClock=null;roundDeadline=null;
    if(hide)$("timer").hidden=true;
  }
  function tickClock(){
    if(roundDeadline===null)return;
    const ms=remainingRoundTime(roundDeadline,performance.now());
    paintClock(ms);
    if(ms===0&&!busy&&phase==="guess"&&!pendingGuess){
      stopClock(false);answer("timeout");
    }
  }
  function startClock(ms=ROUND_TIME_MS){
    stopClock();
    roundDeadline=performance.now()+Math.max(0,Math.min(ROUND_TIME_MS,Number.isFinite(ms)?ms:ROUND_TIME_MS));
    roundClock=setInterval(tickClock,100);
    tickClock();
  }
  document.addEventListener("visibilitychange",tickClock);
  let friendId=parseChallengeId(new URLSearchParams(location.search).get("challenge")), friendRequest=null, friendStatusVersion=0;
  const tokenKey="higherlower-ranked-token-v1", nameKey="higherlower-ranked-name-v1", requestKey="higherlower-friend-request-v1";
  let guestToken=null, guestName="", confirmedProfile=false,recoveryBusy=false,recoveryIssueCode=null,recoveryPending=null;
  const pendingRecoveryKey="higherlower-recovery-pending-v1";
  try{guestToken=localStorage.getItem(tokenKey);guestName=localStorage.getItem(nameKey)||"";}catch{}
  if(!/^[0-9a-f]{64}$/.test(guestToken||"")){guestToken=null;guestName="";}
  // A pending nickname is not proof of ownership; verify it before locking the field.
  if(!validNickname(guestName))guestName="";
  $("nickname").value=guestName;
  $("nickname").readOnly=!!guestName;
  if(guestName)$("recovery-open").disabled=true;
  const errors={invalid_profile:"Choose a valid nickname.",name_taken:"That nickname is taken. Choose another.",name_locked:"This browser already has a registered nickname.",slow_down:"Please try again in a moment.",run_expired:"This run has expired. Start a new ranked game.",round_answered:"This question has already been answered. Start a new ranked game.",no_questions:"Ranked questions are unavailable.",daily_expired:"A new UK day has started. Open the new daily challenge.",daily_finished:"You have completed today’s challenge.",challenge_missing:"This invitation could not be found.",challenge_expired:"This challenge has expired.",challenge_full:"Both places in this challenge have been taken.",challenge_finished:"You have already completed this challenge.",challenge_limit:"You can create up to five challenges in 24 hours.",not_joined:"Join this challenge first."};
  async function rankedApi(action,params={}) {
    const res=await fetch(RANK_API,{method:"POST",headers:{apikey:KEY,"Content-Type":"application/json"},body:JSON.stringify({action,...params}),signal:AbortSignal.timeout(15000)});
    const data=await res.json();
    if(!res.ok||data?.error){const err=new Error(errors[data?.error]||"Leaderboard is temporarily unavailable.");err.code=data?.error;if(err.code==="rate_limited"){err.message="Too many requests. Retry in "+Math.max(1,Math.min(60,Number(data.retry_after)||60))+" seconds.";}throw err;}
    return data;
  }
  const randomSecret=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,"0")).join("");
  function confirmGuest(name){
    if(!validNickname(name))throw Error("Invalid profile response");
    guestName=name;confirmedProfile=true;
    $("nickname").value=name;$("nickname").readOnly=true;$("recovery-open").hidden=true;
    try{localStorage.setItem(nameKey,name);}catch{}
  }
  function recoveryControls(active){
    recoveryBusy=active;
    for(const id of ["recovery-issue","recovery-revoke","recovery-redeem","recovery-close","recovery-copy"])$(id).disabled=active;
    $("recovery-input").disabled=active;
  }
  function openRecovery(owner){
    if(busy||recoveryBusy||profileVisibilityBusy)return;
    if(owner&&!confirmedProfile)return;
    if(!owner&&confirmedProfile)return;
    $("recovery-owner").hidden=!owner;$("recovery-restore").hidden=owner;
    $("recovery-output").hidden=true;$("recovery-code").value="";$("recovery-input").value="";
    $("recovery-status").textContent="";recoveryIssueCode=null;
    $("recovery-dialog").showModal();
  }
  $("recovery-open").addEventListener("click",()=>openRecovery(false));
  $("recovery-manage").addEventListener("click",()=>openRecovery(true));
  $("recovery-close").addEventListener("click",()=>{if(!recoveryBusy)$("recovery-dialog").close();});
  $("recovery-dialog").addEventListener("cancel",event=>{if(recoveryBusy)event.preventDefault();});
  $("recovery-dialog").addEventListener("close",()=>{
    $("recovery-code").value="";$("recovery-input").value="";$("recovery-output").hidden=true;recoveryIssueCode=null;
  });
  $("recovery-issue").addEventListener("click",async()=>{
    if(!confirmedProfile||recoveryBusy||!guestToken)return;
    if(!recoveryIssueCode)recoveryIssueCode=randomSecret();
    const code=recoveryIssueCode;
    recoveryControls(true);$("recovery-output").hidden=true;$("recovery-status").textContent="Generating private code…";
    try{
      const result=await rankedApi("recovery_issue",{token:guestToken,code});
      if(result?.issued!==true)throw Error("Could not confirm code");
      $("recovery-code").value=formatRecoveryCode(code);$("recovery-output").hidden=false;recoveryIssueCode=null;
      $("recovery-status").textContent="Code ready. Store it securely; it can be used once.";
    }catch(error){
      if(error.code==="recovery_used"||error.code==="invalid_request")recoveryIssueCode=null;
      $("recovery-status").textContent=error.code==="rate_limited"?error.message:"Code creation not confirmed. Tap Generate recovery code to retry.";
    }finally{recoveryControls(false);}
  });
  $("recovery-revoke").addEventListener("click",async()=>{
    if(!confirmedProfile||recoveryBusy||!guestToken)return;
    recoveryControls(true);$("recovery-status").textContent="Cancelling unused code…";
    try{
      const result=await rankedApi("recovery_revoke",{token:guestToken});
      if(result?.revoked!==true)throw Error("Not confirmed");
      recoveryIssueCode=null;$("recovery-code").value="";$("recovery-output").hidden=true;
      $("recovery-status").textContent="Recovery code cancelled. Previously restored devices remain connected.";
    }catch(error){$("recovery-status").textContent=error.code==="rate_limited"?error.message:"Cancellation not confirmed. Retry.";}
    finally{recoveryControls(false);}
  });
  $("recovery-copy").addEventListener("click",async()=>{
    const code=$("recovery-code").value;if(!code||recoveryBusy)return;
    try{await navigator.clipboard.writeText(code);$("recovery-status").textContent="Private code copied. Do not share it publicly.";}
    catch{$("recovery-code").focus();$("recovery-code").select();$("recovery-status").textContent="Select and copy the private code manually.";}
  });
  $("recovery-redeem").addEventListener("click",async()=>{
    if(confirmedProfile||recoveryBusy||busy)return;
    const code=normalizeRecoveryCode($("recovery-input").value);
    if(!code){$("recovery-status").textContent="Enter a valid recovery code.";return;}
    // Save the NEW device credential before redeeming, so a lost response can be retried.
    // Store only a local hash of the recovery code, never the raw code.
    recoveryControls(true);$("recovery-status").textContent="Restoring your profile…";
    try{
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(code))),x=>x.toString(16).padStart(2,"0")).join("");
      let pending=null;try{pending=JSON.parse(localStorage.getItem(pendingRecoveryKey)||"null");}catch{}
      if(recoveryPending?.digest===digest)pending=recoveryPending;
      const newToken=pending?.digest===digest&&/^[0-9a-f]{64}$/.test(pending?.token||"")?pending.token:randomSecret();
      recoveryPending={digest,token:newToken};
      localStorage.setItem(pendingRecoveryKey,JSON.stringify(recoveryPending));
      const result=await rankedApi("recovery_redeem",{code,new_token:newToken});
      if(result?.restored!==true||!validNickname(result.nickname))throw Error("Invalid recovery response");
      // Do not change the active identity until the server confirms restoration.
      localStorage.setItem(tokenKey,newToken);localStorage.setItem(nameKey,result.nickname);
      try{localStorage.removeItem(pendingRecoveryKey);localStorage.removeItem(requestKey);}catch{}
      recoveryPending=null;guestToken=newToken;confirmGuest(result.nickname);
      $("recovery-input").value="";$("recovery-status").textContent="Profile restored. Your records are ready.";
      $("rank-note").textContent="Restored "+guestName+". Play ranked or resume today's daily challenge.";
      refreshAchievements();refreshBoard();refreshStatsIfCompetitive();
    }catch(error){
      $("recovery-status").textContent=error.code==="recovery_invalid"?"Code is invalid, cancelled or already used.":error.code==="recovery_device_conflict"?"This device credential is already assigned. Use a fresh browser.":"Restore not confirmed. Keep the code and retry on this device.";
    }finally{recoveryControls(false);}
  });
  let profileVersion=0,profileNickname=null,profileVisibility=false,profileVisibilityBusy=false,visibilityVersion=0;
  let shareRunCard=null,shareBadgeCard=null,shareFriendCard=null,activeShare=null,shareBlob=null,shareGeneration=0;
  function setShareRun(card){
    shareRunCard=card;$("share-run").hidden=!card;
  }
  function renderShareCanvas(card,link){
    const canvas=$("share-canvas"),ctx=canvas.getContext("2d");
    if(!ctx)return false;
    const W=1080,H=1080;
    ctx.fillStyle="#f5f1e7";ctx.fillRect(0,0,W,H);
    ctx.fillStyle="#191916";ctx.fillRect(0,0,W,174);ctx.fillRect(0,930,W,150);
    ctx.fillStyle="#d92e2a";ctx.fillRect(0,174,W,12);ctx.fillRect(62,235,18,150);
    const line=(text,x,y,size,colour,max=956,weight=900)=>{
      ctx.fillStyle=colour;ctx.font=weight+" "+size+"px Arial, sans-serif";ctx.textBaseline="alphabetic";
      ctx.fillText(String(text),x,y,max);
    };
    line("HIGHERLOWER.",62,108,75,"#f5f1e7");
    line("PREMIER LEAGUE / FOOTBALL QUIZ",64,147,24,"#f5f1e7",950,700);
    line(card.label,106,278,35,"#d92e2a");
    line(card.name,106,360,56,"#191916",900);
    line(card.value,62,655,252,"#191916",956);
    ctx.fillStyle="#191916";ctx.fillRect(62,690,956,4);
    line(card.detail,62,760,38,"#191916");
    const words=card.extra.split(" ");let row="",y=818;
    ctx.font="700 29px Arial, sans-serif";
    for(const word of words){
      const next=row?row+" "+word:word;
      if(row&&ctx.measureText(next).width>950){line(row,62,y,29,"#191916",956,700);y+=39;row=word;}else row=next;
    }
    if(row)line(row,62,y,29,"#191916",956,700);
    line("CAN YOU BEAT IT?",62,994,34,"#f5f1e7");
    line(new URL(link).host,62,1040,26,"#f5f1e7",956,700);
    canvas.setAttribute("aria-label",card.label+": "+card.name+", "+card.value+". "+card.detail);
    return true;
  }
  function openScorecard(card){
    if(!card)return;
    const link=scorecardLink(location.origin,location.pathname,card);
    activeShare={card,link,text:card.text+"\n"+link};
    shareBlob=null;const version=++shareGeneration;
    $("share-text").value=activeShare.text;
    $("share-status").textContent="";
    $("share-download").disabled=true;
    $("share-native").hidden=typeof navigator.share!=="function";
    const canvas=$("share-canvas");canvas.hidden=true;
    try{
      if(renderShareCanvas(card,link)){
        canvas.hidden=false;
        canvas.toBlob(blob=>{
          if(version!==shareGeneration)return;
          shareBlob=blob;$("share-download").disabled=!blob;
          if(!blob)$("share-status").textContent="Image unavailable. You can still copy the text.";
        },"image/png");
      }else $("share-status").textContent="Image preview unavailable. You can still copy the text.";
    }catch{$("share-status").textContent="Image unavailable. You can still copy the text.";}
    const dialog=$("share-dialog");if(!dialog.open)dialog.showModal();
  }
  async function copyScorecard(){
    if(!activeShare)return;
    try{await navigator.clipboard.writeText(activeShare.text);$("share-status").textContent="Score and game link copied.";}
    catch{$("share-text").focus();$("share-text").select();$("share-status").textContent="Select and copy the score text.";}
  }
  function saveScorecard(){
    if(!shareBlob||!activeShare)return;
    const url=URL.createObjectURL(shareBlob),a=document.createElement("a");
    a.href=url;a.download="higherlower-"+activeShare.card.kind+".png";
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
    $("share-status").textContent="Image save requested.";
  }
  async function shareScorecard(){
    if(!activeShare||typeof navigator.share!=="function")return;
    const current=activeShare;
    try{
      let payload={title:"HigherLower",text:current.card.text,url:current.link};
      if(shareBlob&&typeof File==="function"&&typeof navigator.canShare==="function"){
        const file=new File([shareBlob],"higherlower-"+current.card.kind+".png",{type:"image/png"});
        const withImage={...payload,files:[file]};
        if(navigator.canShare(withImage))payload=withImage;
      }
      await navigator.share(payload);
    }catch(error){if(error.name!=="AbortError")$("share-status").textContent="Sharing unavailable. Use Save image or Copy text.";}
  }
  $("share-run").addEventListener("click",()=>openScorecard(shareRunCard));
  $("share-badges").addEventListener("click",()=>openScorecard(shareBadgeCard));
  $("share-friend-result").addEventListener("click",()=>openScorecard(shareFriendCard));
  $("share-close").addEventListener("click",()=>$("share-dialog").close());
  $("share-copy").addEventListener("click",copyScorecard);
  $("share-download").addEventListener("click",saveScorecard);
  $("share-native").addEventListener("click",shareScorecard);
  function updateFriendLink(){
    const has=!!friendId;
    $("friend-invite").hidden=!has;$("friend-join").hidden=!has;$("friend-join").disabled=busy||!has||!catalogueCount;
    if(!has)return;
    const url=new URL(location.pathname,location.origin);url.searchParams.set("challenge",friendId);
    $("friend-link").value=url.href;$("friend-share").hidden=typeof navigator.share!=="function";
  }
  function renderFriendResult(data){
    const result=friendResult(data);
    shareFriendCard=buildShareCard("friend",{id:friendId,result});$("share-friend-result").hidden=!shareFriendCard;
    $("friend-result").hidden=false;$("friend-result-title").textContent=result.title;
    const grid=$("friend-players");grid.replaceChildren();
    for(const player of result.players){
      const card=document.createElement("article");card.className="friend-player";card.dataset.winner=String(player.winner);
      const role=document.createElement("small");role.textContent=player.slot===1?"Host":"Guest";
      const name=document.createElement("strong");name.textContent=player.nickname;
      const value=document.createElement("div");value.className="friend-score";value.textContent=player.score===null?"—":player.score+"/10";
      const status=document.createElement("p");status.textContent=player.winner?"Winner":!player.joined?"Not joined":player.finished?"Completed":"Playing";
      card.append(role,name,value,status);grid.append(card);
    }
    const expiry=new Date(data.expires_at);
    $("friend-expiry").textContent=Number.isFinite(expiry.getTime())?"Play until "+new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeStyle:"short",timeZone:"Europe/London"}).format(expiry)+" UK time.":"";
    $("friend-status").textContent=result.complete?"Both players have finished. Share this link to see the result.":data.state==="expired"?"This invitation is no longer playable.":"Scores are revealed when both players finish.";
  }
  async function refreshFriendStatus(){
    if(!friendId)return;
    const id=friendId,version=++friendStatusVersion;
    $("friend-refresh").disabled=true;
    try{
      const data=await rankedApi("friend_status",{challenge_id:id});
      if(version!==friendStatusVersion||id!==friendId)return;
      renderFriendResult(data);
    }catch(error){if(version===friendStatusVersion)$("friend-status").textContent=error.message||"Could not load the challenge. Try again.";}
    finally{if(version===friendStatusVersion)$("friend-refresh").disabled=false;}
  }
  async function copyFriendLink(){
    const field=$("friend-link");if(!field.value)return;
    try{await navigator.clipboard.writeText(field.value);$("friend-status").textContent="Invitation link copied. Send it to your friend.";}
    catch{field.focus();field.select();$("friend-status").textContent="Select and copy the invitation link.";}
  }
  async function shareFriendLink(){
    if(!friendId||typeof navigator.share!=="function")return;
    try{await navigator.share({title:"HigherLower challenge",text:"Can you beat me in HigherLower? Same 10 questions, one attempt each.",url:$("friend-link").value});}
    catch(error){if(error.name!=="AbortError")copyFriendLink();}
  }
  async function startFriend(create){
    if(busy||recoveryBusy||(!create&&!friendId))return;
    const nickname=$("nickname").value.trim();
    if(!validNickname(nickname)){$("friend-status").textContent=errors.invalid_profile+" Enter it in Ranked play."; $("nickname").focus();return;}
    if(!guestToken)guestToken=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,"0")).join("");
    try{
      localStorage.setItem(tokenKey,guestToken);localStorage.setItem(nameKey,nickname);
      if(create){
        const pending=JSON.parse(localStorage.getItem(requestKey)||"null");
        friendRequest=pending?.token===guestToken&&parseChallengeId(pending?.id)?pending.id:crypto.randomUUID();
        localStorage.setItem(requestKey,JSON.stringify({token:guestToken,id:friendRequest}));
      }
    }catch{$("friend-status").textContent="Enable browser storage to save your challenge.";return;}
    lockControls(true);setButtons(false);
    $("friend-status").textContent=create?"Creating your invitation…":"Opening your attempt…";
    try{
      const data=await rankedApi(create?"friend_create":"friend_join",{token:guestToken,nickname,...(create?{request_id:friendRequest}:{challenge_id:friendId})});
      const id=parseChallengeId(data.challenge_id);
      if(!id||typeof data.nickname!=="string"||!parseChallengeId(data.run_id)||(!data.finished&&!data.expired&&!data.question))throw Error("Invalid challenge response");
      confirmGuest(data.nickname);
      try{if(create)localStorage.removeItem(requestKey);}catch{}
      friendId=id;friendStatusVersion++;friendRequest=null;setShareRun(null);updateFriendLink();
      const url=new URL(location.href);url.searchParams.set("challenge",id);history.replaceState(null,"",url.href);
      $("friend-panel").open=true;renderFriendResult(data.status);
      ranked=true;daily=false;friend=true;dailyDay="";runId=data.run_id;score=data.score;best=10;mode="mixed";
      $("mode").value="mixed";$("best-label").textContent="Target";$("practice-start").hidden=false;$("rank-start").textContent="Play ranked";
      $("rank-note").textContent="Friend challenge as "+guestName+". This score is separate from public rankings.";
      $("status").hidden=true;$("ready-actions").hidden=true;$("game").hidden=false;updateScores();
      if(data.finished||data.expired){
        stopClock();phase="finished";rankedQuestion=null;pendingQuestion=null;pendingGuess=null;setButtons(false);
        $("next").hidden=true;$("again").hidden=true;$("restart").hidden=true;$("category").textContent=data.expired&&!data.finished?"Challenge expired":"Challenge complete";
        $("category").previousElementSibling.textContent="Your result";$("left-name").textContent=guestName;$("right-name").textContent="Target";
        renderPortrait("left",guestName,false);renderPortrait("right","Target",false,"10");$("left-value").textContent=score;$("right-value").textContent="10";
        $("left-label").textContent="Correct answers";$("right-label").textContent="Maximum";
        $("game").removeAttribute("data-outcome");showFeedback("Your score: "+score+"/10. Check the challenge result below.");dailyProgress();revealGame();
      }else showRankedQuestion(data.question,data.time_left_ms);
      refreshFriendStatus();refreshAchievements();refreshStatsIfCompetitive();
    }catch(error){
      if(error.code==="name_taken"&&!confirmedProfile){guestName="";try{localStorage.removeItem(nameKey);}catch{}$("nickname").readOnly=false;}
      $("friend-status").textContent=error.message||"Could not open challenge.";
      if(phase==="guess"){if(pendingGuess){$("higher").disabled=pendingGuess!=="higher";$("lower").disabled=pendingGuess!=="lower";}else setButtons(true);}
    }finally{lockControls(false);}
  }
  async function answerFriend(guess){
    if(busy||phase!=="guess"||!rankedQuestion||pendingGuess&&pendingGuess!==guess)return;
    stopClock(false);pendingGuess=guess;lockControls(true);setButtons(false);showFeedback(guess==="timeout"?"Time’s up — saving result…":"Checking answer…");
    let advanceAfterAnswer=false;
    try{
      const data=await rankedApi("friend_answer",{token:guestToken,run_id:runId,round_id:rankedQuestion.id,guess});
      $("right-value").textContent=formatValue(data.revealed_value,rankedQuestion.metric);
      $("game").dataset.outcome=data.correct?"correct":"incorrect";
      const milestone=streakMilestone(score,data.score,data.correct);
      score=data.score;updateScores();pendingGuess=null;pendingQuestion=data.next_ready===true;phase=data.finished?"finished":"revealed";dailyProgress();
      $("next").hidden=data.finished;$("restart").hidden=true;$("again").hidden=true;
      $("next").textContent="Next player →";
      showFeedback(data.timed_out?"Time’s up! Challenge score: "+score+"/10.":data.finished?"Your challenge score: "+score+"/10. Check the result below.":"Correct! "+score+"/10.",data.correct?"good":"bad",milestone);
      advanceAfterAnswer=data.correct===true&&!data.finished&&pendingQuestion;
      refreshStatsIfCompetitive();
      if(data.finished)refreshFriendStatus();
    }catch(error){
      if(["run_expired","round_answered","invalid_answer","challenge_expired","challenge_finished"].includes(error.code)){
        phase="finished";$("next").hidden=true;$("again").hidden=true;$("restart").hidden=true;dailyProgress();showFeedback(error.message+" Use Join / resume above to check your attempt.","bad");refreshFriendStatus();
      }else{
        showFeedback(error.code==="rate_limited"?error.message:"Answer not confirmed. Tap the same answer to retry.","bad");$("higher").disabled=guess!=="higher";$("lower").disabled=guess!=="lower";if(guess==="timeout"){$("next").hidden=false;$("next").textContent="Retry saving result";}
      }
    }finally{lockControls(false);if(advanceAfterAnswer)scheduleCorrectReveal();}
  }
  $("friend-create").addEventListener("click",()=>startFriend(true));
  $("friend-join").addEventListener("click",()=>startFriend(false));
  $("friend-copy").addEventListener("click",copyFriendLink);
  $("friend-share").addEventListener("click",shareFriendLink);
  $("friend-refresh").addEventListener("click",refreshFriendStatus);
  if(friendId){$("friend-panel").open=true;updateFriendLink();refreshFriendStatus();}
  let achievementRequest=0, achievementCodes=null, achievementIdentity=null, pendingAchievementRefresh=false, achievementBusy=false;
  function renderAchievements(state=null){
    const grid=$("achievement-grid");grid.replaceChildren();
    for(const [code,symbol,name,requirement,threshold] of ACHIEVEMENTS){
      const card=document.createElement("article");card.className="achievement-card";
      const unlocked=state?.earned.has(code);card.dataset.state=unlocked?"earned":state?"locked":"unknown";
      const icon=document.createElement("span");icon.className="achievement-symbol";icon.setAttribute("aria-hidden","true");icon.textContent=symbol;
      const title=document.createElement("h3");title.textContent=name;
      const rule=document.createElement("p");rule.textContent=requirement;
      const detail=document.createElement("p");detail.className="achievement-state";
      if(unlocked){
        const date=new Date(state.earned.get(code));
        detail.textContent="Unlocked"+(Number.isFinite(date.getTime())?" · "+new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"Europe/London"}).format(date):"");
      }else if(state){
        detail.textContent=threshold!==null?Math.min(state.peak,threshold)+"/"+threshold+" · Locked":code==="regular"?state.days+"/7 days · Locked":"Locked";
      }else detail.textContent="Not checked";
      card.append(icon,title,rule,detail);grid.append(card);
    }
    $("achievement-count").textContent=(state?state.earned.size:"—")+" / "+ACHIEVEMENTS.length;
    $("achievement-progress").hidden=!state;
    if(state){
      $("achievement-track").setAttribute("aria-valuenow",String(state.earned.size));
      $("achievement-fill").style.width=(state.earned.size/ACHIEVEMENTS.length*100)+"%";
      $("achievement-streak").textContent="Best competitive streak: "+state.peak+" · Consecutive playing days: "+state.days+"/7";
    }
  }
  async function refreshAchievements(){
    if(!guestToken){
      $("achievement-status").textContent="Choose a nickname and play ranked or daily mode to begin collecting badges.";
      return;
    }
    if(achievementBusy){pendingAchievementRefresh=true;return;}
    achievementBusy=true;pendingAchievementRefresh=false;
    const request=++achievementRequest, identity=guestToken, visibilityAtRequest=visibilityVersion;
    if(achievementIdentity!==identity){achievementIdentity=identity;achievementCodes=null;}
    $("achievement-refresh").disabled=true;
    $("achievement-status").textContent="Loading your trophy cabinet…";
    try{
      const data=await rankedApi("achievements",{token:identity});
      if(request!==achievementRequest||identity!==guestToken)return;
      if(!Array.isArray(data.earned)||typeof data.nickname!=="string")throw Error("Invalid achievement response");
      confirmGuest(data.nickname);
      const state=achievementState(data,achievementCodes);
      achievementCodes=new Set(state.earned.keys());
      renderAchievements(state);
      $("profile-settings").hidden=false;
      if(!profileVisibilityBusy&&visibilityAtRequest===visibilityVersion){profileVisibility=data.public_profile_details===true;$("profile-visibility").checked=profileVisibility;}
      shareBadgeCard=buildShareCard("badges",{nickname:data.nickname,codes:[...state.earned.keys()]});$("share-badges").hidden=!shareBadgeCard;
      $("achievement-status").textContent=data.nickname+" · "+state.earned.size+" of "+ACHIEVEMENTS.length+" badges unlocked";
      if(state.newlyEarned.length){
        const titles=ACHIEVEMENTS.filter(a=>state.newlyEarned.includes(a[0])).map(a=>a[1]+" "+a[2]);
        $("achievement-notice-text").textContent="Achievement unlocked: "+titles.join(" · ");
        $("achievement-notice").hidden=false;
      }
    }catch(error){
      if(request===achievementRequest&&identity===guestToken&&error.code==="invalid_profile"&&!confirmedProfile){guestName="";$("nickname").readOnly=false;$("recovery-open").disabled=false;$("recovery-open").hidden=false;}
      if(request===achievementRequest)$("achievement-status").textContent=error.code==="invalid_profile"?"Start a ranked or daily game to create your trophy cabinet.":"Could not load achievements. Tap Refresh to try again.";
    }finally{
      achievementBusy=false;$("achievement-refresh").disabled=false;
      if(pendingAchievementRefresh){pendingAchievementRefresh=false;refreshAchievements();}
    }
  }
  $("achievement-refresh").addEventListener("click",refreshAchievements);
  $("achievement-dismiss").addEventListener("click",()=>{$("achievement-notice").hidden=true;});
  renderAchievements();
  if(guestToken)refreshAchievements();
  function profileText(tag,value,className){
    const el=document.createElement(tag);el.textContent=String(value);if(className)el.className=className;return el;
  }
  function renderPublicProfile(data){
    if(!validNickname(data?.nickname))throw Error("Invalid profile");
    profileNickname=data.nickname;$("profile-name").textContent=data.nickname;
    const scores=$("profile-scores");scores.replaceChildren();
    for(const [name,value] of [["All-time best",data.all_time],["This week",data.weekly],["This month",data.monthly],["Today's daily",data.daily===null?"—":data.daily+"/10"]]){
      const stat=document.createElement("div");stat.className="profile-stat";stat.append(profileText("small",name),profileText("strong",value));scores.append(stat);
    }
    const details=$("profile-details");details.replaceChildren();
    if(!data.details){details.append(profileText("p","This player shares leaderboard scores only."));}
    else{
      const x=data.details;
      details.append(profileText("h3","Playing record"),profileText("p",(x.playing_streak||0)+" consecutive playing days · "+(x.daily_completed||0)+" completed daily challenges · "+(x.daily_perfect||0)+" perfect days"));
      details.append(profileText("h3","Achievements"));
      const badges=document.createElement("div");badges.className="profile-badges";
      const earned=ACHIEVEMENTS.filter(a=>Array.isArray(x.earned)&&x.earned.includes(a[0]));
      for(const a of earned)badges.append(profileText("span",a[1]+" "+a[2],"profile-badge"));
      details.append(earned.length?badges:profileText("p","No badges earned yet."));
      details.append(profileText("h3","Friend challenges"));
      const record=x.friend_record||{};
      details.append(profileText("p",(record.played||0)+" played · "+(record.wins||0)+" won · "+(record.draws||0)+" drawn · "+(record.losses||0)+" lost"));
      details.append(profileText("h3","Recent daily results"));
      if(Array.isArray(x.daily_history)&&x.daily_history.length){
        const table=document.createElement("table");table.className="profile-history";
        const head=document.createElement("thead"),header=document.createElement("tr");
        header.append(profileText("th","UK date"),profileText("th","Score"));head.append(header);table.append(head);
        const body=document.createElement("tbody");
        for(const item of x.daily_history.slice(0,30)){
          const row=document.createElement("tr");row.append(profileText("td",item.day),profileText("td",item.score+"/10"));body.append(row);
        }
        table.append(body);details.append(table);
      }else details.append(profileText("p","No completed daily results yet."));
    }
    $("profile-body").hidden=false;$("profile-status").textContent="Public leaderboard records";
  }
  async function openProfile(nickname){
    if(!validNickname(nickname))return;
    const version=++profileVersion;profileNickname=null;
    $("profile-name").textContent=nickname;$("profile-body").hidden=true;$("profile-status").textContent="Loading player profile…";
    const dialog=$("profile-dialog");if(!dialog.open)dialog.showModal();
    try{
      const data=await rankedApi("public_profile",{nickname});
      if(version!==profileVersion||!dialog.open)return;
      renderPublicProfile(data);
    }catch(error){if(version===profileVersion)$("profile-status").textContent=error.code==="profile_missing"?"Player profile not found.":"Could not load the profile. Close and try again.";}
  }
  $("profile-close").addEventListener("click",()=>$("profile-dialog").close());
  $("profile-dialog").addEventListener("close",()=>{profileVersion++;profileNickname=null;});
  $("profile-copy").addEventListener("click",async()=>{
    const link=publicProfileLink(location.origin,location.pathname,profileNickname);if(!link)return;
    try{await navigator.clipboard.writeText(link);$("profile-status").textContent="Profile link copied.";}
    catch{$("profile-status").textContent=link;}
  });
  $("profile-mine").addEventListener("click",()=>openProfile(guestName));
  $("profile-visibility").addEventListener("change",async()=>{
    if(!guestToken||profileVisibilityBusy)return;
    const desired=$("profile-visibility").checked;
    profileVisibilityBusy=true;visibilityVersion++;$("profile-visibility").disabled=true;
    $("profile-settings-status").textContent="Saving visibility…";
    try{
      const result=await rankedApi("profile_visibility",{token:guestToken,show_details:desired});
      if(typeof result.public_profile_details!=="boolean")throw Error("Invalid visibility");
      profileVisibility=result.public_profile_details;
      $("profile-settings-status").textContent=profileVisibility?"Detailed profile is public.":"Only leaderboard scores are public.";
    }catch{$("profile-settings-status").textContent="Could not confirm visibility change. Refresh your trophy cabinet to check.";}
    finally{profileVisibilityBusy=false;visibilityVersion++;$("profile-visibility").checked=profileVisibility;$("profile-visibility").disabled=false;refreshAchievements();}
  });
  const linkedProfile=new URLSearchParams(location.search).get("profile");
  if(validNickname(linkedProfile))openProfile(linkedProfile);
  async function refreshBoard(){
    const version=++boardVersion;
    $("board-status").textContent="Loading leaderboard…";
    try{
      const isDaily=boardMode==="daily";
      const isPeriod=boardMode==="weekly"||boardMode==="monthly";
      const result=isPeriod?await rankedApi("period_board",{period:boardMode}):await rankedApi(isDaily?"daily_board":"board");
      const entries=isDaily||isPeriod?result.entries:result;
      if(version!==boardVersion)return;
      if(!Array.isArray(entries))throw Error("Invalid leaderboard");
      $("board-tag").textContent=isDaily?result.day+" · Up to 10 points · UK midnight reset":isPeriod?result.start_date+" to "+result.end_date+" · Ranked streaks":"Mixed statistics / Top 100";
      const tbody=$("board-rows");tbody.replaceChildren();
      for(const entry of entries){
        const row=document.createElement("tr");
        if(guestName&&entry.nickname.toLowerCase()===guestName.toLowerCase())row.className="mine";
        for(const [index,value] of [entry.rank,entry.nickname,entry.score].entries()){
          const cell=document.createElement("td");
          if(index===1&&validNickname(value)){
            const button=profileText("button",value,"profile-link");button.type="button";button.addEventListener("click",()=>openProfile(value));cell.append(button);
          }else cell.textContent=String(value);
          row.append(cell);
        }
        tbody.append(row);
      }
      $("board-table").hidden=!entries.length;
      $("board-status").textContent=entries.length?"Highest streak first. Equal scores are ordered by who reached them first.":"No scores yet. Be the first on the leaderboard!";
    }catch{if(version===boardVersion)$("board-status").textContent="Could not load leaderboard. Tap Refresh to try again.";}
  }
  function selectBoard(value){boardMode=value;$("board-period").textContent={all:"All-time",daily:"Daily",weekly:"Weekly",monthly:"Monthly"}[value];for(const key of ["all","daily","weekly","monthly"])$("board-"+key).setAttribute("aria-pressed",String(value===key));$("board-table").hidden=true;$("board-tag").textContent="Loading selected rankings…";refreshBoard();}
  function dailyProgress(){ $("daily-progress").hidden=!daily&&!friend; if(friend)$("daily-progress").textContent="Friend challenge · "+score+"/10 correct · "+(phase==="finished"?"Attempt complete":"One attempt"); else if(daily)$("daily-progress").textContent=dailyDay+" · "+score+"/10 correct · "+(phase==="finished"?"Attempt complete":"One attempt today"); }
  function lockControls(active){
    if(active){autoEligible=false;autoAdvance.stop();}
    busy=active;$("practice-play").disabled=active||!catalogueCount;$("recovery-open").disabled=active||(!confirmedProfile&&!!guestName);$("recovery-manage").disabled=active;$("rank-start").disabled=active||!catalogueCount;$("daily-start").disabled=active||!catalogueCount;$("friend-create").disabled=active||!catalogueCount;$("friend-join").disabled=active||!friendId||!catalogueCount;
    $("practice-start").disabled=active;$("mode").disabled=active||ranked||!catalogueCount;
    for(const id of ["next","again","restart"])$(id).disabled=active;
  }
  // Do not start a countdown until the player explicitly opens a game.
  function revealGame(){
    $("status").hidden=true;$("ready-actions").hidden=true;$("game").hidden=false;
    const game=$("game");
    game.focus({preventScroll:true});
    // New rounds are only rendered after a play/next/restart action or a
    // confirmed correct answer with automatic progression enabled.
    // Instant scrolling avoids using up the answer window during an animation.
    const top=game.getBoundingClientRect().top;
    const mobile=matchMedia("(max-width: 650px)").matches;
    if(mobile||top<0||top>window.innerHeight*.35)game.scrollIntoView({block:"start",behavior:"instant"});
  }
  function showRankedQuestion(q,timeLeft){
    rankedQuestion=q;pendingQuestion=null;pendingGuess=null;phase="guess";$("next").textContent="Next player →";setShareRun(null);delete $("game").dataset.outcome;
    $("category").textContent=label(q.metric);
    $("category").previousElementSibling.textContent=BIO.has(q.metric)?"Compare their player profiles":"Compare their Premier League";
    $("left-name").textContent=q.a_name;$("right-name").textContent=q.b_name;
    renderPortrait("left",q.a_name);renderPortrait("right",q.b_name);
    $("left-value").textContent=formatValue(q.a_value,q.metric);$("right-value").textContent="?";
    $("left-label").textContent=label(q.metric);$("right-label").textContent=label(q.metric);
    $("next").hidden=true;$("again").hidden=true;$("restart").hidden=daily||friend;setButtons(true);showFeedback("");dailyProgress();revealGame();startClock(timeLeft);
  }
  async function startRanked(wantDaily=false){
    if(busy||recoveryBusy)return;
    const nickname=$("nickname").value.trim();
    if(!validNickname(nickname)){$("rank-note").textContent=errors.invalid_profile;return;}
    if(!guestToken){
      guestToken=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,"0")).join("");
    }
    // Save ownership token and chosen name before sending. Retry the same profile on lost responses.
    try{localStorage.setItem(tokenKey,guestToken);localStorage.setItem(nameKey,nickname);}catch{
      $("rank-note").textContent="Enable browser storage to save a ranked profile. Practice is still available.";return;
    }
    lockControls(true);setButtons(false);$("rank-note").textContent=wantDaily?"Opening daily challenge…":"Starting ranked game…";
    try{
      const data=await rankedApi(wantDaily?"daily_start":"start",{token:guestToken,nickname});
      confirmGuest(data.nickname);
      setShareRun(null);ranked=true;daily=wantDaily;friend=false;$("best-label").textContent="Best";dailyDay=data.day||"";mode="mixed";$("mode").value="mixed";runId=data.run_id;score=data.score;best=data.best;
       $("practice-start").hidden=false;$("rank-start").textContent=daily?"Play ranked":"New ranked game";
      $("rank-note").textContent=daily?"Daily challenge as "+guestName+". One attempt; progress resumes if you return.":"Ranked as "+guestName+". Best streak saves to your profile.";
      $("status").hidden=true;$("ready-actions").hidden=true;$("game").hidden=false;updateScores();selectBoard(daily?"daily":"all");refreshAchievements();refreshStatsIfCompetitive();
      if(data.finished){stopClock();phase="finished";setButtons(false);$("next").hidden=true;$("again").hidden=true;$("restart").hidden=true;$("category").textContent="Daily challenge complete";$("category").previousElementSibling.textContent="Today's result";$("left-name").textContent=guestName;$("right-name").textContent="Your score";renderPortrait("left",guestName,false);renderPortrait("right","Target",false,"10");$("left-value").textContent=score;$("right-value").textContent="/10";$("left-label").textContent="Correct answers";$("right-label").textContent="Maximum";delete $("game").dataset.outcome;showFeedback("You have already played today. Return after midnight UK time.","good");dailyProgress();setShareRun(buildShareCard("daily",{nickname:guestName,score,day:dailyDay}));revealGame();}
      else showRankedQuestion(data.question,data.time_left_ms);
    }catch(e){
      if(e.code==="name_taken"&&!confirmedProfile){guestName="";try{localStorage.removeItem(nameKey);}catch{}$("nickname").readOnly=false;}
      $("rank-note").textContent=e.message||"Could not start ranked play.";
      if(phase==="guess"){
        if(pendingGuess){$("higher").disabled=pendingGuess!=="higher";$("lower").disabled=pendingGuess!=="lower";}
        else setButtons(true);
      }
    }finally{lockControls(false);}
  }
  async function rankedAnswer(guess){
    if(friend)return answerFriend(guess);
    if(busy||phase!=="guess"||!rankedQuestion)return;
    if(pendingGuess&&pendingGuess!==guess)return;
    stopClock(false);pendingGuess=guess;lockControls(true);setButtons(false);showFeedback(guess==="timeout"?"Time’s up — saving result…":"Checking answer…");
    let advanceAfterAnswer=false;
    try{
      const data=await rankedApi(daily?"daily_answer":"answer",{token:guestToken,run_id:runId,round_id:rankedQuestion.id,guess});
      $("right-value").textContent=formatValue(data.revealed_value,rankedQuestion.metric);
      $("game").dataset.outcome=data.correct?"correct":"incorrect";
      const milestone=streakMilestone(score,data.score,data.correct);
      score=data.score;best=data.best;updateScores();pendingGuess=null;pendingQuestion=data.next_ready===true;
      phase=data.finished?"finished":"revealed";dailyProgress();
      if(data.finished){$("again").hidden=daily;$("restart").hidden=true;$("next").hidden=true;showFeedback(data.timed_out?"Time’s up! "+(daily?"Daily score: "+score+"/10.":"Your streak: "+score+"."):daily?"Daily challenge complete: "+score+"/10. Return tomorrow.":data.correct?"All questions completed! Final streak: "+score+".":"Game over! Your streak: "+score+". Best: "+best+".",data.correct?"good":"bad",milestone);}
      else{$("next").hidden=false;$("next").textContent="Next player →";showFeedback(daily?"Correct! "+score+"/10.":data.new_best?"Correct! New public personal best: "+best+".":"Correct! Keep the streak going.","good",milestone);}
      advanceAfterAnswer=data.correct===true&&!data.finished&&pendingQuestion;
      if(data.finished)setShareRun(buildShareCard(daily?"daily":"ranked",{nickname:guestName,score,best,day:dailyDay}));
      if(data.correct||data.finished)refreshBoard();
      refreshAchievements();
      refreshStatsIfCompetitive();
    }catch(e){
      if(["run_expired","round_answered","invalid_profile","invalid_answer","daily_expired","daily_finished"].includes(e.code)){
        phase="finished";$("again").hidden=daily;$("restart").hidden=true;dailyProgress();showFeedback(e.message,"bad");
      }else{
        showFeedback(e.code==="rate_limited"?e.message:"Answer not confirmed. Tap the same answer to retry.","bad");
        $("higher").disabled=guess!=="higher";$("lower").disabled=guess!=="lower";if(guess==="timeout"){$("next").hidden=false;$("next").textContent="Retry saving result";}
      }
    }finally{lockControls(false);if(advanceAfterAnswer)scheduleCorrectReveal();}
  }
  function practice(){
    if(busy)return;
    setShareRun(null);ranked=false;daily=false;friend=false;$("best-label").textContent="Best";dailyProgress();runId=null;pendingGuess=null;pendingQuestion=null;
    $("mode").disabled=false;$("practice-start").hidden=true;$("rank-start").textContent="Play ranked";
    $("rank-note").textContent="Practice mode · scores stay on this device. Select Play ranked to join the public leaderboard.";start();
  }
  $("rank-start").addEventListener("click",()=>startRanked(false));
  $("daily-start").addEventListener("click",()=>startRanked(true));
  $("board-all").addEventListener("click",()=>selectBoard("all"));
  $("board-daily").addEventListener("click",()=>selectBoard("daily"));
  $("board-weekly").addEventListener("click",()=>selectBoard("weekly"));
  $("board-monthly").addEventListener("click",()=>selectBoard("monthly"));
  $("nickname").addEventListener("keydown",e=>{if(e.key==="Enter"&&!$("rank-start").disabled)startRanked();});
  $("practice-start").addEventListener("click",practice);
  $("board-refresh").addEventListener("click",refreshBoard);
  refreshBoard();
  const readBest=()=>{try{const x=Number(localStorage.getItem("higherlower-pilot-best-v1-"+mode));return Number.isSafeInteger(x)&&x>=0?x:0;}catch{return 0;}};
  const saveBest=()=>{try{localStorage.setItem("higherlower-pilot-best-v1-"+mode,String(best));}catch{/* storage may be disabled */}};
  function updateScores() {$("score").textContent=score;$("best").textContent=best;}
  function setButtons(active) {$("higher").disabled=!active;$("lower").disabled=!active;}
  function showFeedback(text,kind="",milestone=null) {
    const feedback=$("feedback"),game=$("game"),streak=$("score");
    delete game.dataset.milestone;delete streak.dataset.milestone;
    feedback.className="message"+(kind?" "+kind:"");
    if(!milestone||kind!=="good"){feedback.textContent=text;return;}
    const chip=document.createElement("span"),symbol=document.createElement("span");
    chip.className="milestone-chip";symbol.className="milestone-symbol";
    symbol.setAttribute("aria-hidden","true");symbol.textContent=milestone.symbol;
    chip.append(symbol,document.createTextNode(milestone.streak+" in a row · "+milestone.title));
    feedback.replaceChildren(chip,document.createTextNode(" "+text));
    game.dataset.milestone=streak.dataset.milestone=String(milestone.streak);
  }
  function finish(message) {autoAdvance.stop();stopClock();phase="finished";setButtons(false);$("next").hidden=true;$("again").hidden=false;$("restart").hidden=true;showFeedback(message);}
  async function display(previous=null) {
    if(busy)return;
    if(used.size>=1000){finish("Maximum run reached. Final score: "+score+".");return;}
    const opening=$("game").hidden;
    if(opening)$("load-message").textContent="Loading a fresh matchup…";
    stopClock();lockControls(true);phase="loading";setButtons(false);$("next").hidden=true;$("again").hidden=true;showFeedback("Loading a fresh matchup…");
    try{
      const q=await rankedApi("practice_round",{used:[...used],previous,recent:practiceRecent,mode});
      if(q===null){finish("No unused matchups left. Final score: "+score+".");return;}
      if(!q||typeof q.a_name!=="string"||typeof q.b_name!=="string"||typeof q.a_slug!=="string"||typeof q.b_slug!=="string"||q.a_slug===q.b_slug||!Number.isFinite(q.a_value)||!Number.isFinite(q.b_value)||q.a_value===q.b_value||!METRICS.some(([m])=>m===q.metric)||typeof q.pair_key!=="string"||used.has(q.pair_key))throw Error("Invalid question");
      round=q;used.add(q.pair_key);
      practiceRecent=recentPracticePairs([...practiceRecent,q.pair_key]);
      try{localStorage.setItem(practiceHistoryKey,JSON.stringify(practiceRecent));}catch{}
      phase="guess";delete $("game").dataset.outcome;
      $("category").textContent=label(q.metric);
      $("category").previousElementSibling.textContent=BIO.has(q.metric)?"Compare their player profiles":"Compare their Premier League";
      $("left-name").textContent=q.a_name;$("right-name").textContent=q.b_name;
      renderPortrait("left",q.a_name);renderPortrait("right",q.b_name);
      $("left-value").textContent=formatValue(q.a_value,q.metric);$("right-value").textContent="?";
      $("left-label").textContent=label(q.metric);$("right-label").textContent=label(q.metric);
      setButtons(true);$("next").hidden=true;$("again").hidden=true;$("restart").hidden=false;showFeedback("");revealGame();startClock();
    }catch(error){
      if(opening){phase="practice_ready";$("load-message").textContent="Could not load a question. Press Play practice to retry.";$("ready-actions").hidden=false;return;}
      phase="practice_retry";setButtons(false);$("next").hidden=false;$("next").textContent="Retry question";
      $("restart").hidden=false;showFeedback("Could not load a question. Tap Retry question to continue.","bad");
      practiceRetryPrevious=previous;
    }finally{lockControls(false);}
  }
  let practiceRetryPrevious=null;
  function start() {if(busy)return;if(friend)return startFriend(false);if(ranked)return startRanked(daily);mode=$("mode").value;score=0;best=readBest();round=null;used=new Set();practiceRetryPrevious=null;updateScores();display();}
  function answer(guess) {
    if(busy||phase!=="guess")return;
    if(!pendingGuess&&roundDeadline!==null&&remainingRoundTime(roundDeadline,performance.now())===0)guess="timeout";
    if(ranked)return rankedAnswer(guess);
    if(busy||phase!=="guess"||!round)return;
    stopClock(false);phase="revealed";setButtons(false);
    $("right-value").textContent=formatValue(round.b_value,round.metric);
    const correct=guess!=="timeout"&&(guess==="higher"?round.b_value>round.a_value:round.b_value<round.a_value);
    recordLocalPracticeStat(round.metric,correct,guess==="timeout");
    $("game").dataset.outcome=correct?"correct":"incorrect";
    if(correct) {
      const milestone=streakMilestone(score,score+1,true);
      score++;if(score>best){best=score;saveBest();}updateScores();
      if(score>=1000){finish("Maximum run reached. Final score: "+score+".");return;}
      showFeedback("Correct! Keep the streak going.","good",milestone);$("next").textContent="Next player →";$("next").hidden=false;scheduleCorrectReveal();
    } else {
      phase="finished";showFeedback((guess==="timeout"?"Time’s up! ":"Game over! ")+"Your streak: "+score+".","bad");
      $("again").hidden=false;$("restart").hidden=true;
    }
  }
  $("higher").addEventListener("click",()=>answer("higher"));
  $("lower").addEventListener("click",()=>answer("lower"));
  async function openNextQuestion(){
    lockControls(true);$("next").hidden=true;showFeedback("Loading next player…");
    try{
      const data=await rankedApi("next_question",{token:guestToken,run_id:runId,mode:friend?"friend":daily?"daily":"ranked"});
      if(!data?.question||!Number.isFinite(data.time_left_ms))throw Error("Invalid question");
      showRankedQuestion(data.question,data.time_left_ms);
    }catch(e){
      if(["run_expired","daily_expired","daily_finished","challenge_expired","challenge_finished","round_answered"].includes(e.code)){
        stopClock();phase="finished";pendingQuestion=null;$("next").hidden=true;$("again").hidden=daily||friend;$("restart").hidden=true;showFeedback(e.message,"bad");
      }else{$("next").hidden=false;$("next").textContent="Retry question";showFeedback("Could not load the next question. Tap to retry.","bad");}
    }finally{lockControls(false);}
  }
  function advanceRound(){
    autoAdvance.stop();
    if(busy||phase!=="revealed")return;
    if(ranked&&pendingQuestion)openNextQuestion();else if(!ranked&&round)display(round.b_slug);
  }
  $("next").addEventListener("click",()=>{
    if(busy)return;
    if(phase==="guess"&&pendingGuess==="timeout"){ $("next").hidden=true;answer("timeout");return;}
    if(phase==="practice_retry"&&!ranked){$("next").textContent="Next player →";display(practiceRetryPrevious);return;}
    advanceRound();
  });
  $("again").addEventListener("click",start);$("restart").addEventListener("click",start);
  $("mode").addEventListener("change",()=>{if(phase==="practice_ready"){mode=$("mode").value;best=readBest();updateScores();return;}start();});
  $("practice-play").addEventListener("click",()=>{if(phase==="practice_ready"&&!busy&&catalogueCount)practice();});
  async function load(){
    autoAdvance.stop();stopClock();phase="loading";$("status").hidden=false;$("game").hidden=true;$("mode").disabled=true;$("retry").hidden=true;$("ready-actions").hidden=true;
    $("load-message").textContent="Loading player statistics…";
    try {
      const data=await rankedApi("game_catalog");
      if(!data||!Number.isInteger(data.player_count)||data.player_count<2||!Array.isArray(data.metrics))throw Error("Invalid catalogue");
      const metrics=METRICS.filter(([key])=>data.metrics.includes(key));
      if(!metrics.length)throw Error("Not enough comparable player statistics");
      catalogueCount=data.player_count;
      $("mode").replaceChildren(new Option("Mixed statistics","mixed"),...metrics.map(([k,v])=>new Option(v,k)));
      $("catalogue-label").textContent=catalogueCount+" players · "+metrics.length+" categories"+(data.provisional?" · Provisional test edition":"");
      $("dataset").textContent=(data.provisional?"Provisional test catalogue":"Player catalogue")+" · "+catalogueCount+" players · 2006/07–2025/26 · practice best on this device";
      phase="practice_ready";mode=$("mode").value;score=0;best=readBest();updateScores();$("load-message").textContent="Ready? You have 15 seconds per question. Press Play practice to begin.";$("ready-actions").hidden=false;$("practice-play").disabled=false;$("mode").disabled=false;$("rank-start").disabled=false;$("daily-start").disabled=false;$("friend-create").disabled=false;updateFriendLink();
    } catch(error) {
      catalogueCount=0;console.error(error);$("load-message").textContent="Player statistics are temporarily unavailable. Please try again.";$("retry").hidden=false;
    }
  }
  $("retry").addEventListener("click",load);load();

  // Practice is deliberately local; competitive totals are returned only by
  // the existing authenticated guest recovery/ownership path.
  const practiceStatsKey="higherlower-practice-stats-v1";
  let practiceStats=[],statsVersion=0;
  function readPracticeStats(){
    try{const raw=localStorage.getItem(practiceStatsKey);practiceStats=raw?personalStatsRows(JSON.parse(raw),["practice"]):[];}catch{}
  }
  const statsScope=$("stats-scope");
  const statsNumber=new Intl.NumberFormat("en-GB");
  const pct=value=>value===null?"—":statsNumber.format(value)+"%";
  function renderPersonalStats(rows,scope){
    const stats=summarizePersonalStats(rows,scope),hasAnswers=stats.attempted>0;
    $("stats-accuracy").textContent=pct(stats.accuracy);
    $("stats-attempted").textContent=statsNumber.format(stats.attempted);
    $("stats-correct").textContent=statsNumber.format(stats.correct);
    $("stats-timeouts").textContent=statsNumber.format(stats.timeouts);
    $("stats-summary").hidden=!hasAnswers;$("stats-insights").hidden=!hasAnswers;$("stats-table").hidden=!hasAnswers;
    const describe=items=>items.length?items.map(row=>label(row.metric)).join(" / ")+" · "+pct(items[0].accuracy):stats.eligible>=2?"Equal accuracy":"Not enough evidence";
    $("stats-strongest").textContent=describe(stats.strongest);
    $("stats-weakest").textContent=describe(stats.weakest);
    $("stats-sample-note").textContent=stats.eligible<2?"Answer at least five questions in each of two categories to compare strengths.":stats.strongest.length?"Based on categories with at least five recorded answers.":"Qualifying categories currently have equal accuracy.";
    const tbody=$("stats-rows");tbody.replaceChildren();
    for(const row of stats.categories){
      const tr=document.createElement("tr"),name=profileText("th",label(row.metric));name.scope="row";
      const count=profileText("td",statsNumber.format(row.correct)+"/"+statsNumber.format(row.attempted));
      const value=document.createElement("td"),track=document.createElement("div"),fill=document.createElement("span");
      track.className="stats-track";track.setAttribute("aria-hidden","true");fill.style.width=row.accuracy+"%";track.append(fill);
      value.append(profileText("strong",pct(row.accuracy)),track);tr.append(name,count,value);tbody.append(tr);
    }
    $("stats-status").textContent=hasAnswers?"Accuracy includes incorrect guesses and timed-out questions.":"No answers recorded in this mode yet.";
  }
  function recordLocalPracticeStat(metric,correct,timedOut){
    readPracticeStats();
    practiceStats=recordPracticeAnswer(practiceStats,metric,correct,timedOut);
    try{localStorage.setItem(practiceStatsKey,JSON.stringify(practiceStats));}catch{}
    if(statsScope.value==="practice")renderPersonalStats(practiceStats,"practice");
  }
  async function refreshPersonalStats(){
    const version=++statsVersion,scope=statsScope.value,identity=guestToken;
    $("stats-refresh").disabled=false;
    if(scope==="practice"){readPracticeStats();renderPersonalStats(practiceStats,scope);return;}
    // Never show the previous scope's figures as if they belong to the new one.
    renderPersonalStats([],scope);
    if(!identity){$("stats-status").textContent="Play a competitive game with a nickname to start tracking private profile statistics.";return;}
    $("stats-refresh").disabled=true;$("stats-status").textContent="Loading your private statistics…";
    try{
      const data=await rankedApi("personal_stats",{token:identity});
      if(version!==statsVersion||identity!==guestToken||scope!==statsScope.value)return;
      if(!Array.isArray(data?.rows))throw Error("Invalid statistics response");
      renderPersonalStats(personalStatsRows(data.rows,COMPETITIVE_MODES),scope);
    }catch(error){
      if(version===statsVersion&&identity===guestToken)$("stats-status").textContent=error.code==="invalid_profile"?"Play a competitive game with your nickname to access profile statistics.":"Could not load statistics. Tap Refresh to try again.";
    }finally{if(version===statsVersion)$("stats-refresh").disabled=false;}
  }
  function refreshStatsIfCompetitive(){if(statsScope.value!=="practice")refreshPersonalStats();}
  statsScope.value=guestToken?"competitive":"practice";
  statsScope.addEventListener("change",refreshPersonalStats);
  $("stats-refresh").addEventListener("click",refreshPersonalStats);
  window.addEventListener("storage",event=>{if((event.key===practiceStatsKey||event.key===null)&&statsScope.value==="practice")refreshPersonalStats();});
  refreshPersonalStats();
}
if(typeof document!=="undefined") mount();
