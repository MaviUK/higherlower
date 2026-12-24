import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {AUTO_ADVANCE_MS,ROUND_TIME_MS,createAutoAdvance} from "../game.js";

const js=readFileSync(new URL("../game.js",import.meta.url),"utf8");
const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
function harness(){
  let allowed=true,advances=0,now=0,sequence=0;
  const jobs=new Map(),callbacks=new Map();
  const auto=createAutoAdvance({
    canAdvance:()=>allowed,
    advance:()=>{advances++;},
    schedule:(fn,ms)=>{const id=++sequence;jobs.set(id,{fn,at:now+ms});callbacks.set(id,fn);return id;},
    cancel:id=>jobs.delete(id)
  });
  const tick=ms=>{now+=ms;for(const [id,job] of [...jobs])if(job.at<=now){jobs.delete(id);job.fn();}};
  return {auto,tick,callbacks,jobs,allow:value=>{allowed=value;},count:()=>advances};
}
test("a correct reveal waits two seconds and advances exactly once, without shortening question time",()=>{
  const h=harness();
  assert.equal(AUTO_ADVANCE_MS,2000);
  assert.equal(ROUND_TIME_MS,15000);
  assert.equal(h.auto.arm(),true);
  h.tick(1999);assert.equal(h.count(),0);
  h.tick(1);assert.equal(h.count(),1);
  h.callbacks.get(1)();h.tick(2000);assert.equal(h.count(),1);
});
test("manual advance or restart cancels the old timer even if its callback was queued",()=>{
  const h=harness();
  h.auto.arm();h.tick(1000);h.auto.stop();
  h.callbacks.get(1)();h.tick(2000);assert.equal(h.count(),0);
  h.auto.arm();h.tick(2000);assert.equal(h.count(),1);
});
test("rearming replaces the previous timer; disabling or hiding the game blocks progression",()=>{
  const h=harness();
  h.auto.arm();h.tick(1000);h.auto.arm();
  h.callbacks.get(1)();h.tick(1000);assert.equal(h.count(),0);
  h.allow(false);h.tick(1000);assert.equal(h.count(),0);
  assert.equal(h.auto.arm(),false);assert.equal(h.jobs.size,0);
});
test("all modes schedule only successful, nonfinal reveals; next and retry remain server-gated",()=>{
  assert.equal((js.match(/advanceAfterAnswer=data\.correct===true&&!data\.finished&&pendingQuestion/g)||[]).length,2);
  assert.equal((js.match(/if\(advanceAfterAnswer\)scheduleCorrectReveal\(\)/g)||[]).length,2);
  assert.match(js,/if\(correct\) \{[\s\S]*?score\+\+;[\s\S]*?scheduleCorrectReveal\(\);\s*\} else/);
  assert.match(js,/if\(active\)\{autoEligible=false;autoAdvance\.stop\(\);\}/);
  assert.match(js,/if\(!autoEligible\|\|!autoNext\.checked\|\|busy\|\|recoveryBusy\|\|phase!=="revealed"\|\|document\.hidden/);
  assert.match(js,/visibilitychange",\(\)=>\{if\(document\.hidden\)autoAdvance\.stop\(\);\}/);
  assert.match(js,/function advanceRound\(\)\{\s*autoAdvance\.stop\(\);\s*if\(busy\|\|phase!=="revealed"\)return;\s*if\(ranked&&pendingQuestion\)openNextQuestion\(\);else if\(!ranked&&round\)display\(round\.b_slug\);/);
  assert.match(js,/rankedApi\("next_question",\{token:guestToken,run_id:runId,mode:friend\?"friend":daily\?"daily":"ranked"\}\)/);
  assert.match(html,/<input id="auto-next" type="checkbox" checked> Auto next \(2s\)/);
  assert.match(js,/localStorage\.setItem\(autoNextKey,autoNext\.checked\?"on":"off"\)/);
});
