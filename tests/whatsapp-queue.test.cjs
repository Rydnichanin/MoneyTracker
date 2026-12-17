const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const script=fs.readFileSync('_site/js/inline-03.js','utf8');
const get=(a,b)=>{ const i=script.indexOf(a),j=script.indexOf(b,i+1);assert(i>=0&&j>i,a);return script.slice(i,j) };
const wait=()=>new Promise(r=>setImmediate(r));
const row={type:'income',categoryName:'Доставка',subcategory:'F1',account:'Наличные',comment:'Пример 5',waTime:'12:35',date:'2026-12-12',time:'12:40',amount:150,createdAt:12};
const savedRow=(extra={})=>({...row,id:'prior',...extra});
function client({remote=[],state=new Map(),online=true}={}){
 const window={fbUser:{uid:'u1'},validateTx:()=>[],addEventListener:(n,fn)=>events[n]=fn,showToast:t=>messages.push(t)};
 let i=0,reads=[],writes=[], events={},messages=[];
 const methods={waitForPendingWrites:async()=>{},query:(_,q)=>q,where:(f,o,v)=>v,
   doc:(_,id)=>({id:id||'new-'+(++i)}),
   getDocsFromServer:async d=>{reads.push(d);return {forEach:fn=>remote.filter(t=>t.date===d).forEach(t=>fn({id:t.id,data:()=>t}))}},
   setDoc:async({id},data)=>{writes.push({id,data});remote.push({...data,id})}};
 const context=vm.createContext({window,navigator:{onLine:online},fbMethods:methods,fbDB:{},txRef:{},uid:'u1',allTx:[],console,setTimeout,
   appCleanupHandlers:[],cacheTxToLocal(){},safeRender(){},userCacheKey:k=>k,CACHE_TX_KEY:'cache',
   localStorage:{getItem:k=>state.get(k),setItem:(k,v)=>state.set(k,v)}});
 vm.runInContext(get('  function sameActiveDelivery(', '  function initApp() {')+get('    const PENDING_TX_KEY =', '    // PRIORITY DATA:'),context);
 return {window,writes,reads,events,messages,context,state};
}
test('adds immediately while the server response is pending and retains the document id',async()=>{
 const c=client(); assert.equal(c.window.queueMoneyTrackerDelivery([row]),1);
 assert.equal(c.window.allTx[0]._pending,true); assert.equal(c.writes.length,0);
 await wait(); assert.equal(c.writes.length,1);assert.equal(c.window.allTx[0].id,c.writes[0].id);assert.equal(c.window.allTx[0]._pending,undefined);
});
test('deleted records do not block a repeat import; an active record does',async()=>{
 for (const deleted of [{isDeleted:true},{deletedAt:123},{}]) {
  const c=client({remote:[savedRow(deleted)]});c.window.queueMoneyTrackerDelivery([row]);await wait();
  assert.equal(c.writes.length,Object.keys(deleted).length?1:0);
 }
});
test('same delivery twice on one device, but same address with different message time is a new delivery',async()=>{
 const c=client(); assert.equal(c.window.queueMoneyTrackerDelivery([row,row]),1);
 assert.equal(c.window.queueMoneyTrackerDelivery([row]),0);
 assert.equal(c.window.queueMoneyTrackerDelivery([{...row,waTime:'12:36'}]),1);
 await wait();await wait();assert.equal(c.writes.length,2);
});
test('no internet: queue is restored after restart, syncs on connection and does not duplicate known records',async()=>{
 const c=client({online:false});c.window.queueMoneyTrackerDelivery([row]);
 assert.equal(c.reads.length,0);
 const next=client({state:c.state,online:false,remote:[savedRow()]});assert.equal(next.window.allTx[0]._pending,true);
 next.context.navigator.onLine=true;next.events.online();await wait();
 assert.deepEqual(next.reads,[row.date]);assert.equal(next.writes.length,0);assert.equal(next.window.pendingTx.length,0);
});
test('queued delivery can be cancelled offline without contacting Firebase',()=>{
 const c=client({online:false});c.window.queueMoneyTrackerDelivery([row]);assert.equal(c.window.cancelQueuedDelivery(c.window.allTx[0].id),true);
 assert.equal(c.window.allTx.length,0);assert.equal(c.reads.length,0);
 const next=client({state:c.state,online:false});assert.equal(next.window.pendingTx.length,0);
});
test('priority build keeps cached data on cache-only snapshot and does not reset history',()=>{
 const state={pendingTx:[],startupCachedTx:[savedRow()],allTx:[],getToday:()=>row.date,txRef:{},uid:'u1',fbMethods:{query(){},where(){},orderBy(){},onSnapshot(q,opt,cb){ assert.equal(opt.includeMetadataChanges,true);state.cb=cb}},
   window:{fbUser:{uid:'u1'}},cacheTxToLocal:(rows,days)=>state.saved={rows,days},showTxSync:(t)=>{state.status=t},debouncedRender(){},document:{getElementById:id=>id==='btn-today'?{classList:{contains:()=>state.isToday}}:null}};
 state.appCleanupHandlers=[];
 vm.createContext(state);vm.runInContext(get('    // PRIORITY DATA:', '    document.getElementById("txForm").onsubmit'),state);
 assert.equal(vm.runInContext('getTodayRows().length',state),1);
 state.cb({metadata:{fromCache:true},forEach(){}});assert.equal(state.saved,undefined);
 state.isToday=false;state.window.allTx=[{id:'visible-history'}];
 state.cb({metadata:{fromCache:false},forEach(){}});assert.equal(state.window.allTx[0].id,'visible-history');assert.equal(state.saved.rows.length,0);
});
