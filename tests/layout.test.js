import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
const js=readFileSync(new URL("../game.js",import.meta.url),"utf8");

test("all existing game controls and DOM hooks are present exactly once",()=>{
  const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(ids.length,new Set(ids).size,"Duplicate element IDs");
  const hooks=[...js.matchAll(/\$\("([^"]+)"\)/g)].map(m=>m[1]);
  for(const id of new Set(hooks))assert.ok(ids.includes(id),"Missing DOM hook: "+id);
  for(const id of ["play-area","leaderboard","rank-start","practice-start","board-refresh","higher","lower","next","again","restart"])assert.ok(ids.includes(id),id);
});

test("editorial navigation targets the game and ranked sidebar",()=>{
  assert.match(html,/<a href="#play-area">Play<\/a>/);
  assert.match(html,/<a href="#leaderboard">Rankings<\/a>/);
  assert.match(html,/<aside[^>]*id="leaderboard"/);
  assert.ok(html.indexOf('id="game"')<html.indexOf('id="leaderboard"'));
  assert.match(html,/@media \(prefers-reduced-motion: reduce\)/);
  assert.match(html,/id="feedback"[^>]*aria-live="polite"/);
});

test("result colors are tied to actual answer outcomes rather than connection errors",()=>{
  assert.match(html,/#game\[data-outcome="correct"\]/);
  assert.match(html,/#game\[data-outcome="incorrect"\]/);
  assert.doesNotMatch(html,/#game:has\(\.message\.(good|bad)\)/);
  assert.match(js,/dataset\.outcome=data\.correct\?"correct":"incorrect"/);
  assert.match(js,/dataset\.outcome=correct\?"correct":"incorrect"/);
  assert.equal((js.match(/delete \$\("game"\)\.dataset\.outcome/g)||[]).length,2);
});
