import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {streakMilestone,ACHIEVEMENTS,ROUND_TIME_MS,AUTO_ADVANCE_MS} from "../game.js";

const js=readFileSync(new URL("../game.js",import.meta.url),"utf8");
const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");

test("only the five intended streak thresholds celebrate, with matching achievement names",()=>{
  const milestones=[];
  for(let score=1;score<=1000;score++){
    const result=streakMilestone(score-1,score,true);
    if(result)milestones.push(result);
  }
  assert.deepEqual(milestones.map(m=>m.streak),[5,10,25,50,100]);
  assert.deepEqual(milestones.map(m=>m.title),["On Fire","Clinical","World Class","Legend","Centurion"]);
  for(const m of milestones){
    const award=ACHIEVEMENTS.find(a=>a[4]===m.streak);
    assert.equal(m.symbol,award[1]);
    assert.equal(m.title,award[2]);
  }
});

test("a wrong answer, duplicate reply, restored score or invalid value never celebrates",()=>{
  for(const [before,after,correct] of [[4,5,false],[4,5,"true"],[5,5,true],[0,5,true],[10,5,true],[4.5,5,true],["4",5,true],[4,"5",true],[null,5,true],[9,10,false]])assert.equal(streakMilestone(before,after,correct),null);
});

test("a milestone can be celebrated again in another run, including the final short challenge answer",()=>{
  assert.deepEqual(streakMilestone(4,5,true),streakMilestone(4,5,true));
  assert.equal(streakMilestone(9,10,true).streak,10);
  assert.equal(ROUND_TIME_MS,15000);
  assert.equal(AUTO_ADVANCE_MS,2000);
});

test("each answer path detects milestones before updating scores and preserves normal result behavior",()=>{
  assert.equal((js.match(/const milestone=streakMilestone\(score,data\.score,data\.correct\);\s*score=data\.score/g)||[]).length,2);
  assert.match(js,/if\(correct\) \{\s*const milestone=streakMilestone\(score,score\+1,true\);\s*score\+\+;/);
  assert.match(js,/showFeedback\("Correct! Keep the streak going\.","good",milestone\);\$\("next"\)\.textContent="Next player →";\$\("next"\)\.hidden=false;scheduleCorrectReveal\(\)/);
  assert.match(js,/Daily challenge complete: "[\s\S]*?data\.correct\?"good":"bad",milestone\);/);
  assert.match(js,/Your challenge score: "[\s\S]*?data\.correct\?"good":"bad",milestone\);/);
});

test("celebration is in the existing live result message, never blocks the game, and respects reduced motion",()=>{
  const renderer=js.slice(js.indexOf("  function showFeedback("),js.indexOf("  function finish("));
  assert.match(renderer,/delete game\.dataset\.milestone;delete streak\.dataset\.milestone/);
  assert.match(renderer,/if\(!milestone\|\|kind!=="good"\)/);
  assert.match(renderer,/feedback\.replaceChildren\(chip,document\.createTextNode\(" "\+text\)\)/);
  assert.doesNotMatch(renderer,/setTimeout|startClock|stopClock|score\s*\+\+|rankedApi/);
  assert.match(html,/id="feedback"[^>]*aria-live="polite"/);
  assert.match(html,/@media \(prefers-reduced-motion: reduce\) \{[^}]*\}[^}]*\.milestone-chip,#score\[data-milestone\] \{ animation:none; \}/);
});
