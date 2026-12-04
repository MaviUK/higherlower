import test from "node:test";
import assert from "node:assert/strict";
import { availableMetrics, nextRound, isCorrect, pairKey, hasValue, formatValue, withDerivedMetrics, METRICS, validNickname } from "../game.js";
const a={slug:"a",goals:20,appearances:100,assists:0,minutes:null};
const b={slug:"b",goals:30,appearances:100,assists:0,minutes:200};
const c={slug:"c",goals:20,appearances:50,assists:null,minutes:0};
const players=[a,b,c];
test("missing values and categories with identical values are excluded",()=>{
  assert.equal(hasValue(a,"minutes"),false);
  assert.equal(hasValue(c,"minutes"),true);
  assert.deepEqual(availableMetrics(players).map(x=>x[0]),["goals","appearances","minutes"]);
});
test("higher and lower compare the challenger to the known player",()=>{
  assert.equal(isCorrect({a,b,metric:"goals"},"higher"),true);
  assert.equal(isCorrect({a,b,metric:"goals"},"lower"),false);
  assert.equal(isCorrect({a:b,b:a,metric:"goals"},"lower"),true);
  assert.equal(isCorrect({a,b:c,metric:"goals"},"higher"),false);
});
test("single-category run has no identical player, equal value or repeated pair",()=>{
  const used=new Set();
  let previous=null;
  while(true){
    const r=nextRound(players,"goals",used,previous,()=>0);
    if(!r)break;
    assert.notEqual(r.a.slug,r.b.slug);
    assert.notEqual(r.a.goals,r.b.goals);
    assert.equal(r.metric,"goals");
    const key=pairKey(r.a,r.b,r.metric);
    assert.equal(used.has(key),false);
    used.add(key); previous=r.b;
    assert.ok(used.size<=3);
  }
  assert.equal(used.size,2);
});
test("mixed mode keeps the previous challenger if a valid unused comparison exists",()=>{
  const r=nextRound(players,"mixed",new Set(),b,()=>0);
  assert.equal(r.a.slug,b.slug);
  assert.notEqual(r.a[r.metric],r.b[r.metric]);
});
test("empty and incomplete datasets are safe",()=>{
  assert.equal(nextRound([],"mixed",new Set()),null);
  assert.equal(nextRound([a],"mixed",new Set()),null);
  assert.equal(nextRound(players,"red_cards",new Set()),null);
});
test("formats values for UK readers",()=>{
  assert.equal(formatValue(26931),"26,931");
  assert.equal(formatValue(78.5),"78.5");
});

test("approved performance ratios preserve zeros and skip missing or invalid denominators",()=>{
  const p=withDerivedMetrics({appearances:3,wins:2,goals:1,assists:0,minutes:200});
  assert.equal(p.win_percentage,66.7);
  assert.equal(p.goals_per_appearance,0.33);
  assert.equal(p.assists_per_appearance,0);
  assert.equal(p.minutes_per_appearance,66.7);
  assert.equal(withDerivedMetrics({appearances:0,goals:0}).goals_per_appearance,null);
  assert.equal(withDerivedMetrics({appearances:10,wins:null}).win_percentage,null);
  assert.equal(withDerivedMetrics({appearances:10,wins:11}).win_percentage,null);
});
test("ratio comparisons skip ties at displayed precision",()=>{
  const players=[
    {slug:"x",appearances:300,goals:1},
    {slug:"y",appearances:400,goals:1}
  ].map(withDerivedMetrics);
  assert.equal(players[0].goals_per_appearance,0);
  assert.equal(players[1].goals_per_appearance,0);
  assert.equal(nextRound(players,"goals_per_appearance",new Set()),null);
  assert.equal(formatValue(0.33,"goals_per_appearance"),"0.33");
  assert.equal(formatValue(66.7,"win_percentage"),"66.7%");
  assert.equal(formatValue(90,"minutes_per_appearance"),"90.0");
});
test("age and club counts are not game categories",()=>{
  assert.equal(METRICS.length,17);
  assert.equal(METRICS.some(([key])=>key==="clean_sheets"),false);
  assert.deepEqual(METRICS.slice(-4).map(([key])=>key),[
    "win_percentage","goals_per_appearance","assists_per_appearance","minutes_per_appearance"
  ]);
  assert.equal(METRICS.some(([key])=>/age|birth|clubs_count|club_count/.test(key)&&key!=="win_percentage"),false);
});

test("ranked nicknames are validated without exposing HTML",()=>{
  for(const name of ["Fan 123","Gunners_99","A-B"])assert.equal(validNickname(name),true);
  for(const name of ["A"," x","x ","<img>","a".repeat(25),"\nUser","User@example.com"])assert.equal(validNickname(name),false);
});

