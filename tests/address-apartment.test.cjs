const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
function section(file, from, until, expose = '') {
  const source = fs.readFileSync(file, 'utf8');
  const begin = source.indexOf(from), end = source.indexOf(until, begin);
  assert.ok(begin >= 0 && end > begin, file);
  return vm.runInNewContext(source.slice(begin, end) + '\n' + expose, {});
}
const rules = section('index.html', '  const DACHA_PRICE', '  // "Обучение":', '({structuredAddress, exactAddressKey, detectAddressType})');
const ai = section('ai_parser.js', '  function normalize(', '  function render()', '({structuredAddress, exactAddressKey, resolveOrders, buildPrompt})');
const wrapper = section('js/address-parser.js', '  const normalize', '  async function install', '({structuredAddress, exactAddressKey, transformAddress, findSaved})');
const rates = {F1:{under:150,flat:300},'ALLEY PUB':{under:600,flat:900},'LSK CARGO':{under:600,flat:900}};
const saved = (addr,type,price) => ({addr,type,price});
const aiOrder = (address, book = [], point = 'F1') => ai.resolveOrders([{point,address,type:'under',amount:150,confidence:.27}],book)[0];
function check(address,book,kind,amount,point='F1') {
  const standard=rules.detectAddressType(address,rates[point],book);
  assert.equal(standard.type,kind==='flat'?'до квартиры':kind==='under'?'до подъезда':'другое',address);
  assert.equal(standard.amount,amount,address);
  assert.equal(standard.confident,true);
  const smart=aiOrder(address,book,point);
  assert.equal(smart.type,kind,address);
  assert.equal(smart.amount,amount,address);
  assert.equal(smart.uncertain,false);
}
test('clean three-part spellings default to apartment and explicit п keeps entrance', () => {
  for (const address of ['1-26-78', '1, 26, 78', '1 26 78', '1 — 26 — 78', '01\u202f26\u00a078']) {
    for (const path of [rules,ai,wrapper]) assert.equal(path.structuredAddress(address).key,'1-26-78');
    check(address,[],'flat',300);
    assert.equal(wrapper.transformAddress(address,saved('1-26','under',150)),address);
  }
  for (const address of ['1-2-1п','1-2-1 п','1, 2, 1 подъезд','1 2 1 пд']) {
    check(address,[saved('1-2-1','flat',750)],'under',150);
    assert.equal(wrapper.transformAddress(address,null),address);
  }
});
test('exact normalized saved type and price override heuristics; numeric prefixes never match either direction', () => {
  check('1, 2, 1',[saved('01-02-01','under',475)],'under',475);
  check('1-2-1 п',[saved('01-02-01п','flat',525)],'flat',525);
  check('1-2-10',[saved('1-2-1','under',475)],'flat',300);
  check('1-2-1',[saved('1-2-10','under',475)],'flat',300);
  check('1-2-1',[saved('1-2-1п','under',475)],'flat',300);
  check('1-2-1',[saved('01, 02, 01','other',725)],'other',725);
  assert.equal(wrapper.findSaved('1-2-10',[saved('1-2-1','under',475)]),null);
  assert.equal(wrapper.findSaved('1-2-1',[saved('1-2-10','under',475)]),null);
  assert.equal(wrapper.findSaved('1-2-1п',[saved('1-2-1','under',475)]),null);
  assert.equal(wrapper.findSaved('1, 2, 1',[saved('1-2-1','under',475)]).price,475);
});
test('existing cottage and garage tariff behavior is unchanged', () => {
  assert.equal(rules.detectAddressType('гараж 3',rates.F1,[]).amount,150);
  assert.equal(rules.detectAddressType('гараж 3',rates['ALLEY PUB'],[]).amount,600);
  assert.equal(ai.resolveOrders([{point:'F1',address:'коттедж 3',type:'under',confidence:1}],[])[0].amount,150);
});
test('unrelated tariffs and two-component entrance remain unchanged', () => {
  check('1-2-1',[],'flat',900,'ALLEY PUB');
  check('1-2-1п',[],'under',600,'ALLEY PUB');
  assert.match(ai.buildPrompt([]),/ALLEY PUB: до подъезда 600, до квартиры 900/);
  assert.equal(rules.detectAddressType('1-26',rates.F1,[]).type,'до подъезда');
  assert.equal(rules.detectAddressType('1-26',rates.F1,[]).amount,150);
  for (const invalid of ['1-26','0-26-78','1-0-78','1-26-0','01:26:78','[1.26, 7:08]', '+7 777 123 4567','777 123 4567','1-26-78 150 ₸','1-26-78-9','1-26-78\n150','F1: 1 26 78','150 ₸']) {
    for (const path of [rules,ai,wrapper]) assert.equal(path.structuredAddress(invalid),null,invalid);
  }
});

test('address search normalizes separators, distinguishes exact from similar and keeps row indices for deletion', async () => {
  const src=fs.readFileSync('index.html','utf8');
  const section=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
  const nodes={addrSearch:{value:'1, 2, 1',focus(){this.focused=true}},addrList:{},addrSearchCount:{},addrSearchClear:{}};
  const window={showConfirm:(text,callback)=>{window.confirm={text,callback}},showToast:()=>{}};
  let rows=[saved('1-2-10','under',150),saved('1-2-1','flat',300),saved('1-2-1п','under',150),saved('1-2-1','other',500)];
  const ctx={window,document:{getElementById:key=>nodes[key]},loadCustomAddresses:()=>rows,loadCustomAddressesAsync:async()=>rows,saveCustomAddresses:async next=>{rows=next},updatePricesSummary(){},esc:String};
  vm.runInNewContext(section('  function structuredAddress(', '  function detectAddressType(')+section('  const deleteAddressToken', '  // Массовое добавление адресов')+section('  function addressSearchRows(', '  window.openPricesScreen'),ctx);
  window.renderAddressSearch();
  assert.match(nodes.addrSearchCount.textContent,/4 из 4.*точных: 2/);
  assert.match(nodes.addrList.innerHTML,/deleteCustomAddr\(1\).*deleteCustomAddr\(3\).*deleteCustomAddr\(0\)/s);
  window.deleteCustomAddr(3);
  assert.match(window.confirm.text,/1-2-1/);
  await window.confirm.callback();
  assert.deepEqual(rows.map(x=>x.price),[150,300,150]);
  assert.match(nodes.addrSearchCount.textContent,/3 из 3.*точных: 1/);
  nodes.addrSearch.value='99-99-99';window.renderAddressSearch();
  assert.match(nodes.addrList.innerHTML,/Ничего не найдено/);
  window.clearAddressSearch();
  assert.equal(nodes.addrSearch.value,'');assert.equal(nodes.addrSearch.focused,true);
  assert.equal(nodes.addrSearchClear.hidden,true);
  assert.match(nodes.addrSearchCount.textContent,/Всего адресов: 3/);
});
