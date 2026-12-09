import test from 'node:test';
import assert from 'node:assert/strict';
import {compare,validDate,readXml} from '../public/price-check-model.js';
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
