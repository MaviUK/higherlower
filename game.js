// Browser app. Only the public, read-only Supabase publishable key is used.
const API = "https://stayxudhioyzpcpdaqwh.supabase.co/rest/v1/players";
const KEY = "sb_publishable_GDPYMWrkdJd0g6D5N0LdGA_j1U3-RXi";
const BASE_METRICS = [
  ["goals","Goals"],["appearances","Appearances"],["assists","Assists"],
  ["minutes","Minutes played"],["yellow_cards","Yellow cards"],["red_cards","Red cards"],
  ["wins","Wins"],["draws","Draws"],["losses","Losses"],["clean_sheets","Clean sheets"],
  ["international_caps","Senior international caps"],["international_goals","Senior international goals"],
  ["height_cm","Height (cm)"],["weight_kg","Weight (kg)"]
];
const DERIVED_METRICS = [
  ["win_percentage","Win percentage (%)"],["goals_per_appearance","Goals per appearance"],
  ["assists_per_appearance","Assists per appearance"],["minutes_per_appearance","Minutes per appearance"]
];
export const METRICS = [...BASE_METRICS,...DERIVED_METRICS];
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
export function achievementState(data,previousCodes=null){
  const known=new Set(ACHIEVEMENTS.map(a=>a[0]));
  const earned=new Map((Array.isArray(data?.earned)?data.earned:[]).filter(x=>x&&known.has(x.code)&&typeof x.unlocked_at==="string").map(x=>[x.code,x.unlocked_at]));
  const safeInt=(value,max)=>Number.isInteger(value)&&value>=0?Math.min(value,max):0;
  return {earned,peak:safeInt(data?.peak_streak,1000),days:safeInt(data?.consecutive_days,7),
    newlyEarned:previousCodes===null?[]:[...earned.keys()].filter(code=>!previousCodes.has(code))};
}
function mount() {
  const $=id=>document.getElementById(id);
  const label=key=>METRICS.find(([k])=>k===key)?.[1] || key;
  const initial=name=>name.trim().split(/\s+/).slice(0,2).map(s=>s[0]).join("").toUpperCase();
  let players=[], mode="mixed", score=0, best=0, round=null, used=new Set(), phase="loading";
  let ranked=false, daily=false, dailyDay="", boardMode="all", runId=null, rankedQuestion=null, pendingQuestion=null, pendingGuess=null, busy=false, boardVersion=0;
  const tokenKey="higherlower-ranked-token-v1", nameKey="higherlower-ranked-name-v1";
  let guestToken=null, guestName="";
  try{guestToken=localStorage.getItem(tokenKey);guestName=localStorage.getItem(nameKey)||"";}catch{}
  if(!/^[0-9a-f]{64}$/.test(guestToken||"")){guestToken=null;guestName="";}
  $("nickname").value=guestName;
  if(guestName)$("nickname").readOnly=true;
  const errors={invalid_profile:"Choose a valid nickname.",name_taken:"That nickname is taken. Choose another.",name_locked:"This browser already has a registered nickname.",slow_down:"Please try again in a moment.",run_expired:"This run has expired. Start a new ranked game.",round_answered:"This question has already been answered. Start a new ranked game.",no_questions:"Ranked questions are unavailable.",daily_expired:"A new UK day has started. Open the new daily challenge.",daily_finished:"You have completed today’s challenge."};
  async function rankedApi(action,params={}) {
    const res=await fetch(RANK_API,{method:"POST",headers:{apikey:KEY,"Content-Type":"application/json"},body:JSON.stringify({action,...params}),signal:AbortSignal.timeout(15000)});
    const data=await res.json();
    if(!res.ok||data?.error){const err=new Error(errors[data?.error]||"Leaderboard is temporarily unavailable.");err.code=data?.error;throw err;}
    return data;
  }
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
    const request=++achievementRequest, identity=guestToken;
    if(achievementIdentity!==identity){achievementIdentity=identity;achievementCodes=null;}
    $("achievement-refresh").disabled=true;
    $("achievement-status").textContent="Loading your trophy cabinet…";
    try{
      const data=await rankedApi("achievements",{token:identity});
      if(request!==achievementRequest||identity!==guestToken)return;
      if(!Array.isArray(data.earned)||typeof data.nickname!=="string")throw Error("Invalid achievement response");
      const state=achievementState(data,achievementCodes);
      achievementCodes=new Set(state.earned.keys());
      renderAchievements(state);
      $("achievement-status").textContent=data.nickname+" · "+state.earned.size+" of "+ACHIEVEMENTS.length+" badges unlocked";
      if(state.newlyEarned.length){
        const titles=ACHIEVEMENTS.filter(a=>state.newlyEarned.includes(a[0])).map(a=>a[1]+" "+a[2]);
        $("achievement-notice-text").textContent="Achievement unlocked: "+titles.join(" · ");
        $("achievement-notice").hidden=false;
      }
    }catch(error){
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
        for(const value of [entry.rank,entry.nickname,entry.score]){
          const cell=document.createElement("td");cell.textContent=String(value);row.append(cell);
        }
        tbody.append(row);
      }
      $("board-table").hidden=!entries.length;
      $("board-status").textContent=entries.length?"Highest streak first. Equal scores are ordered by who reached them first.":"No scores yet. Be the first on the leaderboard!";
    }catch{if(version===boardVersion)$("board-status").textContent="Could not load leaderboard. Tap Refresh to try again.";}
  }
  function selectBoard(value){boardMode=value;$("board-period").textContent={all:"All-time",daily:"Daily",weekly:"Weekly",monthly:"Monthly"}[value];for(const key of ["all","daily","weekly","monthly"])$("board-"+key).setAttribute("aria-pressed",String(value===key));$("board-table").hidden=true;$("board-tag").textContent="Loading selected rankings…";refreshBoard();}
  function dailyProgress(){ $("daily-progress").hidden=!daily; if(daily)$("daily-progress").textContent=dailyDay+" · "+score+"/10 correct · "+(phase==="finished"?"Attempt complete":"One attempt today"); }
  function lockControls(active){
    busy=active;$("rank-start").disabled=active;$("daily-start").disabled=active;
    $("practice-start").disabled=active;$("mode").disabled=active||ranked;
    for(const id of ["next","again","restart"])$(id).disabled=active;
  }
  function showRankedQuestion(q){
    rankedQuestion=q;pendingQuestion=null;pendingGuess=null;phase="guess";delete $("game").dataset.outcome;
    $("category").textContent=label(q.metric);
    $("category").previousElementSibling.textContent=BIO.has(q.metric)?"Compare their player profiles":"Compare their Premier League";
    $("left-name").textContent=q.a_name;$("right-name").textContent=q.b_name;
    $("left-initials").textContent=initial(q.a_name);$("right-initials").textContent=initial(q.b_name);
    $("left-value").textContent=formatValue(q.a_value,q.metric);$("right-value").textContent="?";
    $("left-label").textContent=label(q.metric);$("right-label").textContent=label(q.metric);
    $("next").hidden=true;$("again").hidden=true;$("restart").hidden=daily;setButtons(true);showFeedback("");dailyProgress();
  }
  async function startRanked(wantDaily=false){
    if(busy)return;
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
      guestName=data.nickname;try{localStorage.setItem(nameKey,guestName);}catch{}
      $("nickname").value=guestName;$("nickname").readOnly=true;
      ranked=true;daily=wantDaily;dailyDay=data.day||"";mode="mixed";$("mode").value="mixed";runId=data.run_id;score=data.score;best=data.best;
       $("practice-start").hidden=false;$("rank-start").textContent=daily?"Play ranked":"New ranked game";
      $("rank-note").textContent=daily?"Daily challenge as "+guestName+". One attempt; progress resumes if you return.":"Ranked as "+guestName+". Best streak saves automatically on this browser.";
      $("game").hidden=false;updateScores();selectBoard(daily?"daily":"all");refreshAchievements();
      if(data.finished){phase="finished";setButtons(false);$("next").hidden=true;$("again").hidden=true;$("restart").hidden=true;$("category").textContent="Daily challenge complete";$("category").previousElementSibling.textContent="Today's result";$("left-name").textContent=guestName;$("right-name").textContent="Your score";$("left-initials").textContent=initial(guestName);$("right-initials").textContent="10";$("left-value").textContent=score;$("right-value").textContent="/10";$("left-label").textContent="Correct answers";$("right-label").textContent="Maximum";delete $("game").dataset.outcome;showFeedback("You have already played today. Return after midnight UK time.","good");dailyProgress();}
      else showRankedQuestion(data.question);
    }catch(e){
      if(e.code==="name_taken"&&!guestName){try{localStorage.removeItem(nameKey);}catch{}$("nickname").readOnly=false;}
      $("rank-note").textContent=e.message||"Could not start ranked play.";
      if(phase==="guess"){
        if(pendingGuess){$("higher").disabled=pendingGuess!=="higher";$("lower").disabled=pendingGuess!=="lower";}
        else setButtons(true);
      }
    }finally{lockControls(false);}
  }
  async function rankedAnswer(guess){
    if(busy||phase!=="guess"||!rankedQuestion)return;
    if(pendingGuess&&pendingGuess!==guess)return;
    pendingGuess=guess;lockControls(true);setButtons(false);showFeedback("Checking answer…");
    try{
      const data=await rankedApi(daily?"daily_answer":"answer",{token:guestToken,run_id:runId,round_id:rankedQuestion.id,guess});
      $("right-value").textContent=formatValue(data.revealed_value,rankedQuestion.metric);
      $("game").dataset.outcome=data.correct?"correct":"incorrect";
      score=data.score;best=data.best;updateScores();pendingGuess=null;pendingQuestion=data.next_question;
      phase=data.finished?"finished":"revealed";dailyProgress();
      if(data.finished){$("again").hidden=daily;$("restart").hidden=true;$("next").hidden=true;showFeedback(daily?"Daily challenge complete: "+score+"/10. Return tomorrow.":data.correct?"All questions completed! Final streak: "+score+".":"Game over! Your streak: "+score+". Best: "+best+".",data.correct?"good":"bad");}
      else{$("next").hidden=false;showFeedback(daily?"Correct! "+score+"/10.":data.new_best?"Correct! New public personal best: "+best+".":"Correct! Keep the streak going.","good");}
      if(data.correct||data.finished)refreshBoard();
      refreshAchievements();
    }catch(e){
      if(["run_expired","round_answered","invalid_profile","invalid_answer","daily_expired","daily_finished"].includes(e.code)){
        phase="finished";$("again").hidden=daily;$("restart").hidden=true;dailyProgress();showFeedback(e.message,"bad");
      }else{
        showFeedback("Answer not confirmed. Tap the same answer to retry.","bad");
        $("higher").disabled=guess!=="higher";$("lower").disabled=guess!=="lower";
      }
    }finally{lockControls(false);}
  }
  function practice(){
    if(busy)return;
    ranked=false;daily=false;dailyProgress();runId=null;pendingGuess=null;pendingQuestion=null;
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
  function showFeedback(text,kind="") {$("feedback").textContent=text;$("feedback").className="message"+(kind?" "+kind:"");}
  function finish(message) {phase="finished";setButtons(false);$("next").hidden=true;$("again").hidden=false;$("restart").hidden=true;showFeedback(message);}
  function display(previous=null) {
    round=nextRound(players,mode,used,previous);
    if(!round) {finish("No unused matchups left. Final score: "+score+".");return;}
    used.add(pairKey(round.a,round.b,round.metric));
    const {a,b,metric}=round;
    phase="guess";delete $("game").dataset.outcome;
    $("category").textContent=label(metric);
    $("category").previousElementSibling.textContent=BIO.has(metric)?"Compare their player profiles":"Compare their Premier League";
    $("left-name").textContent=a.name;$("right-name").textContent=b.name;
    $("left-initials").textContent=initial(a.name);$("right-initials").textContent=initial(b.name);
    $("left-value").textContent=formatValue(a[metric],metric);$("right-value").textContent="?";
    $("left-label").textContent=label(metric);$("right-label").textContent=label(metric);
    setButtons(true);$("next").hidden=true;$("again").hidden=true;$("restart").hidden=false;showFeedback("");
  }
  function start() {if(ranked)return startRanked(daily);mode=$("mode").value;score=0;best=readBest();used=new Set();updateScores();display();}
  function answer(guess) {
    if(ranked)return rankedAnswer(guess);
    if(phase!=="guess"||!round)return;
    phase="revealed";setButtons(false);
    $("right-value").textContent=formatValue(round.b[round.metric],round.metric);
    const correct=isCorrect(round,guess);
    $("game").dataset.outcome=correct?"correct":"incorrect";
    if(correct) {
      score++;if(score>best){best=score;saveBest();}updateScores();
      showFeedback("Correct! Keep the streak going.","good");$("next").hidden=false;
    } else {
      phase="finished";showFeedback("Game over! Your streak: "+score+".","bad");
      $("again").hidden=false;$("restart").hidden=true;
    }
  }
  $("higher").addEventListener("click",()=>answer("higher"));
  $("lower").addEventListener("click",()=>answer("lower"));
  $("next").addEventListener("click",()=>{if(phase==="revealed"){if(ranked&&pendingQuestion)showRankedQuestion(pendingQuestion);else if(!ranked)display(round.b);}});
  $("again").addEventListener("click",start);$("restart").addEventListener("click",start);
  $("mode").addEventListener("change",start);
  async function load(){
    phase="loading";$("status").hidden=false;$("game").hidden=true;$("mode").disabled=true;$("retry").hidden=true;
    $("load-message").textContent="Loading player statistics…";
    try {
      const fields=["slug","name","data_status","first_season","last_season",...BASE_METRICS.map(([k])=>k)].join(",");
      const url=API+"?select="+encodeURIComponent(fields)+"&order=slug.asc&limit=1000";
      const response=await fetch(url,{headers:{apikey:KEY},signal:AbortSignal.timeout(12000)});
      if(!response.ok)throw new Error("Stats API returned "+response.status);
      const data=await response.json();
      if(!Array.isArray(data))throw new Error("Invalid dataset");
      players=data.filter(p=>typeof p.slug==="string"&&typeof p.name==="string"&&p.name.trim()&&["pilot","verified"].includes(p.data_status)&&p.first_season===2006&&p.last_season===2025).map(withDerivedMetrics);
      const metrics=availableMetrics(players);
      if(!metrics.length)throw new Error("Not enough comparable player statistics");
      $("mode").replaceChildren(new Option("Mixed statistics","mixed"),...metrics.map(([k,v])=>new Option(v,k)));
      const pilot=players.some(p=>p.data_status==="pilot");
      $("dataset").textContent=(pilot?"Pilot dataset":"Player dataset")+" · "+players.length+" players · 2006/07–2025/26 · personal best on this device";
      $("status").hidden=true;$("game").hidden=false;$("mode").disabled=false;$("rank-start").disabled=false;$("daily-start").disabled=false;start();
    } catch(error) {
      console.error(error);$("load-message").textContent="Player statistics are temporarily unavailable. Please try again.";$("retry").hidden=false;
    }
  }
  $("retry").addEventListener("click",load);load();
}
if(typeof document!=="undefined") mount();
