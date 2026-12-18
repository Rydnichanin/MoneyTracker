const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const src = require('node:fs').readFileSync('index.html','utf8');
const section = (a,b) => src.slice(src.indexOf(a), src.indexOf(b,src.indexOf(a)));
const parse = vm.runInNewContext(section('  const DACHA_PRICE','  // "Обучение":') +
  section('  function deliveryRates(', '  function clearWAResult(') + 'parseDeliveryMessages');

test('WhatsApp timestamps, phone placement, shop rates and multiple orders', () => {
  const text = '[18.12.2026, 17:01:02] F2: +7 (700) 000-00-01\n1-26-78\n' +
    '[17:03, 18.12.26] Ф3: 1-24-4п 87000000002\nALLEY PUB: 2-3\nLSK CARGO: 6а-1-20';
  const rows = parse(text,'F1',false,[]);
  assert.equal(rows.map(e=>e.amount).join(','),'300,150,600,900');
  assert.equal(rows.map(e=>e.msgTime).join(','),'17:01,17:03,,');
  assert.equal(rows[0].phone,'+77000000001');
  assert.equal(rows[1].address,'1-24-4п');
});
test('plain paste, custom tariffs, night, and ambiguous addresses', () => {
  assert.equal(parse('87000000000','F1',false,[]).length,0);
  const text = 'Тел: 87000000000\nАдрес: 1-2-3\nдо подъезда';
  assert.equal(parse(text,'ALLEY PUB',false,[])[0].amount,600);
  assert.equal(parse(text,'F1',true,[])[0].amount,500);
  assert.equal(parse('1-2-3','F1',false,[{addr:'1 2 3',type:'other',price:750}])[0].amount,750);
  assert.equal(parse('магазин','F1',false,null)[0].confident,false);
});
