const { test }=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const files=fs.readdirSync('_site/js').filter(n=>/^inline-/.test(n)).map(n=>fs.readFileSync('_site/js/'+n,'utf8'));
const js=files.find(s=>s.includes('const recurringPaymentsInFlight'));
assert.ok(files.some(s=>/window\.fbMethods\s*=\s*\{[^}]*runTransaction/.test(s)));
const begin=js.indexOf('  const recurringPaymentsInFlight'),end=js.indexOf('  window.openAddRecurringBillModal',begin);
const dateStart=js.indexOf('  const recurringWorkDate'),dateEnd=js.indexOf('  window.renderRecurringBills',dateStart);
function fixture({fail=false,retry=false,month=[],changeAccount=false,localBill={},remoteBill={},date='2027-01-31',state=null,clock=Date}={}){
 const bill={id:'power',title:'Power',amount:120,...localBill};
 const remote={...bill,paidMonths:[...month],...remoteBill};
 state ||= {bills:[remote,{id:'untouched',title:'Cable',amount:55,paidMonths:['2026-09']}], expenses:[],rev:0, ids:0};
 const allowed=',users,user,transactions';
 const doc = (...args)=> args[0]?.key ? {key:args[0].key+'/random-'+(++state.ids)} : {key: args.join()};
 const collection=(...args)=>({key:args.join()});
 const log=[],events=[];
 const window={moneyTrackerWorkDate:date?()=>date:undefined,fbUser:{uid:'user'},fbDB:null,ACCOUNTS:[{name:'Cash'}],getRecurringBills:()=>[bill],showToast:(...msg)=>log.push(msg),dispatchEvent:e=>events.push(e.type)};
 window.fbDB={ test:true }; const source=window.fbDB;
 const fbMethods={doc:(...args)=>doc(...args.map(a=>a===source?'':a)),collection:(...args)=>collection(...args.map(a=>a===source?'':a)),
  runTransaction:async(db,run)=>{
   let result, ops;
   for(let n=0;n<5;n++){
    const rev=state.rev;ops=[];
    result=await run({
     get:async ref=>{assert.equal(ref.key,',users,user');return {exists:()=>true,data:()=>({recurringBills:JSON.parse(JSON.stringify(state.bills))})}},
     set:(ref,data)=>{assert.ok(ref.key.startsWith(allowed));ops.push(['expense',ref.key,data])},
     update:(ref,data)=>{assert.equal(ref.key,',users,user');ops.push(['settings',data.recurringBills])}
    });
    if(rev!==state.rev || (retry&&n===0))continue;
    if(fail)throw Error('permission denied');
    if(changeAccount)window.fbUser={uid:'new-user'};
    for(const [kind,a,b] of ops) {
      if(kind==='settings')state.bills=JSON.parse(JSON.stringify(a));
      else state.expenses.push({id:a,...b});
    }
    if(ops.length)state.rev++;
    return result;
   }
   throw Error('too many transaction retries');
  }};
 window.fbMethods=fbMethods;
 const context=vm.createContext({window,confirm:()=>true,Date:clock,Event,console});
 vm.runInContext(js.slice(dateStart,dateEnd)+js.slice(begin,end),context);
 return {window,state,log,events};
}
test('rejected recurring write records neither flag nor expense and never shows success',async()=>{
 const c=fixture({fail:true});await c.window.payRecurringBill('power');
 assert.deepEqual(c.state.bills[0].paidMonths,[]);assert.equal(c.state.expenses.length,0);
 assert.equal(c.log.length,1);assert.equal(c.log[0][1],'error');assert.equal(c.events.length,0);
});
test('double tap and Firestore callback retry create exactly one untouched auto-ID expense and month flag',async()=>{
 const c=fixture({retry:true,month:['2026-12']});
 await Promise.all([c.window.payRecurringBill('power'),c.window.payRecurringBill('power')]);
 assert.equal(c.state.expenses.length,1);assert.equal(c.state.ids,1);
 assert.deepEqual(c.state.bills[0].paidMonths,['2026-12','2027-01']);
 assert.deepEqual(c.state.bills[1].paidMonths,['2026-09']);
 assert.equal(c.state.expenses[0].date,'2027-01-31');assert.equal(c.state.expenses[0].amount,120);
 assert.equal(c.log.length,1);
});
test('two independent clients cannot duplicate a payment for the same month',async()=>{
 const a=fixture(),b=fixture({state:a.state});
 await Promise.all([a.window.payRecurringBill('power'),b.window.payRecurringBill('power')]);
 assert.equal(a.state.expenses.length,1);assert.deepEqual(a.state.bills[0].paidMonths,['2027-01']);
 assert.equal([a,b].filter(c=>c.log[0][1]==='warn').length,1);
});
test('an existing paid flag is retained without another expense; another account receives no UI update',async()=>{
 const prior=fixture({month:['2027-01']});await prior.window.payRecurringBill('power');
 assert.equal(prior.state.expenses.length,0);assert.deepEqual(prior.state.bills[0].paidMonths,['2027-01']);
 const switched=fixture({changeAccount:true});await switched.window.payRecurringBill('power');
 assert.equal(switched.state.expenses.length,1);assert.equal(switched.log.length,0);assert.equal(switched.events.length,0);
});
test('a changed bill asks the user to check the new amount without making a write',async()=>{
 const c=fixture({remoteBill:{amount:350}});await c.window.payRecurringBill('power');
 assert.equal(c.state.expenses.length,0);assert.equal(c.log[0][1],'warn');
});
test('backup work date honors the 03:00 cutoff on the first of a month',async()=>{
 const local=new Date(2027,1,1,2,30,0);
 class Clock extends Date { constructor(...args){super(...(args.length?args:[local.getTime()]));} }
 const c=fixture({date:null,clock:Clock});await c.window.payRecurringBill('power');
 assert.equal(c.state.expenses[0].date,'2027-01-31');
 assert.deepEqual(c.state.bills[0].paidMonths,['2027-01']);
 assert.equal(files.filter(s=>s.includes('t.isDeleted || t.deletedAt || t._pending || !t.date')).length,1);
 assert.equal((js.match(/t\.isDeleted \|\| t\.deletedAt \|\| t\._pending \|\| !t\.date/g)||[]).length,2);
});