import {ACHIEVEMENTS,achievementState} from "../game.js";
test("achievement rendering uses server-owned awards, deduplicates known codes and tracks new unlocks",()=>{
 const input={earned:[{code:"debut",unlocked_at:"2026-12-03T19:00:00Z"},{code:"debut",unlocked_at:"2026-12-03T19:00:00Z"},{code:"not_real",unlocked_at:"x"}],peak_streak:5,consecutive_days:2};
 assert.equal(ACHIEVEMENTS.length,8);
 assert.equal(new Set(ACHIEVEMENTS.map(x=>x[0])).size,8);
 const state=achievementState(input,new Set());
 assert.equal(state.earned.size,1);
 assert.deepEqual(state.newlyEarned,["debut"]);
 assert.equal(state.peak,5);assert.equal(state.days,2);
 assert.equal(state.earned.has("on_fire"),false);
 assert.deepEqual(achievementState(input,new Set(["debut"])).newlyEarned,[]);
 assert.deepEqual(achievementState(input).newlyEarned,[]);
 assert.equal(achievementState({peak_streak:-5,consecutive_days:20}).peak,0);
 assert.equal(achievementState({consecutive_days:20}).days,7);
});

import {parseChallengeId,friendResult} from "../game.js";
test("challenge links accept only UUIDs and never expose provisional scores",()=>{
 const id="12345678-1234-4321-8234-123456789ABC";
 assert.equal(parseChallengeId(id),id.toLowerCase());assert.equal(parseChallengeId(null),null);
 for(const invalid of ["<script>","../abc","https://example.com",id+"x"])assert.equal(parseChallengeId(invalid),null);
 const players=[{slot:1,nickname:"Host",finished:true,score:8},{slot:2,nickname:"Guest",finished:false,score:6}];
 assert.deepEqual(friendResult({state:"playing",players}).players.map(p=>p.score),[null,null]);
 const complete=friendResult({state:"complete",winner_slot:1,players:[players[0],{...players[1],finished:true}]});
 assert.equal(complete.title,"Host wins!");assert.deepEqual(complete.players.map(p=>p.score),[8,6]);assert.equal(complete.players[0].winner,true);
 assert.equal(friendResult({state:"complete",winner_slot:0,players}).title,"It's a draw!");
 assert.equal(friendResult({state:"waiting",players:[players[0]]}).players[1].joined,false);
});

import {buildShareCard,scorecardLink} from "../game.js";
test("scorecards only contain appropriate confirmed result fields",()=>{
 const ranked=buildShareCard("ranked",{nickname:"Fan 99",score:12,best:25,token:"secret"});
 assert.equal(ranked.value,"12");assert.match(ranked.extra,/25/);assert.doesNotMatch(JSON.stringify(ranked),/secret/);
 assert.equal(buildShareCard("ranked",{nickname:"Fan 99",score:30,best:25}),null);
 assert.equal(buildShareCard("daily",{nickname:"Fan 99",score:11,day:"2026-12-03"}),null);
 const daily=buildShareCard("daily",{nickname:"Fan 99",score:10,day:"2026-12-03"});
 assert.equal(daily.extra,"Perfect Day!");
 assert.equal(buildShareCard("badges",{nickname:"Fan 99",codes:["debut","debut","unknown"]}).value,"1/8");
 assert.equal(buildShareCard("badges",{nickname:"Fan 99",codes:[]}),null);
 const id="12345678-1234-4321-8234-123456789abc";
 const players=[{slot:1,nickname:"Host",finished:true,score:8},{slot:2,nickname:"Guest",finished:true,score:6}];
 assert.equal(buildShareCard("friend",{id,result:friendResult({state:"playing",players})}),null);
 const result=buildShareCard("friend",{id,result:friendResult({state:"complete",players,winner_slot:1})});
 assert.equal(result.value,"8–6");
 assert.equal(scorecardLink("https://example.com","/index.html?token=secret",ranked),"https://example.com/index.html");
 assert.equal(scorecardLink("https://example.com","/",result),"https://example.com/?challenge="+id);
});

import {recentPracticePairs} from "../game.js";
test("practice history is bounded and accepts only valid catalogue pair keys",()=>{
 const valid=Array.from({length:650},(_,i)=>"pl-"+(i+1)+"|pl-900|goals");
 assert.deepEqual(recentPracticePairs([null,"secret","pl-1|pl-2|age","pl-1|pl-2|clean_sheets",...valid]),valid.slice(-600));
 assert.deepEqual(recentPracticePairs(null),[]);
});

import {publicProfileLink} from "../game.js";
test("public profile links contain only the public nickname",()=>{
 assert.equal(publicProfileLink("https://example.com","/?challenge=private&token=secret","Fan 99"),"https://example.com/?profile=Fan+99");
 assert.equal(publicProfileLink("https://example.com","/","<script>"),null);
});

import {normalizeRecoveryCode,formatRecoveryCode} from "../game.js";
test("recovery codes round-trip with grouping and reject malformed secrets",()=>{
 const code="0123456789abcdef".repeat(4);
 assert.equal(normalizeRecoveryCode(formatRecoveryCode(code)),code);
 assert.equal(normalizeRecoveryCode("  "+formatRecoveryCode(code).toUpperCase()+"  "),code);
 assert.equal(normalizeRecoveryCode(code),code);
 for(const invalid of ["","HL-123",code+"x",null,{},code.slice(1)])assert.equal(normalizeRecoveryCode(invalid),null);
 assert.equal(formatRecoveryCode("not-secret"),null);
});
