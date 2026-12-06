import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {portraitCatalog} from "../game.js";
const data=JSON.parse(readFileSync(new URL("../portraits.json",import.meta.url),"utf8"));
const js=readFileSync(new URL("../game.js",import.meta.url),"utf8");
const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
test("provisional portrait set has unique names and valid credited Commons metadata",()=>{
  const catalogue=portraitCatalog(data);
  assert.equal(catalogue.size,data.portraits.length);
  assert.equal(catalogue.size,300);
  assert.equal(new Set(data.portraits.map(p=>p.url)).size,300);
  for(const name of ["Gabriel Magalhães","Ollie Watkins","Harry Kane","Son Heung-Min","Mohamed Salah","Declan Rice"])assert.ok(catalogue.has(name),"Missing "+name);
  assert.equal(new Set(data.portraits.map(p=>p.slug)).size,catalogue.size);
  assert.ok(data.portraits.every(p=>/^pl-\d+$/.test(p.slug)));
});
test("untrusted URL, missing attribution and duplicate name are rejected",()=>{
  const p=data.portraits[0], one=x=>portraitCatalog({status:"provisional",portraits:[x]}).size;
  assert.equal(one({...p,url:"https://upload.wikimedia.org.evil.test/wikipedia/commons/photo.jpg"}),0);
  assert.equal(one({...p,source:"javascript:alert(1)"}),0);
  assert.equal(one({...p,license_url:"https://example.com/"}),0);
  assert.equal(one({...p,author:""}),0);
  assert.equal(portraitCatalog({status:"provisional",portraits:[p,p]}).size,0);
  assert.equal(portraitCatalog(null).size,0);
});
test("both quiz rendering paths have portraits and summary screens clear them",()=>{
  assert.equal((js.match(/renderPortrait\("left",q\.a_name\);renderPortrait\("right",q\.b_name\);/g)||[]).length,2);
  assert.equal((js.match(/renderPortrait\("left",guestName,false\);renderPortrait\("right","Target",false,"10"\);/g)||[]).length,2);
  assert.match(js,/version!==portraitVersions\[side\]/);
  assert.match(js,/img\.addEventListener\("error"/);
  assert.match(js,/img\.referrerPolicy="no-referrer"/);
  assert.match(js,/credit\.replaceChildren\(source,document\.createTextNode\(" · "\),licence\)/);
  assert.match(html,/id="left-photo-credit"/);assert.match(html,/id="right-photo-credit"/);
  assert.match(html,/object-fit:contain/);
});

test("photo attribution is available in a collapsed section outside both cards",()=>{
  const arena=html.slice(html.indexOf('<div class="arena">'),html.indexOf('<div class="buttons">'));
  assert.doesNotMatch(arena,/photo-credit/);
  assert.match(html,/<details class="photo-credits" id="photo-credits" hidden><summary>Photo credits<\/summary>/);
  assert.doesNotMatch(html,/<details[^>]*id="photo-credits"[^>]*\bopen\b/);
  assert.ok(html.indexOf('id="photo-credits"')>html.indexOf('id="restart"'));
  assert.match(js,/\$\("photo-credits"\)\.hidden=\$\("left-photo-credit"\)\.hidden&&\$\("right-photo-credit"\)\.hidden/);
  assert.match(js,/credit\.hidden=false;refreshPhotoCredits\(\)/);
});
