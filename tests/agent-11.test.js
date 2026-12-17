'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const app=require('../public/en/agent-11/review.js');
const src='/pl/Old/',dst='/pl/new',alt='/pl/other';
const csv=(...rows)=>Buffer.from(rows.join('\r\n')+'\r\n');
const base=[
 csv('Redirect from,Redirect to,market',src+','+dst+',PL'),
 csv('url,status,market',dst+',200,PL'),
 csv('store,release,map_at,launch_at,inventory_at,as_of,policy','Demo,R1,2026-01-01T00:00:00Z,2026-01-02T00:00:00Z,2026-01-03T00:00:00Z,2026-01-05T00:00:00Z,301')
];
const hop=(step,url,status,location='',day=3)=>['2026-01-0'+day+'T12:00:00Z',step,url,status,location];
const a=hop(0,src,301,dst),b=hop(0,src,302,dst),end=hop(1,dst,200);
async function files(rows){
 const {batch}=await app.review(base);
 return [...base,csv('batch_id,market,source,observed_at,step,url,status,location',...rows.map(r=>[batch,'PL',src,...r].join(',')))];
}
const checks=[
 ['normal',[a,end],'Matched','match'],
 ['temporary',[b,end],'Fix','temporary'],
 ['conflict',[a,end,b,end],'Check','first_conflict'],
 ['reverse',[b,end,a,end],'Check','first_conflict'],
 ['only step zero',[a,b],'Check','first_conflict'],
 ['different Location',[a,hop(0,src,301,alt)],'Check','first_conflict'],
 ['missing Location',[a,hop(0,src,301)],'Check','mixed'],
 ['missing then different',[hop(0,src,301),a,hop(0,src,301,alt)],'Check','first_conflict'],
 ['duplicate',[a,end,a,end],'Check','mixed'],
 ['duplicate then conflict',[a,a,b],'Check','first_conflict'],
 ['quoted fields',[a,hop(0,'"'+src+'"','"301"','"'+dst+'"')],'Check','mixed'],
 ['case preserved',[a,hop(0,src,301,dst.toUpperCase())],'Check','first_conflict'],
 ['slash preserved',[a,hop(0,src,301,dst+'/')],'Check','first_conflict'],
 ['other URL',[a,hop(0,src.toLowerCase(),302,dst)],'Check','mixed'],
 ['incomplete',[a],'Check','incomplete'],
 ['missing first',[end],'Check','incomplete'],
 ['distinct days',[a,end,hop(0,src,302,dst,4),hop(1,dst,200,'',4)],'Check','mixed'],
 ['conflict among days',[a,hop(0,src,301,dst,4),b],'Check','first_conflict'],
 ['later step',[a,hop(1,dst,302,alt),hop(2,alt,200)],'Fix','chain'],
 ['duplicate later step',[a,end,hop(1,dst,404)],'Check','mixed'],
 ['loop',[a,hop(1,dst,302,src),hop(2,src,200)],'Fix','cycle']
];
for(const [name,rows,group,outcome] of checks){
 test('Agent 11 CSV review preserves evidence for '+name,async()=>{
   const out=await app.review(await files(rows));
   assert.equal(out.approved,false);
   assert.equal(out.online_checked,false);
   assert.equal(out.results.length,1);
   const r=out.results[0];
   assert.deepEqual([r.group,r.outcome],[group,outcome],name);
   assert.equal(r.hops.length,rows.length);
   for(const h of r.hops){
     const expected=rows[h.lines[0]-2].map(x=>String(x).replaceAll('"',''));
     assert.deepEqual([h.observed_at,String(h.step),h.url,String(h.status),h.location??''],expected,name);
   }
   if(outcome==='first_conflict'){
     assert.match(r.action,/Keep all records.*reconcile.*open/);
     assert.equal(out.conflicts,undefined);
   }
   assert.doesNotMatch(r.action,/Keep one measurement/i);
 });
}
test('Agent 11 single result has exactly two recorded responses',()=>{
 const one=app.one({source:src,target:dst,actual:dst,first:'301',last:'200',policy:'301'});
 assert.equal(one.outcome,'match');
 assert.deepEqual(one.hops.map(x=>x.status),[301,200]);
});
