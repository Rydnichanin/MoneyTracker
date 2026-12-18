// Read the real handlers, with synthetic forms and deferred Firestore calls.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8').replace(/\r\n/g,'\n');
function handler(start, end) {
  const a = html.indexOf(start), b = html.indexOf(end, a);
  assert.ok(a >= 0 && b > a);
  return html.slice(a,b);
}
function fixture(source, values, txs = []) {
  const fields = Object.fromEntries(Object.entries(values).map(([k,value])=>[k,{value}]));
  fields._editDialog = {remove(){delete fields._editDialog;}};
  const writes = [], toasts = [];
  let cached;
  function defer(payload) {return new Promise((ok, fail)=>writes.push({payload,ok,fail}));}
  const window = {
    allTx:txs, fbUser:{uid:'synthetic'}, isMaintenanceTx:()=>false, firebaseErrorRu:()=>'', showToast:(...v)=>toasts.push(v),
    fbMethods:{collection(){},doc(){},addDoc:(_,data)=>defer(data),updateDoc:(_,data)=>defer(data)}
  };
  vm.runInNewContext(source,{window,document:{getElementById:k=>fields[k]??null},
    safeRender(){}, cacheTxToLocal(){cached=window.allTx.map(x=>({...x}));},console:{error(){}}});
  return {window,fields,writes,toasts,get cached(){return cached;}};
}
const transfer = handler('  const transferWrites','  window.runRenderTaskSafely');
const edit = handler('  const recordEditsInFlight','\n  };\n') + '\n  };\n';
test('same pending transfer records one write; different transfer stays available', async () => {
  const f=fixture(transfer,{transferFrom:'cash',transferTo:'card',transferAmount:'500',transferDate:'2026-01-01'});
  const a=f.window.doTransfer();
  await f.window.doTransfer();
  assert.equal(f.writes.length,1);
  f.fields.transferAmount.value='800';
  const b=f.window.doTransfer();
  assert.equal(f.writes.length,2);
  f.writes[0].ok(); await a;
  assert.equal(f.fields.transferAmount.value,'800');
  f.writes[1].ok(); await b;
  assert.equal(f.fields.transferAmount.value,'');
});
test('failed transfer permits deliberate retry', async () => {
  const f=fixture(transfer,{transferFrom:'cash',transferTo:'card',transferAmount:'500',transferDate:'2026-01-01'});
  const a=f.window.doTransfer();
  f.writes[0].fail(Error('permission denied')); await a;
  assert.equal(f.fields.transferAmount.value,'500');
  const b=f.window.doTransfer();
  assert.equal(f.writes.length,2);
  f.writes[1].ok(); await b;
});
function editFixture() {
  return fixture(edit, {_editAmt:'200',_editCat:'Fuel',_editAcc:'cash',_editType:'expense',_editDate:'2026-01-01',_editTime:'12:00',_editComment:'New'},
    [{id:'existing',amount:100,comment:'Old'}]);
}
test('failed shared edit never changes totals or cache; form remains for retry', async () => {
  const f=editFixture(), a=f.window.confirmEditTx('existing');
  await f.window.confirmEditTx('existing');
  assert.equal(f.writes.length,1);
  assert.equal(f.window.allTx[0].amount,100);
  f.writes[0].fail(Error('permission denied')); await a;
  assert.equal(f.window.allTx[0].amount,100);
  assert.equal(f.cached,undefined);
  assert.equal(f.fields._editAmt.value,'200');
  assert.ok(f.fields._editDialog);
  const b=f.window.confirmEditTx('existing');
  f.writes[1].ok(); await b;
  assert.equal(f.window.allTx[0].amount,200);
  assert.equal(f.cached[0].amount,200);
  assert.equal(f.fields._editDialog,undefined);
});
test('an in-flight edit cannot overwrite a newer snapshot or an unrelated row',async()=>{
  const f=editFixture(), a=f.window.confirmEditTx('existing');
  f.window.allTx=[{id:'existing',amount:350},{id:'other',amount:700}];
  f.writes[0].ok(); await a;
  assert.equal(f.window.allTx[0].amount,350);
  assert.equal(f.window.allTx[1].amount,700);
});
