const { test } = require('node:test'), a = require('node:assert/strict'), fs = require('node:fs'), vm=require('node:vm');
const sw=fs.readFileSync('_site/sw.js','utf8'), html=fs.readFileSync('_site/index.html','utf8');
const origin='https://example.test', base=origin+'/MoneyTracker/';
function boot() {
 const events={}, stores=new Map(), jobs=[], used=[], removed=[];
 let fail=()=>false;
 class Req {
  constructor(raw,opts={}) { if(typeof raw==='object'&&raw.url)Object.assign(this,raw,opts);else Object.assign(this,{method:'GET',url:String(raw)},opts); }
 }
 const response=(url, type='text/javascript')=>({ok:true,url,headers:{get:()=>type},clone:()=>response(url,type)});
 const fetch=async(req,options={})=>{used.push({...req,...options});const status=fail(req);if(status===true)throw new Error('network unavailable');if(status==='hang')return new Promise(()=>{});return response(req.url,status==='other'?'text/plain':req.mode==='navigate'?'text/html':'text/javascript')};
 const caches={
  open:async name=>{if(!stores.has(name))stores.set(name,new Map());const s=stores.get(name);
   return {addAll:async reqs=>{const all=await Promise.all(reqs.map(async r=>[r.url,await fetch(r)]));all.forEach(([k,v])=>s.set(k,v));},match:async r=>s.get(r.url??r),put:async(r,v)=>s.set(r.url??r,v)}},
  match:async r=>{for(const s of stores.values()){if(s.has(r.url??r))return s.get(r.url??r)}},
  keys:async()=>[...stores.keys()],delete:async name=>{removed.push(name);stores.delete(name)}
 };
 const self={location:{origin},registration:{scope:base},clients:{claim:async()=>{}},addEventListener:(k,fn)=>events[k]=fn,skipWaiting:async()=>jobs.push('activate')};
 vm.runInNewContext(sw,{self,URL,Request:Req,fetch,caches,Response,setTimeout,clearTimeout});
 const run=(key,opts={})=>{let p; events[key]({...opts,waitUntil:x=>p=x,respondWith:x=>p=x});return p};
 return {caches,used,jobs,removed,fail:f=>fail=f,install:()=>run('install'),activate:()=>run('activate'),nav:path=>run('fetch',{request:new Req(base+path,{mode:'navigate'})}),request:url=>run('fetch',{request:new Req(url)})};
}
test('every first-screen script and style is versioned and preloaded before activating', async ()=>{
 const h=boot();await h.install();a.equal(h.jobs.length,1);
 const assets=[...html.matchAll(/(?:src|href)="\.\/((?:style\.css|js\/[\w.-]+\.js)\?build=[a-f\d]{14})"/g)].map(x=>x[1]);
 a.ok(assets.length>=8);
 for(const f of assets)a.ok(h.used.some(r=>r.url===base+f),f);
 const fail=boot();fail.fail(r=>r.url.includes('style.css'));await a.rejects(fail.install());a.equal(fail.jobs.length,0);
});
test('offline warm start serves the cached shell and versioned assets',async ()=>{
 const h=boot();await h.install();const count=h.used.length;h.fail(()=>true);
 for(const route of ['', 'index.html', '?profileStartup'])a.equal((await h.nav(route)).url,base+'index.html');
 const asset=html.match(/src="\.\/(js\/inline-01\.js\?build=[^"]+)"/)[1];
 a.equal((await h.request(base+asset)).url,base+asset);
 a.equal(h.used.length,count+3); // failed online probes; no extra asset network requests
});
test('online WebView sees fresh HTML even with stale cached shell; bad or slow network falls back',async ()=>{
 const h=boot();await h.install();
 a.equal((await h.nav('index.html?probe')).url,base+'index.html?probe');
 a.equal(h.used.at(-1).cache,'no-store');
 h.fail(()=> 'other');
 a.equal((await h.nav('index.html?probe')).url,base+'index.html');
 h.fail(()=> 'hang');
 const start=Date.now();
 a.equal((await h.nav('index.html?probe')).url,base+'index.html');
 a.ok(Date.now()-start < 1500);
 a.equal(h.nav('fresh.html'),undefined);
 a.equal(fs.readFileSync('_site/fresh.html','utf8'),html);
});
test('auth and live backends bypass app caching; only version-pinned SDK is cached',async ()=>{
 const h=boot();await h.install();
 a.equal(h.nav('auth.html'),undefined);
 a.equal(h.request('https://firestore.googleapis.com/google.firestore.v1.Firestore/Listen'),undefined);
 a.equal(h.request('https://identitytoolkit.googleapis.com/v1/accounts:lookup'),undefined);
 const sdk='https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js';
 await h.request(sdk);const count=h.used.length;h.fail(()=>true);await h.request(sdk);a.equal(h.used.length,count);
 await h.request(base+'version.json');a.equal(h.used.at(-1).cache,'no-store');
});
test('the same-origin Firebase mirror caches the pinned SDK collection and serves it offline',async()=>{
 const h=boot();await h.install();
 const sdks=['app','auth','firestore'].map(name=>base+'js/vendor/firebase/10.7.1/firebase-'+name+'.js');
 for(const sdk of sdks) a.equal((await h.request(sdk)).url,sdk);
 const count=h.used.length;
 h.fail(()=>true);
 for(const sdk of sdks) a.equal((await h.request(sdk)).url,sdk);
 a.equal(h.used.length,count);
 a.equal(h.request(base+'js/vendor/firebase/10.7.2/firebase-app.js'),undefined);
});
test('activation does not clear caches belonging to other projects',async ()=>{
 const h=boot();await h.caches.open('another-app');await h.caches.open('moneytracker-shell-old');await h.caches.open('moneytracker-shell-recent');await h.install();await h.activate();a.deepEqual(h.removed,['moneytracker-shell-old']);
});
