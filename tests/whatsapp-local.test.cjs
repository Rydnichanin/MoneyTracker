const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const index=fs.readFileSync('index.html','utf8');
const cut=(a,b)=>{const i=index.indexOf(a),j=index.indexOf(b,i+1);assert(i>=0&&j>i);return index.slice(i,j)};
function setup(value) {
 const history=[], warnings=[], button={disabled:false};
 const window={showToast:msg=>warnings.push(msg),fbUser:{uid:"test"},moneyTrackerWorkDate:()=>"2026-12-17",queueMoneyTrackerDelivery(rows,accepted){rows.forEach(r=>accepted.add(r));return rows.length}};
 const fields={waInput:{value,addEventListener(){}},nightMode:{addEventListener(){}},waResult:{style:{}},saveWABtn:{}};
 const context=vm.createContext({
   window, nightMode:false, waEntries:[], renderWAResult(){},loadCustomAddresses:()=>[],
   localStorage:{getItem:()=>null},
   document:{getElementById:x=>fields[x],querySelector:()=>button},
   upsertClient:async(_phone,address,_date,data)=>{history.push({address,point:data.point})}
 });
 vm.runInContext(cut('  const DACHA_PRICE','  // "Обучение":')+cut('  function deliveryRates(', '  function renderWAResult')+cut('  window.saveWA = async','  // ── АВТОМАТИЧЕСКИЙ'),context);
 return {window,history,warnings,button,context};
}
const plain=x=>JSON.parse(JSON.stringify(x));
test('local WhatsApp button handles F1/F3 timestamps, п/кв and phone before or after address',async()=>{
 const c=setup('[17.12, 12:01] +7 700 000 00 00\nКафе: F1\n1-26-78п\n[17.12, 12:02] Кафе: F3\n1-26-78кв\n+7 700 000 00 01');
 await c.window.parseWA();
 const rows=plain(c.context.waEntries);
 assert.deepEqual(rows.map(({point,address,amount,msgTime})=>({point,address,amount,msgTime})),[
   {point:'F1',address:'1-26-78п',amount:150,msgTime:'12:01'},
   {point:'F3',address:'1-26-78кв',amount:300,msgTime:'12:02'}
 ]);
 assert.deepEqual(c.history,[],'preview does not write client history');
 await c.window.saveWA();
 assert.deepEqual(c.history,[{point:'F1',address:'1-26-78п'},{point:'F3',address:'1-26-78кв'}]);
 assert.equal(c.button.disabled,false);
});
test('single message without timestamp parses locally and ignores accompanying phone',async()=>{
 const c=setup('F3: 1, 26, 78 +7 700 000 00 01');
 await c.window.parseWA();
 const [row]=c.context.waEntries;
 assert.equal(row.address,'1, 26, 78');
 assert.equal(row.amount,300);
});
test('loading optional AI must not overwrite local parser or save, even if credentials are missing',async()=>{
 const parse=async()=>{calls++};let calls=0;
 let saved=0;const save=()=>{saved++};
 const window={parseWA:parse,saveWA:save};
 const btn={};
 vm.runInNewContext(fs.readFileSync('ai_parser.js','utf8'),{
   window,localStorage:{getItem:()=>null}, document:{getElementById(){throw Error('AI alias accessed the old UI')},querySelector:()=>btn},
   console:{warn(){}},fetch(){throw Error('Unexpected external call')}
 });
 assert.equal(window.parseWA,parse);
 assert.equal(window.saveWA,save);
 await window.parseWAWithAI();
 assert.equal(calls,1);
 await window.saveWAWithAI();assert.equal(saved,1);
});
