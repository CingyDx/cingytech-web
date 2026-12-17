'use strict';
(() => {
 const $=id=>document.getElementById(id);
 const node=(tag,text,cls)=>{
   const el=document.createElement(tag);
   if(text!==undefined)el.textContent=text;
   if(cls)el.className=cls;
   return el;
 };
 const show=(id,yes)=>{$(id).hidden=!yes;};
 const log=(id,text)=>{$(id).textContent=text;};
 const go=el=>{
   el.focus({preventScroll:true});
   el.scrollIntoView({block:'nearest'});
 };
 let bulk=false,serial=0,report=null,page=0,selected=[];
 const size=5;
 function timeline(r){
   const list=node('dl',undefined,r?'':'place');
   const add=(name,value,http)=>{
     const item=node('dd');
     item.append(node('code',value));
     if(http)item.append(node('span',http));
     list.append(node('dt',name),item);
   };
   add('Original path',r?.source??'Where the shopper starts',r?.hops[0].status);
   add('Observed destination',r?.hops[1].url??'Where the redirect leads',r?.hops[1].status);
   add('Approved destination',r?.target??'Where the shopper should land');
   $('view').append(list);
 }
 function reset(){
   serial++;
   report=null;
   selected=[];
   $('view').replaceChildren();
   $('result').className='';
   log('heading',bulk?'Review summary':'Your result');
   log('message',bulk?'Select two to four CSV files. Results will be grouped by what needs fixing, what needs checking and what matched.':'Enter a recorded redirect to see whether it follows the approved rule.');
   if(!bulk)timeline();
   show('error',false);
   log('error','');
   show('downloads',false);
   show('template',false);
   $('run').disabled=false;
   $('result').removeAttribute('aria-busy');
 }
 function fail(e){
   reset();
   log('error',e.name==='Error'?e.message:'Could not read the selected inputs. Reopen the original files in a current browser.');
   show('error',true);
   go($('error'));
 }
 function changeMode(next){
   if(next===bulk)return;
   bulk=next;
   show('one',!bulk);
   show('batch',bulk);
   $('direct').setAttribute('aria-pressed',String(!bulk));
   $('bulk').setAttribute('aria-pressed',String(bulk));
   reset();
 }
 function clear(){
   $('single').reset();
   $('files').value='';

   reset();
 }
 function finish(){
   log('export',bulk?'Download all results CSV':'Download result CSV');
   if(bulk)$('view').before($('downloads'));
   else $('view').after($('downloads'));
   show('downloads',true);
   go($('heading'));
   if(matchMedia('(max-width:740px)').matches)$('result').scrollIntoView({block:'start'});
 }
 function runOne(e){
   e.preventDefault();
   reset();
   try{
     const fields=Object.fromEntries(['source','target','actual','first','last','policy'].map(k=>[k,$(k).value]));
     const r=Launch.one(fields);
     report={results:[r],policy:fields.policy};
     $('result').className=r.group;
     log('heading',r.group==='Matched'?'Matched':r.group+' · '+r.label);
     log('message',r.action);
     $('view').replaceChildren();
     timeline(r);
     $('view').append(node('p','Based on the values you entered. Release dates and inventory were not checked.'));
     finish();
   }catch(err){fail(err);}
 }
 function separateRecords(r){
   if(!bulk)return false;
   return new Set(r.hops.map(h=>h.step)).size!==r.hops.length||r.hops.some(h=>h.observed_at!==r.hops[0].observed_at);
 }
 function recordText(h){
   return 'Line '+h.lines[0]+' · step '+h.step+' · '+h.observed_at+' · '+h.status+' '+h.url+(h.location?' · Location '+h.location:'');
 }
 function paint(){
   const list=$('matches'),start=page*size,end=Math.min(selected.length,start+size);
   list.replaceChildren();
   for(const r of selected.slice(start,end)){
     const item=node('article',undefined,r.group);
     item.append(node('h3',(r.group==='Matched'?'Matched':r.group+' · '+r.label)+' · '+r.market));
     item.append(node('code',r.source+' → '+(r.target||'No unique target')));
     if(separateRecords(r)){
       item.append(node('p',r.action));
       for(const hop of r.hops)item.append(node('p',recordText(hop)));
       list.append(item);
       continue;
     }
     if(r.hops.length)item.append(node('p','Recorded responses · '+r.hops.map(h=>h.url+' ('+h.status+')').join(' → ')));
     item.append(node('p',r.action));
     list.append(item);
   }
   $('back').disabled=page===0;
   $('next').disabled=end>=selected.length;
   log('range',selected.length?(start+1)+'–'+end+' of '+selected.length:'No routes');
 }
 function showBatch(){
   const {counts,batch,scope,files,results}=report;
   log('heading',counts.All+' route'+(counts.All===1?'':'s')+' reviewed');
   log('message',counts.Fix+' to fix · '+counts.Check+' to check · '+counts.Matched+' matched');
   const view=$('view');
   view.replaceChildren();
   if(!scope)view.append(node('p','Add scope and checks to compare dated responses. A missing date can hide other issues.'));
   else if(!files.checks)view.append(node('p','Download the checks template below. Enter recorded responses and select all four files together.'));
   const filter=node('select'),label=node('label','Show routes');
   for(const [key,n] of Object.entries(counts))filter.append(new Option(key+' ('+n+')',key));
   label.append(filter);
   const pager=node('div',undefined,'pager');
   for(const [id,title,delta] of [['back','Previous',-1],['range','',0],['next','Next',1]]){
     const el=node(delta?'button':'span',title);
     el.id=id;
     if(delta)el.onclick=()=>{page+=delta;paint();go(filter);};
     else el.setAttribute('role','status');
     pager.append(el);
   }
   const matches=node('div');
   matches.id='matches';
   view.append(label,pager,matches);
   filter.onchange=()=>{
     page=0;
     selected=filter.value==='All'?results:results.filter(r=>r.group===filter.value);
     paint();
   };
   filter.onchange();
   show('template',Boolean(batch&&!files.checks));
   finish();
 }
 async function runBatch(){
   reset();
   const token=serial;
   try{
     const files=Array.from($('files').files);
     if(files.length<2||files.length>4)throw Error('Choose a redirect map and inventory together. You can also add scope and checks.');
     if(files.some(f=>!f.size||f.size>Launch.maxBytes))throw Error('Choose non-empty CSV files of up to 5 MB each.');
     $('run').disabled=true;
     $('result').setAttribute('aria-busy','true');
     log('message','Reading local files…');
     const data=await Promise.all(files.map(async f=>new Uint8Array(await f.arrayBuffer())));
     if(serial!==token)return;
     const out=await Launch.review(data);
     if(serial!==token)return;
     report=out;
     $('run').disabled=false;
     $('result').removeAttribute('aria-busy');
     showBatch();
   }catch(e){if(serial===token)fail(e);}
 }
 function save(name,bytes,mime='text/csv'){
   const url=URL.createObjectURL(new Blob([bytes],{type:mime+';charset=utf-8'}));
   const link=document.createElement('a');
   link.href=url;
   link.download=name;
   document.body.append(link);
   link.click();
   link.remove();
   setTimeout(()=>URL.revokeObjectURL(url),15000);
 }
 function exportAll(){
   if(!report)return;
   const cols=['source','approved_destination','market','policy','result','finding','next_step','recorded_responses','review_type','batch_id'];
   const rows=report.results.map(r=>[r.source,r.target,r.market,report.scope?.policy||report.policy||'',r.group,r.label,r.action,
     separateRecords(r)?r.hops.map(recordText).join(' | '):r.hops.map(h=>h.status+' '+h.url).join(' → '),bulk?'provided CSV files':'one supplied hop',report.batch]);
   save('agent-11-results.csv',Launch.csv([cols,...rows]));
 }
 $('direct').onclick=()=>changeMode(false);
 $('bulk').onclick=()=>changeMode(true);
 $('single').onsubmit=runOne;
 $('single').oninput=reset;
 $('files').onchange=()=>{
   reset();

 };
 $('run').onclick=runBatch;
 $('clear').onclick=()=>{clear();$(bulk?'files':'source').focus();};
 $('export').onclick=exportAll;
 $('template').onclick=()=>{if(report?.batch)save('checks.csv',Launch.template(report));};
 $('headers').onclick=()=>save('redirectmap-headers.txt',Object.entries(Launch.headers).map(([name,cols])=>name+'.csv\r\n'+cols.join(',')).join('\r\n\r\n')+'\r\n\r\nOptional: append ,market to both redirects and inventory for regional files.\r\n','text/plain');
 window.addEventListener('pagehide',clear);
 clear();
 for(const id of ['direct','bulk','clear','check'])$(id).disabled=false;
})();
