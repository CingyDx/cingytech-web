import test from 'node:test';
import assert from 'node:assert/strict';
import {compare,validDate,readXml} from '../public/price-check-model.js';
import {reportXlsx} from '../public/price-check-xlsx.js';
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
test('XLSX stores identifiers and hostile-looking text without a formula; prices use numeric cells',()=>{
  const bytes=reportXlsx([{sku:'00123',base:'12.50',promo:'9.25',price:'',currency:'CZK',state:'Ručně ověřit',reason:'=1+1 < &'}],'2026-12-09',true);
  const zip=new DataView(bytes.buffer);
  assert.equal(zip.getUint32(0,true),0x04034b50);
  assert.equal(zip.getUint32(bytes.length-22,true),0x06054b50);
  assert.equal(zip.getUint16(bytes.length-12,true),5);
  const xml=new TextDecoder().decode(bytes);
  assert.match(xml,/<c r="A2" t="inlineStr"><is><t xml:space="preserve">00123<\/t>/);
  assert.match(xml,/<c r="B2"><v>12\.50<\/v><\/c><c r="C2"><v>9\.25<\/v><\/c><c r="D2"\/>/);
  assert.match(xml,/<c r="G2" t="inlineStr"><is><t xml:space="preserve">=1\+1 &lt; &amp;<\/t>/);
  assert.match(xml,/<c r="I2" t="inlineStr"><is><t xml:space="preserve">Smyšlený příklad<\/t>/);
  assert.ok(!xml.includes('<f>'));
});
test('XLSX never encodes invalid numeric strings as formulas or values',()=>{
  for(const risky of ['=1+1','+12','-12','@today','  =2','\uFEFF+3','foo','1.2e8','\t=5']){
    const xml=new TextDecoder().decode(reportXlsx([{sku:risky,base:risky,promo:risky,price:risky}],'2026-12-09'));
    assert.match(xml,/<c r="B2"\/><c r="C2"\/><c r="D2"\/>/);
    assert.ok(!xml.includes('<f>'));
  }
  assert.throws(()=>reportXlsx([],'=2+2'),/platné datum/);
});
