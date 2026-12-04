import test from "node:test";
import assert from "node:assert/strict";
import {ROUND_TIME_MS,remainingRoundTime} from "../game.js";
import {readFileSync} from "node:fs";
const js=readFileSync(new URL("../game.js",import.meta.url),"utf8");
const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
test("15-second countdown clamps at zero and resists delayed ticks",()=>{
  assert.equal(ROUND_TIME_MS,15000);
  assert.equal(remainingRoundTime(16000,1000),15000);
  assert.equal(remainingRoundTime(16000,11000),5000);
  assert.equal(remainingRoundTime(16000,16001),0);
});
test("timer and server-gated next question are wired",()=>{
  assert.match(html,/id="timer"/);
  assert.match(html,/id="timer-bar"/);
  assert.match(js,/answer\("timeout"\)/);
  assert.match(js,/rankedApi\("next_question"/);
  assert.match(js,/startClock\(timeLeft\)/);
  assert.match(js,/data\.time_left_ms/);
});
