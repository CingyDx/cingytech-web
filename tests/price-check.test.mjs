import test from 'node:test';
import assert from 'node:assert/strict';
import {compare,validDate,readXml,csvCell,reportCsv} from '../public/price-check-model.js';
const regular=(fields={})=>({unit:'ea',tax:'gross',currency:'CZK',price:'900',...fields});
const sale=(fields={})=>regular({price:'700',starts:'2026-12-01',ends:'2026-12-09',...fields});
const run=(base,promo,d='2026-12-09')=>compare(new Map(base==null?[]:[['ONE',base]]),new Map(promo==null?[]:[['ONE',promo]]),d)[0];
test('inclusive upper date keeps an active discounted price',()=>assert.equal(run([regular()],[sale()]).price,'700'));
test('expired and future promotions fall back to regular prices',()=>{
  assert.equal(run([regular()],[sale({ends:'2026-12-08'})]).price,'900');
  assert.equal(run([regular()],[sale({starts:'2026-12-10',ends:'2026-12-11'})]).price,'900');
});
test('ambiguous and duplicate products are held without inferred price',()=>{
  for(const key of ['unit','tax','currency']) assert.equal(run([regular()],[sale({[key]:'bad'})]).price,'');
  assert.equal(run([regular(),regular()],[sale()]).price,'');
  assert.equal(run(null,[sale()]).price,'');
});
test('bad dates and higher active promotions are held',()=>{
  assert.equal(run([regular()],[sale({ends:'2026-12-99'})]).price,'');
  assert.equal(run([regular()],[sale({price:'950'})]).price,'');
  assert.equal(validDate('2026-02-29'),false);
});
test('XML DTD and non-UTF-8 are rejected before parsing',()=>{
  assert.throws(()=>readXml('<!DOCTYPE prices><prices/>'), /DTD/);
  assert.throws(()=>readXml('<?xml version="1.0" encoding="ISO-8859-2"?><prices/>'), /UTF-8/);
});

test('spreadsheet export quotes every cell and guards spreadsheet formulas before control cleanup',()=>{
  for (const risky of ['=1+1','+12','-12','@today','  =2','\uFEFF+3','\u200B-4','\t=5','\nplain','＝2','\u0000@3']) {
    assert.ok(csvCell(risky).startsWith('"\''), risky);
  }
  assert.equal(csvCell('A";=1+1'),'"A"";=1+1"');
  assert.equal(csvCell('E-301'),'"E-301"');
  assert.equal(csvCell(''), '""');
});
test('CSV is UTF-8 BOM, semicolon-delimited, distinguishes examples and does not invent held prices',()=>{
  const row=run([regular({unit:'pack'})],[sale()]);
  const report=reportCsv([row],'2026-12-09',true);
  assert.equal(report.charCodeAt(0),0xfeff);
  assert.match(report,/"Kód produktu";"Běžná cena"/);
  assert.ok(report.includes('"ONE";"900";"700";"";"CZK";"Ručně ověřit";"Nesouhlasí nebo chybí jednotka";"2026-12-09";"Smyšlený příklad"'));
  for(const field of ['sku','base','promo','price','currency','state','reason']) {
    const dangerous=reportCsv([{...row,[field]:'\t=2+2'}],'2026-12-09');
    assert.ok(dangerous.includes('"\' =2+2"'),field);
  }
  assert.throws(()=>reportCsv([row],'=2+2'),/platné datum/);
});
