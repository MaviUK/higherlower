import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {portraitCatalog,portraitImageURLs,createPortraitLoader} from "../game.js";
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

const thumb="https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/Example.jpg/330px-Example.jpg";
const original="https://upload.wikimedia.org/wikipedia/commons/a/ab/Example.jpg";
test("portrait retry stays on Commons, uses the identical sized thumbnail and removes tracking",()=>{
  assert.deepEqual(portraitImageURLs(thumb+"?utm_source=commons&utm_content=thumbnail"),[thumb,thumb.replace("thumb.wikimedia.org","upload.wikimedia.org")]);
  assert.deepEqual(portraitImageURLs(original),[original]);
  assert.deepEqual(portraitImageURLs("https://upload.wikimedia.org.evil.test/wikipedia/commons/example.jpg"),[]);
  assert.deepEqual(portraitImageURLs("https://evil.test/wikipedia/commons/example.jpg"),[]);
  for(const portrait of data.portraits)assert.ok(portraitImageURLs(portrait.url).length>0);
});

function imageHarness(outcomes){
  const requests=[];
  const makeImage=()=>new class extends EventTarget{
    naturalWidth=0;naturalHeight=0;
    set src(url){
      requests.push(url);
      const outcome=outcomes.shift();
      if(outcome==="hang")return;
      queueMicrotask(()=>{
        if(outcome==="load"){this.naturalWidth=330;this.naturalHeight=400;}
        this.dispatchEvent(new Event(outcome==="load"?"load":"error"));
      });
    }
    removeAttribute(){}
  };
  return {makeImage,requests};
}
test("portrait loader shares pending and successful requests between rounds",async()=>{
  const h=imageHarness(["load"]);
  const load=createPortraitLoader(h);
  const first=load(thumb+"?utm_source=commons"),second=load(thumb);
  assert.equal(first,second);
  const photo=await first;
  assert.ok(photo);
  assert.equal(await load(thumb),photo);
  assert.deepEqual(h.requests,[thumb]);
  assert.equal(photo.referrerPolicy,"no-referrer");
});
test("failed or stalled thumbnail retries once and a failed image can be retried later",async()=>{
  const h=imageHarness(["hang","error","error","load"]);
  const load=createPortraitLoader({...h,timeoutMs:10});
  assert.equal(await load(thumb),null);
  assert.ok(await load(thumb));
  assert.deepEqual(h.requests,[thumb,thumb.replace("thumb.wikimedia.org","upload.wikimedia.org"),thumb,thumb.replace("thumb.wikimedia.org","upload.wikimedia.org")]);
});
test("cache evicts the least recently used image and does not retry originals",async()=>{
  const h=imageHarness(["load","load","load","error","load"]);
  const load=createPortraitLoader({...h,limit:1});
  await load(thumb);
  await load(original);
  await load(thumb);
  assert.equal(await load(original),null);
  assert.ok(await load(original));
  assert.deepEqual(h.requests,[thumb,original,thumb,original,original]);
});
