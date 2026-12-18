const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const path=fs.readdirSync('_site/js').find(f=>/^inline-/.test(f)&&fs.readFileSync('_site/js/'+f,'utf8').includes('// PRIORITY DATA:'));
const js=fs.readFileSync('_site/js/'+path,'utf8');
const start=js.indexOf('    // PRIORITY DATA:'),end=js.indexOf('    document.getElementById("txForm").onsubmit',start);
assert(start>0&&end>start);
const first='2026-12-17',today='2026-12-18';
const snap=rows=>{const docs=rows.map(r=>({id:r.id,data:()=>r}));return {size:docs.length,docs,forEach:fn=>docs.forEach(fn)}};
function client(read,{online=true}={}){
 const status=[],reads=[];
 const context={
  startupCachedTx:[{id:'old',date:'2026-12-01'},{id:'today',date:today}],allTx:[{id:'mismatch',date:today}],pendingTx:[],
  getToday:()=>today,uid:'demo',txRef:{},appCleanupHandlers:[],
  window:{fbUser:{uid:'demo'}},navigator:{onLine:online},
  document:{getElementById:()=>null},setTimeout:()=>0,clearTimeout(){},
  boundedFirestoreRead:p=>p,showTxSync:(msg='')=>status.push(msg),debouncedRender(){},cacheTxToLocal(){},
  fbMethods:{query:(_, ...q)=>q,where:(f,o,v)=>[f,o,v],orderBy:(...a)=>a,limit:n=>n,startAfter:d=>d.id,onSnapshot:(_query,_options,next)=>{context.snapshot=next;return ()=>{}},
   getDocsFromServer:q=>{reads.push(q);return read(q,reads.length)}}
 };
 vm.createContext(context);vm.runInContext(js.slice(start,end),context);
 return {context,status,reads,run:(...a)=>vm.runInContext('loadDateRange',context)(...a)};
}
test('all-time totals remain unconfirmed until a second server page completes',async()=>{
 let complete;
 const rows=Array.from({length:250},(_,i)=>({id:'row'+i,date:today}));
 const c=client((_,i)=>i===1?Promise.resolve(snap(rows)):new Promise(r=>complete=r));
 const p=c.run('0000-01-01','9999-12-31',false);
 await new Promise(r=>setImmediate(r));
 assert.equal(c.context.window._mtPeriodIncomplete,true);
 assert.equal(c.context.window.allTx.some(x=>x.id==='mismatch'),false);
 assert.ok(c.reads[1].includes('row249'));
 complete(snap([{id:'last',date:first}]));await p;
 assert.equal(c.context.window._mtPeriodIncomplete,false);assert.equal(c.context.window.allTx.length,251);
});
test('timed-out second page is visibly partial and reselecting can complete the range',async()=>{
 const rows=Array.from({length:250},(_,i)=>({id:'row'+i,date:today}));
 const c=client((_,i)=>i===1?Promise.resolve(snap(rows)):i===2?Promise.reject(new Error('timeout')):Promise.resolve(snap(rows.slice(0,1))));
 await c.run('0000-01-01','9999-12-31',false);
 assert.equal(c.context.window.allTx.length,250);assert.equal(c.context.window._mtPeriodIncomplete,true);
 assert.match(c.status.at(-1),/не полностью/);
 await c.run('0000-01-01','9999-12-31',false);
 assert.equal(c.context.window._mtPeriodIncomplete,false);
});
test('offline history shows only cache rows from requested period without a server call',async()=>{
 const c=client(()=>{throw Error('unexpected')},{online:false});
 await c.run(first,first);
 assert.equal(c.reads.length,0);assert.equal(c.context.window.allTx.length,0);
 assert.equal(c.context.window._mtPeriodIncomplete,true);assert.match(c.status.at(-1),/Нет интернета/);
});
test('switching dates supersedes the previous response',async()=>{
 let old;
 const c=client((_,i)=>i===1?new Promise(r=>old=r):Promise.resolve(snap([{id:'current',date:today}])));
 const unfinished=c.run(first,first);
 await c.run(today,today);
 old(snap([{id:'stale',date:first}]));await unfinished;
 assert.equal(c.context.window.allTx[0].id,'current');assert.equal(c.context.window._mtPeriodIncomplete,false);
});

test('a late retry cannot replace newer records from the live listener',async()=>{
 let complete;
 const c=client(()=>new Promise(resolve=>complete=resolve));
 c.context.document.getElementById=id=>id==='btn-today'?{classList:{contains:()=>true}}:null;
 const retry=c.run(today,today,false);
 c.context.snapshot(snap([{id:'newest',date:today}]));
 complete(snap([]));
 await retry;
 assert.equal(c.context.window.allTx[0].id,'newest');
 assert.equal(c.context.window._mtPeriodIncomplete,false);
});
