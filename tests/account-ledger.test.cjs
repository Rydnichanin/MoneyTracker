const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const index = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8').replace(/\r\n/g,'\n');
const build = fs.readFileSync(path.join(__dirname, '../scripts/build-site-priority.py'), 'utf8');
const helper = index.slice(index.indexOf('  function calculateAccountLedger('), index.indexOf('  function renderTransactionView()'));
const fixture = [
  {id:'before',date:'2026-12-17',type:'income',account:'cash',amount:'2000'},
  {id:'expense',date:'2026-12-18',type:'expense',account:'cash',amount:500},
  {id:'transfer',date:'2026-12-18',type:'transfer',fromAccount:'cash',toAccount:'card',amount:200},
  {id:'deleted',type:'income',account:'cash',amount:10000,isDeleted:true},
  {id:'pending',type:'income',account:'card',amount:10000,_pending:true}
];
test('no partial or foreign user ledger; confirmed balances ignore today filter, transfer/deletion/pending correct', () => {
  const el={innerHTML:''};
  const window={fbUser:{uid:'one'},allTx:[fixture[1],fixture[2]]};
  const ctx={window,document:{getElementById:()=>el}, ACCOUNTS:[{name:'cash',initialBalance:1000},{name:'card'}],esc:String};
  vm.createContext(ctx);
  vm.runInContext(helper+'\nrenderAccountBalances()',ctx);
  assert.match(el.innerHTML, /btn-all/);
  assert.doesNotMatch(el.innerHTML, /300/);
  window._mtAccountLedger={uid:'one',rows:fixture.slice(),loadedAt:Date.now()};
  vm.runInContext("renderAccountBalances()",ctx);
  assert.match(el.innerHTML,/cash: .*2(?:,|\s)300/);
  assert.match(el.innerHTML,/card: .*200/);
  const confirmed=el.innerHTML;
  window.allTx=[fixture[0]];
  vm.runInContext("renderAccountBalances()",ctx);
  assert.equal(el.innerHTML, confirmed);
  window.fbUser.uid='two';
  vm.runInContext("renderAccountBalances()",ctx);
  assert.match(el.innerHTML,/btn-all/);
  assert.doesNotMatch(el.innerHTML,/2(?:,|\s)300/);
  window.fbUser.uid='one';
  vm.runInContext("invalidateAccountLedger()",ctx);
  assert.ok(window._mtAccountLedger.stale);
  assert.doesNotMatch(el.innerHTML,/2(?:,|\s)300/);
});
test('only explicit All time/date selection can confirm a distinct snapshot; startup remains today-only', () => {
  assert.match(build,/confirmLedger = false/);
  assert.match(build,/confirmLedger && from === '0000-01-01' && to === '9999-12-31'/);
  assert.match(build,/ledgerRevision === \(window\._mtLedgerRevision \|\| 0\)/);
  assert.match(build,/window\._mtAccountLedger = \{uid, rows: rows\.map\(tx => \(\{\.\.\.tx\}\)\)/);
  assert.match(build,/if \(mode === 'all'\) \{ loadDateRange\('0000-01-01','9999-12-31',false,true\)/);
  assert.match(build,/const todayQuery = fbMethods\.query\(txRef, fbMethods\.where\("date", "==", todayForPriority\)/);
  assert.match(build,/if \(window\._mtAccountLedger\?\.uid === uid\) delete window\._mtAccountLedger/);
});
