import test from "node:test";
import assert from "node:assert/strict";
import { availableMetrics, nextRound, isCorrect, pairKey, hasValue, formatValue } from "../game.js";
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
