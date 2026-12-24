import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {personalStatsRows,recordPracticeAnswer,summarizePersonalStats,CATEGORY_MIN_ANSWERS,ROUND_TIME_MS} from "../game.js";
const row=(mode,metric,attempted,correct,timeouts=0)=>({mode,metric,attempted,correct,timeouts});
const js=readFileSync(new URL("../game.js",import.meta.url),"utf8");
const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
const edge=readFileSync(new URL("../supabase/functions/ranked-leaderboard/index.ts",import.meta.url),"utf8");

test("practice records correct, wrong and timeout outcomes without touching competitive totals",()=>{
 let rows=recordPracticeAnswer([],"goals",true,false);
 rows=recordPracticeAnswer(rows,"goals",false,false);
 rows=recordPracticeAnswer(rows,"goals",false,true);
 assert.deepEqual(rows,[row("practice","goals",3,1,1)]);
 const s=summarizePersonalStats(rows,"practice");
 assert.equal(s.accuracy,33.3);assert.equal(s.wrong,1);assert.equal(s.timeouts,1);
 assert.equal(summarizePersonalStats(rows,"competitive").attempted,0);
 assert.equal(ROUND_TIME_MS,15000);
});
test("competitive summary combines the three verified modes and filters them independently",()=>{
 const rows=[row("ranked","goals",5,4),row("daily","goals",2,1,1),row("friend","assists",3,2),row("practice","goals",100,100)];
 const all=summarizePersonalStats(rows,"competitive");
 assert.equal(all.attempted,10);assert.equal(all.correct,7);assert.equal(all.accuracy,70);assert.equal(all.wrong,2);
 assert.equal(all.categories[0].attempted,7);
 assert.equal(summarizePersonalStats(rows,"ranked").accuracy,80);
 assert.equal(summarizePersonalStats(rows,"daily").accuracy,50);
});
test("strongest and weakest need five answered questions per category, with ties handled fairly",()=>{
 assert.equal(CATEGORY_MIN_ANSWERS,5);
 const rows=[row("ranked","goals",5,4),row("ranked","assists",5,1),row("ranked","minutes",5,4),row("ranked","wins",1,0)];
 const s=summarizePersonalStats(rows,"competitive");
 assert.deepEqual(new Set(s.strongest.map(x=>x.metric)),new Set(["goals","minutes"]));
 assert.deepEqual(s.weakest.map(x=>x.metric),["assists"]);
 assert.deepEqual(summarizePersonalStats([row("practice","goals",2,2),row("practice","wins",5,1)],"practice").strongest,[]);
 assert.deepEqual(summarizePersonalStats([row("practice","goals",5,4),row("practice","wins",10,8)],"practice").weakest,[]);
 assert.equal(summarizePersonalStats([],"practice").accuracy,null);
});
test("invalid and duplicate storage rows, unknown categories and impossible outcomes are ignored",()=>{
 const good=row("practice","goals",3,2);
 assert.deepEqual(personalStatsRows([good,good,row("practice","__proto__",1,1),row("practice","wins",2,2,1),row("practice","draws",-1,0),row("ranked","goals",2,2)],["practice"]),[good]);
 assert.deepEqual(recordPracticeAnswer([good],"goals",true,true),[good]);
 assert.deepEqual(recordPracticeAnswer([good],"unknown",false,false),[good]);
});
test("personal stats are owner-gated, use a profile read budget and are separate from public profiles",()=>{
 assert.match(edge,/p_action:b.action==="personal_stats"\?"achievements":b.action/);
 assert.match(edge,/b.action==="personal_stats"\)\{fn="hl_personal_stats";params=\{p_token_hash\};\}/);
 assert.match(js,/rankedApi\("personal_stats",\{token:identity\}\)/);
 assert.match(js,/recordLocalPracticeStat\(round.metric,correct,guess==="timeout"\)/);
 assert.equal((js.match(/recordLocalPracticeStat\(round.metric/g)||[]).length,1);
 assert.match(html,/id="personal-stats"/);
 for(const mode of ["practice","competitive","ranked","daily","friend"])assert.match(html,new RegExp('<option value="'+mode+'">'));
 assert.match(html,/Earlier answers aren't included/);
});
