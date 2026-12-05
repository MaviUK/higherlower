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
  assert.equal((js.match(/delete \$\("game"\)\.dataset\.outcome/g)||[]).length,3);
});

test("daily challenge has dedicated controls and leaderboard tab",()=>{for(const id of ["daily-start","daily-progress","board-all","board-daily","board-period","board-tag"])assert.ok(html.includes('id="'+id+'"'));assert.match(js,/daily\?"daily_answer":"answer"/);assert.match(js,/wantDaily\?"daily_start":"start"/);assert.match(js,/isDaily\?"daily_board":"board"/);});

test("period rankings expose four tabs and track non-record correct answers",()=>{for(const id of ["board-all","board-daily","board-weekly","board-monthly"])assert.ok(html.includes('id="'+id+'"'));assert.match(js,/rankedApi\("period_board",\{period:boardMode\}\)/);assert.match(js,/if\(data.correct\|\|data.finished\)refreshBoard\(\)/);});

test("achievement cabinet has accessible progress, refresh and unlock notice",()=>{
 for(const id of ["achievements","achievement-grid","achievement-count","achievement-track","achievement-fill","achievement-status","achievement-streak","achievement-refresh","achievement-notice","achievement-notice-text","achievement-dismiss"])assert.ok(html.includes('id="'+id+'"'));
 assert.match(html,/role="progressbar"/);
 assert.match(js,/rankedApi\("achievements",\{token:identity\}\)/);
 assert.match(js,/achievementCodes=new Set\(state.earned.keys\(\)\)/);
 assert.match(js,/if\(data.correct\|\|data.finished\)refreshBoard\(\);\s+refreshAchievements\(\);/);
});

test("friend challenge has shareable invitations, separate answer endpoint and result view",()=>{
 for(const id of ["friend-panel","friend-create","friend-join","friend-invite","friend-link","friend-copy","friend-share","friend-status","friend-result","friend-result-title","friend-players","friend-refresh","friend-expiry","best-label"])assert.ok(html.includes('id="'+id+'"'));
 assert.match(js,/url\.searchParams\.set\("challenge",friendId\)/);
 assert.match(js,/rankedApi\(create\?"friend_create":"friend_join"/);
 assert.match(js,/rankedApi\("friend_answer"/);
 assert.match(js,/rankedApi\("friend_status"/);
 assert.match(js,/if\(friend\)return answerFriend\(guess\)/);
 assert.match(js,/if\(friend\)return startFriend\(false\)/);
});

test("scorecard sharing provides preview, copy, download and native-share controls",()=>{
 for(const id of ["share-dialog","share-heading","share-canvas","share-text","share-close","share-native","share-download","share-copy","share-status","share-run","share-badges","share-friend-result"])assert.ok(html.includes('id="'+id+'"'));
 assert.match(js,/canvas\.toBlob\(blob=>/);
 assert.match(js,/navigator\.canShare\(withImage\)/);
 assert.match(js,/if\(data.finished\)setShareRun\(buildShareCard/);
 assert.match(js,/scorecardLink\(location.origin,location.pathname,card\)/);
});

test("all modes use the expanded server catalogue and practice remembers recent pairs",()=>{
 assert.match(html,/id="catalogue-label"/);
 assert.match(js,/rankedApi\("game_catalog"\)/);
 assert.match(js,/rankedApi\("practice_round",\{used:\[\.\.\.used\],previous,recent:practiceRecent,mode\}\)/);
 assert.match(js,/localStorage\.setItem\(practiceHistoryKey,JSON\.stringify\(practiceRecent\)\)/);
 assert.doesNotMatch(js,/\/rest\/v1\/players/);
 assert.match(js,/data\.provisional\?"Provisional test catalogue"/);
});

test("public profiles open from leaderboard nicknames and details are owner controlled",()=>{
 for(const id of ["profile-dialog","profile-name","profile-status","profile-body","profile-scores","profile-details","profile-copy","profile-settings","profile-mine","profile-visibility","profile-settings-status"])assert.ok(html.includes('id="'+id+'"'));
 assert.match(js,/rankedApi\("public_profile",\{nickname\}\)/);
 assert.match(js,/rankedApi\("profile_visibility",\{token:guestToken,show_details:desired\}\)/);
 assert.match(js,/button.addEventListener\("click",\(\)=>openProfile\(value\)\)/);
});

test("recovery controls use explicit private-code actions and persist retry credential before redemption",()=>{
 for(const id of ["recovery-open","recovery-manage","recovery-dialog","recovery-owner","recovery-restore","recovery-input","recovery-output","recovery-code","recovery-issue","recovery-revoke","recovery-redeem","recovery-copy","recovery-close","recovery-status"])assert.ok(html.includes('id="'+id+'"'));
 assert.match(js,/rankedApi\("recovery_issue",\{token:guestToken,code\}\)/);
 assert.match(js,/rankedApi\("recovery_revoke",\{token:guestToken\}\)/);
 assert.match(js,/rankedApi\("recovery_redeem",\{code,new_token:newToken\}\)/);
 assert.ok(js.indexOf('localStorage.setItem(pendingRecoveryKey,JSON.stringify(recoveryPending))')<js.indexOf('rankedApi("recovery_redeem"'));
 assert.match(js,/confirmGuest\(result.nickname\)/);
 const edge=readFileSync(new URL("../supabase/functions/ranked-leaderboard/index.ts",import.meta.url),"utf8");
 assert.match(edge,/rpc\("hl_guest_authorize"/);
 assert.match(edge,/429,\{"Retry-After":String\(seconds\)\}/);
 assert.match(edge,/const p_token_hash=auth.owner_hash/);
});

test("game and start control precede account setup, and mobile keeps the score visible",()=>{
  assert.ok(html.indexOf('id="game"')<html.indexOf('id="ranked-play"'));
  assert.ok(html.indexOf('id="practice-play"')<html.indexOf('id="game"'));
  assert.match(html,/id="game" hidden aria-label="Game" tabindex="-1"/);
  assert.match(html,/header \{ position:sticky; top:0;/);
  assert.match(html,/#game,#ranked-play,#play-area \{ scroll-margin-top:76px; \}/);
  assert.match(html,/@media \(max-height:500px\) and \(orientation:landscape\)/);
});
test("catalogue load and category changes cannot automatically consume practice time",()=>{
  const load=js.slice(js.indexOf("  async function load(){"));
  assert.match(load,/phase="practice_ready"/);
  assert.doesNotMatch(load,/updateFriendLink\(\);start\(\)/);
  assert.match(js,/\$\("practice-play"\)\.addEventListener\("click",\(\)=>\{if\(phase==="practice_ready"/);
  assert.match(js,/revealGame\(\);startClock\(\)/);
  assert.match(js,/revealGame\(\);startClock\(timeLeft\)/);
  assert.match(js,/scrollIntoView\(\{block:"start",behavior:"instant"\}\)/);
});
