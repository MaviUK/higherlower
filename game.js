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
function mount() {
  const $=id=>document.getElementById(id);
  const label=key=>METRICS.find(([k])=>k===key)?.[1] || key;
  const initial=name=>name.trim().split(/\s+/).slice(0,2).map(s=>s[0]).join("").toUpperCase();
  let players=[], mode="mixed", score=0, best=0, round=null, used=new Set(), phase="loading";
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
    phase="guess";
    $("category").textContent=label(metric);
    $("category").previousElementSibling.textContent=BIO.has(metric)?"Compare their player profiles":"Compare their Premier League";
    $("left-name").textContent=a.name;$("right-name").textContent=b.name;
    $("left-initials").textContent=initial(a.name);$("right-initials").textContent=initial(b.name);
    $("left-value").textContent=formatValue(a[metric],metric);$("right-value").textContent="?";
    $("left-label").textContent=label(metric);$("right-label").textContent=label(metric);
    setButtons(true);$("next").hidden=true;$("again").hidden=true;$("restart").hidden=false;showFeedback("");
  }
  function start() {mode=$("mode").value;score=0;best=readBest();used=new Set();updateScores();display();}
  function answer(guess) {
    if(phase!=="guess"||!round)return;
    phase="revealed";setButtons(false);
    $("right-value").textContent=formatValue(round.b[round.metric],round.metric);
    if(isCorrect(round,guess)) {
      score++;if(score>best){best=score;saveBest();}updateScores();
      showFeedback("Correct! Keep the streak going.","good");$("next").hidden=false;
    } else {
      phase="finished";showFeedback("Game over! Your streak: "+score+".","bad");
      $("again").hidden=false;$("restart").hidden=true;
    }
  }
  $("higher").addEventListener("click",()=>answer("higher"));
  $("lower").addEventListener("click",()=>answer("lower"));
  $("next").addEventListener("click",()=>{if(phase==="revealed")display(round.b);});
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
      $("status").hidden=true;$("game").hidden=false;$("mode").disabled=false;start();
    } catch(error) {
      console.error(error);$("load-message").textContent="Player statistics are temporarily unavailable. Please try again.";$("retry").hidden=false;
    }
  }
  $("retry").addEventListener("click",load);load();
}
if(typeof document!=="undefined") mount();
