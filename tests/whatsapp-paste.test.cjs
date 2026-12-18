const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const src = fs.readFileSync('_site/js/inline-03.js','utf8');
const html = fs.readFileSync('_site/index.html','utf8');
const section = (a,b) => src.slice(src.indexOf(a), src.indexOf(b,src.indexOf(a)));
const parse = vm.runInNewContext(section('  const DACHA_PRICE','  // "Обучение":') +
  section('  function deliveryRates(', '  function clearWAResult(') + 'parseDeliveryMessages');

test('WhatsApp timestamps, phone placement, shop rates and multiple orders', () => {
  const text = '[18.12.2026, 17:01:02] F2: +7 (700) 000-00-01\n1-26-78\n' +
    '[17:03, 18.12.26] Ф3: 1-24-4п 87000000002\nALLEY PUB: 2-3\nLSK CARGO: 6а-1-20';
  const rows = parse(text,false,[]);
  assert.equal(rows.map(e=>e.amount).join(','),'300,150,600,900');
  assert.equal(rows.map(e=>e.msgTime).join(','),'17:01,17:03,,');
  assert.equal(rows[0].phone,'+77000000001');
  assert.equal(rows[1].address,'1-24-4п');
});
test('plain paste, custom tariffs, night, and ambiguous addresses', () => {
  assert.equal(parse('87000000000',false,[]).length,0);
  const text = 'Тел: 87000000000\nАдрес: 1-2-3\nдо подъезда';
  assert.equal(parse('ALLEY PUB: '+text,false,[])[0].amount,600);
  assert.equal(parse(text,true,[])[0].amount,500);
  assert.equal(parse('F1: 1-2-3',false,[{addr:'1 2 3',type:'other',price:750}])[0].amount,750);
  assert.equal(parse('F1: магазин',false,null)[0].confident,false);
});

test('a phone-only message has zero rows; F 1 phone then apartment creates exactly one delivery', () => {
  const phone = '+7 (700) 000-00-01';
  assert.equal(parse('F 1: '+phone,false,[]).length,0);
  assert.equal(parse('1-26-78',false,[]).length,0);
  assert.equal(parse('F 1: '+phone+' ()',false,[]).length,0);
  const rows = parse('F 1: '+phone+'\n1-26-78',false,[]);
  assert.equal(rows.length,1);
  assert.equal(rows[0].point,'F1');assert.equal(rows[0].address,'1-26-78');assert.equal(rows[0].amount,300);
  const next = parse('[18.12.2026, 17:01] F1: 1-26-78\n[18.12.2026, 17:02] 2-26-78',false,[]);
  assert.equal(next.length,1);
});
test('production WhatsApp has the stable parse control and no general point selector', () => {
  const wa = html.slice(html.indexOf('id="tab-wa"'),html.indexOf('id="saveWABtn"'));
  assert.match(wa,/id="waParseBtn" onclick="parseWA\(\)"/);
  assert.match(wa,/onclick="openPricesScreen\(\)"/); assert.match(wa,/id="pricesSummary"/);
  assert.doesNotMatch(wa,/<select|waPoint/);
});
