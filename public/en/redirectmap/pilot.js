'use strict';
const Launch = (() => {
  const VERSION = 'redirectmap.launch-review/1';
  const headers = {
    redirects: ['Redirect from','Redirect to'],
    inventory: ['url','status'],
    scope: ['store','release','map_at','launch_at','inventory_at','as_of','policy'],
    checks: ['batch_id','market','source','observed_at','step','url','status','location']
  };
  const enc = new TextEncoder();
  const maxBytes = 5000000, maxRows = 20000, maxHops = 30;
  const assert = (valid, error) => { if (!valid) throw new Error(error); };
  const hash = async bytes => {
    assert(globalThis.crypto?.subtle,'This browser cannot verify file hashes. Open this file in a current desktop browser.');
    const data = await crypto.subtle.digest('SHA-256',bytes);
    return Array.from(new Uint8Array(data),b=>b.toString(16).padStart(2,'0')).join('');
  };
  function parse(bytes) {
    assert(bytes.length && bytes.length<=maxBytes,'Use an uncompressed UTF-8 CSV up to 5 MB per file.');
    let text;
    try { text=new TextDecoder('utf-8',{fatal:true}).decode(bytes); }
    catch { throw new Error('Save each file in UTF-8. Unzip the sample first.'); }
    assert(!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(text),'Remove control characters from the CSV.');
    let i=0,line=1;
    const rows=[];
    while (i<text.length) {
      const first=line, fields=[];
      while (true) {
        let v='';
        if(text[i]==='"') {
          i++;
          for(;;) {
            assert(i<text.length,'Close the quoted field starting on line '+first+'.');
            if(text[i]==='"') {
              i++;
              if(text[i]!=='"') break;
              i++;
              v+='"';
            } else if(text[i]==='\r'||text[i]==='\n') {
              if(text[i++]==='\r'&&text[i]==='\n') i++;
              v+='\n';line++;
            } else v+=text[i++];
            assert(v.length<=2048,'Shorten the field at line '+first+'.');
          }
          assert(i===text.length||',\r\n'.includes(text[i]),'Unexpected text after a quote on line '+line+'.');
        } else {
          const start=i;
          while(i<text.length&&!',\r\n'.includes(text[i])) i++;
          v=text.slice(start,i);
          assert(!v.includes('"')&&v.length<=2048,'Check quoting or length on line '+first+'.');
        }
        fields.push(v);
        assert(fields.length<=8,'Too many columns on line '+first+'.');
        if(text[i]!==',') break;
        i++;
      }
      const last=line;
      if(i<text.length) {
        if(text[i++]==='\r'&&text[i]==='\n') i++;
        line++;
      }
      if(fields.length===1&&fields[0]==='')continue;
      rows.push({fields,first,last});
      assert(rows.length<=maxRows+1,'Split exports above 20,000 data records.');
    }
    const names=rows.shift()?.fields;
    assert(names?.length,'Add an exact CSV header row.');
    const regional=names[names.length-1]==='market';
    const type=Object.keys(headers).find(k=>{
      const list=regional&&(k==='redirects'||k==='inventory')?[...headers[k],'market']:headers[k];
      return names.length===list.length&&list.every((v,n)=>names[n]===v);
    });
    assert(type,'Unrecognised header. Use the sample column names and order, with commas.');
    return {type,regional,rows:rows.map((r,j)=>{
      assert(r.fields.length===names.length,type+' line '+r.first+' has the wrong number of columns.');
      const values=Object.fromEntries(names.map((s,k)=>[s,r.fields[k]]));
      return {...values,record:j+1,first:r.first,last:r.last};
    })};
  }
  const csv = rows => enc.encode(rows.map(r=>r.map(value=>{
    let s=String(value??'');
    if(/^[\s]*[-+=@]/.test(s))s="'"+s;
    return /[",\r\n]/.test(s)?'"'+s.replaceAll('"','""')+'"':s;
  }).join(',')).join('\r\n')+'\r\n');
  function instant(s,field) {
    const t=Date.parse(s);
    assert(typeof s==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(s) &&
      Number.isFinite(t) && new Date(t).toISOString()===s.slice(0,-1)+'.000Z',
      field+' must be a real UTC time like 2026-01-30T12:00:00Z.');
    return t;
  }
  function path(s,field) {
    // Opaque local paths. Never normalise away case or market prefixes.
    if(typeof s==='string'&&s.includes('*'))
      throw new Error(field+' contains a wildcard (*). Supply one exact path per product or category.');
    assert(typeof s==='string' && s.startsWith('/') && s.length<=1024 &&
        !/\/\/|[?#\s\\{}<>"\u0000-\u001f\u007f-\u009f\u200b-\u200f\ufeff]|%(?![0-9A-Fa-f]{2})|%(?:0[0-9a-f]|1[0-9a-f]|2[ef]|5c|7f)|(?:^|\/)\.{1,2}(?:\/|$)/iu.test(s),
      field+' needs an exact local path like /pl/item. Remove query strings and private data.');
    return s;
  }
  function market(s,field) {
    assert(typeof s==='string'&&/^[A-Z][A-Z0-9_-]{1,14}$/.test(s),field+' needs a short uppercase market code.');
    return s;
  }
  function status(s,field) {
    assert(/^[1-5]\d{2}$/.test(s),field+' needs a three-digit HTTP status.');
    return Number(s);
  }
  function scopeInfo(row) {
    const {store,release,map_at,launch_at,inventory_at,as_of,policy}=row;
    assert(/^[\p{L}\d][\p{L}\d _.-]{0,59}$/u.test(store)&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(release),
      'Use a short store label and a release ID made of letters, numbers, dots, underscores or dashes.');
    const map=instant(map_at,'Map time'), go=instant(launch_at,'Launch time'),
       inventory=instant(inventory_at,'Inventory time'), stop=instant(as_of,'Review time');
    assert(map<=go&&go<=inventory&&inventory<=stop,'Check the order of the four dates. Use map, launch, inventory, then review.');
    assert(policy==='permanent'||policy==='301','Set policy to permanent or 301.');
    return {store,release,map_at,launch_at,inventory_at,as_of,policy};
  }
  const add=(m,key,row)=>{ if(!m.has(key)) m.set(key,[]); m.get(key).push(row); };
  const point=r=>({record:r.record,lines:[r.first,r.last]});
  const first=(set)=>set?.[0];
  // Keep a single list of evidence for each disagreement, even when thousands
  // of sources point to the same destination. A loop within one trace is local.
  function traceConflicts(routes) {
    const observations=new Map(), conflicts=[];
    for(const route of routes.values())for(const hop of route.hops)
      add(observations,route.market+'\t'+hop.observed_at+'\t'+hop.url,{route,hop});
    for(const group of observations.values()){
      if(group.length<2)continue;
      const {route,hop}=group[0];
      const differs=x=>x.hop.status!==hop.status||x.hop.location!==hop.location;
      let other=group.findIndex(differs);
      if(other<0)continue;
      // The preview has a row limit. Lead with two different routes even if
      // the first source also contains an inconsistent repeat of its own.
      if(group[other].route===route){
        const peer=group.findIndex(x=>x.route!==route);
        if(peer<0)continue;
        if(!differs(group[peer]))[group[0],group[other]]=[group[other],group[0]];
        other=peer;
      }
      if(other>1)[group[1],group[other]]=[group[other],group[1]];
      const id=conflicts.length+1;
      for(const row of new Set(group.map(x=>x.route))) (row.conflict_ids??=[]).push(id);
      conflicts.push({id,market:route.market,url:hop.url,observed_at:hop.observed_at,
        responses:group.map(({route,hop})=>({route:route.id,lines:hop.lines,status:hop.status,location:hop.location}))});
    }
    return conflicts;
  }
  const home=(s,m)=>s==='/'||/^\/[a-z]{2}(?:-[a-z]{2})?\/?$/i.test(s)
    || (m!=='ALL' && s.toLowerCase().replace(/\/$/,'')==='/'+m.toLowerCase());
  const codes={
    no_mapping:['Check','No mapping','Ask for the approved destination for this old address.'],
    ambiguous:['Check','Conflicting map','Resolve the different destinations for this source before retesting.'],
    duplicate:['Check','Duplicate row','Keep one approved row and request a new check for that version.'],
    self:['Check','Same path','Confirm whether this page should stay at its original address.'],
    no_scope:['Check','Missing dates','Add launch details to tie this check to a dated release.'],
    no_trace:['Check','Missing trace','Request a dated export with every response from this old address.'],
    timing:['Check','Outside window','Measure after launch and within the selected review window.'],
    incomplete:['Check','Incomplete trace','Request a single complete sequence from step 0 through the final response.'],
    mixed:['Check','Mixed traces','Keep one measurement per market and source in this release.'],
    trace_conflict:['Check','Trace conflict','The same path has different responses in the same second. Compare the traces and repeat the measurements.'],
    no_inventory:['Check','Missing inventory','Request this exact destination and its status in the new inventory.'],
    duplicate_inventory:['Check','Ambiguous inventory','Supply one inventory row per market and destination.'],
    disagree:['Check','Conflicting status','Reconcile the dated inventory with the response for this destination.'],
    rate:['Check','Rate limited','Respect Retry-After if supplied. Request another measurement without changing the map.'],
    server:['Check','Server error','Investigate the server response and collect a fresh trace.'],
    restricted:['Check','Access check','Confirm the request was authorised before interpreting the response.'],
    generic:['Check','Review relevance','Confirm that this landing page is the intended replacement for this product.'],
    unsupported:['Check','Review response','Ask for a final response with a page body and a verified destination.'],
    wrong_broken:['Fix','Wrong target','The last path also returned an error. Verify the intended destination and retest.'],
    wrong:['Fix','Wrong target','Correct the destination to the expected path. Test the old address again.'],
    chain:['Fix','Chain','Point the old address directly at the approved destination and retest.'],
    cycle:['Fix','Loop','Break the cycle. Test one direct redirect from the original address.'],
    not_redirected:['Fix','No redirect','Check whether this address still serves a page. Verify the approved mapping before changing it.'],
    source_404:['Fix','Source 404','Restore the missing redirect and test the original address.'],
    target_404:['Fix','Target 404','Restore the mapped page or agree a replacement. Retest the full route.'],
    gone:['Fix','Page gone','Check the retirement decision against this approved mapping.'],
    temporary:['Fix','Temporary redirect','Use a permanent redirect if the move is permanent. Test the old address again.'],
    policy:['Fix','301 required','The supplied release requires a 301. Review that rule before changing a permanent 308.'],
    match:['Matched','Matched','Keep this trace with the release. Confirm product relevance separately.']
  };
  function decision({map,inv,hops,source,target,market,conflict_ids},scope) {
    if(!map.length)return 'no_mapping';
    if(map.length>1)return map.some(r=>r.target!==target)?'ambiguous':'duplicate';
    if(!target)return 'no_mapping';
    if(target===source)return 'self';
    if(!scope)return 'no_scope';
    if(!hops.length)return 'no_trace';
    const start=first(hops),end=hops[hops.length-1];
    if(new Set(hops.map(r=>r.observed_at)).size!==1||new Set(hops.map(r=>r.step)).size!==hops.length) return 'mixed';
    if(start.observed_at<scope.launch_at||start.observed_at>scope.as_of)return 'timing';
    if(start.url!==source || hops.some((r,i)=>r.step!==i ||
       (i>0 && hops[i-1].location!==r.url)||
       (!r.redirect && (i<hops.length-1||r.location))))return 'incomplete';
    if(hops.some(r=>r.status===429)||inv.some(r=>r.status===429))return 'rate';
    if(end.status>=500||inv.some(r=>r.status>=500))return 'server';
    if([401,403].includes(end.status)||inv.some(r=>[401,403].includes(r.status)))return 'restricted';
    if(conflict_ids)return 'trace_conflict';
    if(!inv.length||inv.length===1&&inv[0].status===null)return 'no_inventory';
    if(inv.length>1)return 'duplicate_inventory';
    if(new Set(hops.map(r=>r.url)).size!==hops.length||
       end.redirect&&hops.some(r=>r.url===end.location))return 'cycle';
    if(end.redirect)return 'incomplete';
    if(end.url===target&&inv[0].status!==end.status)return 'disagree';
    if(end.status===404&&end.url===source)return 'source_404';
    if(end.status===410&&(end.url===source||end.url===target))return 'gone';
    if(end.status===404&&end.url===target)return 'target_404';
    if([404,410].includes(end.status)&&end.url!==target)return 'wrong_broken';
    if(end.status!==200)return 'unsupported';
    if(hops.length===1)return 'not_redirected';
    if(hops.length>2)return 'chain';
    if(end.url!==target)return 'wrong';
    if(![301,308].includes(start.status))return 'temporary';
    if(start.status===308&&scope.policy==='301')return 'policy';
    if(home(target,market)&&!home(source,market))return 'generic';
    return 'match';
  }
  async function review(buffers) {
    assert(Array.isArray(buffers)&&buffers.length>=2&&buffers.length<=4,'Select the two required CSV files and up to two optional CSV files.');
    const data={},files={};
    for (const raw of buffers) {
      assert(raw instanceof Uint8Array,'Load raw CSV bytes.');
      const {type,regional,rows}=parse(raw);
      assert(!data[type],'Select only one '+type+' file.');
      data[type]={regional,rows};
      files[type]={sha256:await hash(raw),size:raw.byteLength,rows:rows.length};
    }
    const {redirects,inventory,scope,checks}=data;
    assert(redirects?.rows.length&&inventory,'Include a redirect map with at least one source and an inventory.');
    assert(inventory.regional===redirects.regional,'Both required exports must use the same market columns.');
    assert(!checks||scope,'Include the scope file for these checks.');
    assert(!scope||scope.rows.length===1,'Supply exactly one release in scope.csv.');
    const meta=scope?scopeInfo(scope.rows[0]):null;
    const batch=meta?await hash(enc.encode(JSON.stringify([VERSION,files.redirects.sha256,files.inventory.sha256,meta]))):null;
    const routes=new Map(), targets=new Map();
    const entry=(m,s)=>{
      const key=m+'\t'+s;
      if(!routes.has(key)) routes.set(key,{id:routes.size+1,market:m,source:s,map:[],hops:[]});
      return routes.get(key);
    };
    for(const r of redirects.rows) {
      const field='Redirects line '+r.first;
      const m=market(r.market??'ALL',field);
      assert(r.market!=='ALL',field+' needs a specific market when the market column is present.');
      const s=path(r['Redirect from'],field);
      const t=r['Redirect to']===''?null:path(r['Redirect to'],field);
      entry(m,s).map.push({...point(r),target:t});
    }
    for(const r of inventory.rows) {
      const field='Inventory line '+r.first;
      const m=market(r.market??'ALL',field);
      assert(r.market!=='ALL',field+' needs a specific market when the market column is present.');
      const u=path(r.url,field);
      add(targets,m+'\t'+u,{...point(r),status:r.status===''?null:status(r.status,field)});
    }
    for(const r of checks?.rows||[]) {
      const field='Checks line '+r.first;
      assert(r.batch_id===batch,field+' belongs to a different batch. Use the template for these exact inputs.');
      const m=market(r.market,field);
      assert(redirects.regional?m!=='ALL':m==='ALL',field+' needs the same market convention as the map.');
      const s=path(r.source,field);
      assert([r.observed_at,r.step,r.url,r.status,r.location].some(Boolean),
        field+' is still a blank template. Remove entries you could not measure.');
      instant(r.observed_at,field);
      assert(/^(?:0|[1-9]\d?)$/.test(r.step)&&Number(r.step)<=maxHops,field+' needs a step number from 0 to '+maxHops+'.');
      const code=status(r.status,field);
      const record=entry(m,s);
      assert(record.hops.length<=maxHops,field+' exceeds the maximum trace length.');
      record.hops.push({...point(r),step:Number(r.step),observed_at:r.observed_at,url:path(r.url,field),status:code,
        redirect:[301,302,303,307,308].includes(code),location:r.location?path(r.location,field):null});
    }
    const conflicts=traceConflicts(routes);
    const counts={All:routes.size,Fix:0,Check:0,Matched:0}, results=[];
    let linked=0;
    for(const row of routes.values()){
      row.hops.sort((a,b)=>a.step-b.step);
      const choices=new Set(row.map.map(r=>r.target));
      const t=choices.size===1?choices.values().next().value:null;
      row.target=t;row.inv=[];
      if(choices.size>1)row.candidate_inventory=[];
      for(const target of choices){
        if(!target)continue;
        const matches=targets.get(row.market+'\t'+target)||[];
        linked+=matches.length;
        assert(linked<=2*maxRows,'Resolve duplicate inventory keys before reviewing this many references.');
        if(t)row.inv=matches;
        else for(const item of matches)row.candidate_inventory.push({...item,target});
      }
      row.candidate_inventory?.sort((a,b)=>a.record-b.record);
      const outcome=decision(row,meta);
      const [group,label,baseAction]=codes[outcome];
      const last=row.hops[row.hops.length-1];
      let action=outcome==='wrong'&&home(last.url,row.market)&&!home(t,row.market)
        ?'Replace the homepage redirect with the product path. Test the old address again.':baseAction;
      if(row.conflict_ids){
        const refs=row.conflict_ids.map(id=>{
          const [a,b]=conflicts[id-1].responses;
          return 'conflict '+id+' (checks.csv lines '+a.lines[0]+' and '+b.lines[0]+')';
        });
        action+=' See '+refs.join(', ')+' in the evidence.';
      }
      counts[group]++;
      results.push({...row,outcome,group,label,action});
    }
    return {schema:VERSION,batch,scope:meta,files,counts,results,...(conflicts.length?{conflicts}:{}),online_checked:false,approved:false};
  }
  function scopeFile(meta) {
    const row=scopeInfo(meta);
    return csv([headers.scope,headers.scope.map(k=>row[k])]);
  }
  function template(out) {
    assert(out.batch,'Add release details to get a batch ID.');
    return csv([headers.checks,...out.results.map(r=>[out.batch,r.market,r.source,'','','','',''])]);
  }
  return {review,scopeFile,template,csv,hash,headers,maxBytes,version:VERSION};
})();
if(typeof module!=='undefined')module.exports=Launch;

/* Deliberately fictitious launch. Only the CSV files feed the counters. */
'use strict';
async function sampleFiles(lib,retest=false) {
  const {headers,csv}=lib;
  const meta={
    store:'Sample store',release:'demo-r1',
    map_at:'2026-12-16T18:00:00Z',launch_at:'2026-12-17T00:00:00Z',
    inventory_at:'2026-12-17T00:15:00Z',as_of:'2026-12-17T00:45:00Z',policy:'permanent'
  };
  if(retest){
    meta.inventory_at='2026-12-17T01:10:00Z';
    meta.as_of='2026-12-17T01:45:00Z';
  }
  const observed=retest?'2026-12-17T01:25:00Z':'2026-12-17T00:25:00Z';
  const routes=retest?[
    ['PL','/pl/lampa','/pl/products/lampa',200,[[308,'/pl/products/lampa'],[200]]],
    ['AT','/at/lampe','/at/products/lampe',200,[[404]]],
    ['NL','/nl/stoel','/nl/products/stoel',200,[[301,'/nl/products/stoel'],[200]]],
    ['DE','/de/tisch','/de/products/tisch',200,[[301,'/de/products/tisch'],[200]]],
    ['PL','/pl/stolik','/pl/products/stolik',200,[]],
    ['NL','/nl/bank','/nl/products/bank',200,[[301,'/nl/products/bank'],[200]]],
    ['AT','/at/stuhl','/at/products/stuhl',404,[[301,'/at/products/stuhl'],[404]]],
    ['NL','/nl/tafel','/nl/products/tafel',200,[[301,'/nl/products/tafel'],[200]]],
    ['PL','/pl/koc','/pl/products/koc',200,[[301,'/pl/products/koc'],[200]]],
    ['AT','/at/vase','/at/products/vase-2',200,[[301,'/at/products/vase-2'],[200]]],
    ['DE','/de/bett','/de/products/bett',200,[[301,'/de/products/bett'],[200]]],
    ['DE','/de/stuhl','/de/products/stuhl',200,[[301,'/de/products/stuhl'],[200]]]
  ]:[
    ['NL','/nl/stoel','/nl/products/stoel',200,[[301,'/nl'],[200]]],
    ['PL','/pl/lampa','/pl/products/lampa',200,[[301,'/pl/lampy'],[301,'/pl/products/lampa'],[200]]],
    ['DE','/de/tisch','/de/products/tisch',200,[]],
    ['AT','/at/lampe','/at/products/lampe',200,[[301,'/at/products/lampe'],[200]]],
    ['PL','/pl/stolik','/pl/products/stolik',200,[[429]]],
    ['NL','/nl/bank','/nl/products/bank',200,[[308,'/nl/products/bank'],[200]]],
    ['DE','/de/glas','',null,[[404]]],
    ['AT','/at/stuhl','/at/products/stuhl',404,[[301,'/at/products/stuhl'],[404]]],
    ['NL','/nl/tafel','/nl/products/tafel',null,[[301,'/nl/products/tafel'],[200]]],
    ['PL','/pl/koc','/pl/products/koc',200,[[302,'/pl/products/koc'],[200]]],
    ['AT','/at/vase','/at/products/vase',200,[[301,'/at/products/vase'],[200]]],
    ['DE','/de/bett','/de/products/bett',200,[[301,'/de/products/bett'],[200]],'2026-12-16T23:59:50Z']
  ];
  const redirects=csv([[...headers.redirects,'market'],...routes.map(([m,s,t])=>[s,t,m])]);
  const inventory=csv([[...headers.inventory,'market'],...routes.filter(r=>r[3]!==null).map(([m,s,t,code])=>[t,code,m])]);
  const scope=lib.scopeFile(meta);
  const {batch}=await lib.review([redirects,inventory,scope]);
  const traces=[headers.checks];
  for(const [m,s,,,steps,at=observed] of routes) {
    let path=s;
    steps.forEach(([code,next],i)=>{
      traces.push([batch,m,s,at,i,path,code,next||'']);
      path=next;
    });
  }
  return {'redirects.csv':redirects,'inventory.csv':inventory,'scope.csv':scope,'checks.csv':csv(traces)};
}
if(typeof module!=='undefined')module.exports=sampleFiles;

/* Store-only ZIP for small, deterministic, browser-local exports.
 * Only constant basenames are allowed. Nothing from a path is executed.
 */
'use strict';
const Delivery=(()=>{
  const encoder=new TextEncoder();
  const text=s=>encoder.encode(s);
  function zip(files) {
    const table=new Uint32Array(256);
    for(let i=0;i<256;i++){
      let x=i;
      for(let j=0;j<8;j++)x=x&1?(x>>>1)^0xedb88320:x>>>1;
      table[i]=x;
    }
    const parts=[],directory=[];
    let offset=0, size=0;
    for(const [name,bytes] of Object.entries(files)) {
      if(!/^[a-z][a-z0-9_-]*\.(csv|json|txt)$/.test(name)||!(bytes instanceof Uint8Array))
        throw Error('Cannot build this local package.');
      const label=text(name);
      const item=new Uint8Array(30+label.length), view=new DataView(item.buffer);
      let crc=0xffffffff;
      for(const b of bytes)crc=(crc>>>8)^table[(crc^b)&255];
      view.setUint32(0,0x04034b50,true);
      view.setUint16(4,20,true);view.setUint16(12,33,true); // 1980-01-01 fixed ZIP date
      view.setUint32(14,(crc^0xffffffff)>>>0,true);
      view.setUint32(18,bytes.length,true);view.setUint32(22,bytes.length,true);
      view.setUint16(26,label.length,true);item.set(label,30);
      const ref=new Uint8Array(46+label.length), head=new DataView(ref.buffer);
      head.setUint32(0,0x02014b50,true);head.setUint16(4,20,true);ref.set(item.subarray(4,30),6);
      head.setUint32(42,offset,true);ref.set(label,46);
      parts.push(item,bytes);directory.push(ref);
      offset+=item.length+bytes.length;
      size+=ref.length;
    }
    const end=new Uint8Array(22), data=new DataView(end.buffer);
    data.setUint32(0,0x06054b50,true);data.setUint16(8,directory.length,true);
    data.setUint16(10,directory.length,true);data.setUint32(12,size,true);data.setUint32(16,offset,true);
    return new Blob([...parts,...directory,end],{type:'application/zip'});
  }
  const pos=items=>items.slice(0,3).map(x=>x.lines.join('-')).join(' / ')+(items.length>3?' ...':'');
  function rows(lib,d) {
    return lib.csv([
      ['record','market','source','expected_path','last_recorded_path','last_status',
       'group','outcome','action','map_lines','target_inventory_lines','check_lines','batch_id'],
      ...d.results.map(r=>{
        const last=r.hops[r.hops.length-1];
        return [r.id,r.market,r.source,r.target,last?.url,last?.status,r.group,r.outcome,r.action,
                pos(r.map),pos(r.inv),pos(r.hops),d.batch];
      })
    ]);
  }
  function handoff(d) {
    const positions=rows=>rows.map(x=>x.lines);
    const items=d.results.map(r=>{
      const lines={redirects:positions(r.map),inventory:positions(r.inv),checks:positions(r.hops)};
      if(r.candidate_inventory)lines.candidate_inventory=positions(r.candidate_inventory);
      const item={record:r.id,outcome:r.outcome,group:r.group,lines};
      if(r.conflict_ids)item.conflict_ids=r.conflict_ids;
      return item;
    });
    const brief={schema:d.schema+'.handoff',batch:d.batch,files:d.files,counts:d.counts,
      online_checked:false,approved:false,items};
    if(d.conflicts)brief.conflicts=d.conflicts.map(c=>({id:c.id,checks:positions(c.responses)}));
    return brief;
  }
  async function pack(lib,d,privateReport) {
    const files=privateReport?{
      'launch-review.csv':rows(lib,d),
      'evidence.json':text(JSON.stringify(d,null,2)+'\n'),
      ...(d.batch?{'scope.csv':lib.scopeFile(d.scope),'checks-template.csv':lib.template(d)}:{})
    }:{'handoff.json':text(JSON.stringify(handoff(d),null,2)+'\n')};
    const msg=privateReport ?
      'Private working copy. Contains local paths. Line numbers in the CSV are a short hint. See evidence.json for every source record. '+
      (d.batch?'Retest with a fresh export. Keep the original inputs to verify the fingerprints. This copy regenerates scope.csv and may change its line endings. If the map, inventory or release details change, create a new batch first.':
        'Add a dated scope to request a measurement.') :
      'Review summary. Use matching file fingerprints and the same record numbers to discuss a case. No paths, store name or conversations are included. Keep this file within the authorised project.';
    files['readme.txt']=text('RedirectMap · Launch review\n\n'+msg+'\n\n'+
      'Only the supplied files were reviewed. Matched requires an exact single hop under the selected policy and a final 200 supported by inventory. Check means that the route needs evidence or a decision. Fix means the supplied trace conflicts with the expected route or policy. '+
      'A conflicting map has no selected destination. Candidate inventory rows are listed separately in the JSON file. Trace conflicts link records with different responses for one market, path and UTC second. '+
      'No site was visited. No changes were made to a store. A match does not establish product identity, indexation or marketing performance. Verify the source exports independently.\n');
    return archive(lib,d.schema,files);
  }
  async function archive(lib,schema,files){
    const manifest={schema:schema+'.files',sha256:{}};
    for(const [name,bytes] of Object.entries(files))manifest.sha256[name]=await lib.hash(bytes);
    files['manifest.json']=text(JSON.stringify(manifest,null,2)+'\n');
    return zip(files);
  }
  return {pack,zip,rows,handoff,archive};
})();
if(typeof module!=='undefined')module.exports=Delivery;

/* Optional comparison of two complete Launch.review results. Record numbers
 * are local to a run. Only (market, exact source) identifies a route across runs. */
'use strict';
const Retest=(()=>{
  const schema='redirectmap.launch-review.retest/1';
  const labels={repaired:'Repaired',regression:'Regression',stable:'Stable',open:'Still open',
    check:'Check',added:'Added',removed:'Missing'};
  const errors={
    before:'Load the original map, inventory, scope and checks together first.',
    after:'Select the retest map, inventory, scope and checks together.',
    store:'The store must match the first review.',
    release:'Use the same release ID as the first review.',
    launch_at:'Use the same UTC launch time as the first review.',
    policy:'Keep the original redirect policy for both reviews.',
    map_at:'Keep the original map export time. Review a new map version separately.',
    as_of:'The retest window must end later than the first review window.',
    inventory_at:'The retest inventory is older than the original. Use the same or a newer export.'
  };
  const advice={
    repaired:'The new trace matches the original target in one permanent hop. Keep both records with this release.',
    regression:'A previously matched route now fails. Check the new response and retest after the fix.',
    stable:'Both measurements reached the same approved target in one permitted hop.',
    open:'Both measurements show a fault. Follow the latest record to see what still needs fixing.',
    changed_target:'The expected path changed. Confirm the intended destination before comparing these measurements.',
    stale:'The second trace falls within or before the original window. Collect a new trace after that window closes.',
    before_check:'The original evidence is inconclusive. The retest alone cannot establish a change.',
    after_check:'The retest is inconclusive. Check the latest record for missing or conflicting evidence.',
    both_check:'Neither review has a conclusive result. Open both records to see what is missing.',
    added:'This market and source appear only in the retest. Check whether the scope expanded.',
    removed:'This market and source are missing from the retest. Restore coverage or confirm their removal.'
  };
  const inventoryNote='The retest inventory was exported at or before the first window closed. Request a fresh export to confirm the new measurements.';
  function scopeMismatch(before,after){
    for(const field of ['store','release','launch_at','policy','map_at'])
      if(before[field]!==after[field])return field;
    // Both scopes were validated as fixed-width UTC timestamps by Launch.review.
    if(after.as_of<=before.as_of)return 'as_of';
    if(after.inventory_at<before.inventory_at)return 'inventory_at';
    return null;
  }
  const complete=d=>!!(d?.scope&&d.batch&&d.files?.redirects&&d.files.inventory&&d.files.scope&&d.files.checks);
  function classify(a,b,cutoff){
    if(!a)return 'added';
    if(!b)return 'removed';
    if(a.group==='Check')return b.group==='Check'?'both_check':'before_check';
    if(b.group==='Check')return 'after_check';
    if(a.target!==b.target)return 'changed_target';
    // A conclusive single review already requires one well-formed trace
    // inside its window. The second observation must also clear the old one.
    if(b.hops[0].observed_at<=cutoff)return 'stale';
    if(a.group==='Fix')return b.group==='Matched'?'repaired':'open';
    return b.group==='Matched'?'stable':'regression';
  }
  function compare(before,after){
    const rejectReason=!complete(before)?'before':!complete(after)?'after':scopeMismatch(before.scope,after.scope);
    const base={schema,rejectReason,approved:false,online_checked:false};
    if(rejectReason)return {...base,accept:false,counts:null,inventoryWarning:false,rows:[]};
    const inventoryWarning=after.scope.inventory_at<=before.scope.as_of;
    const rows=[],counts=Object.fromEntries(Object.keys(labels).map(k=>[k,0]));
    const key=r=>r.market+'\t'+r.source; // tabs are forbidden in both fields
    const pending=new Map(after.results.map(r=>[key(r),r]));
    function append(a,b){
      const {market,source}=a||b;
      const reason=classify(a,b,before.scope.as_of);
      const category=Object.hasOwn(labels,reason)?reason:'check';
      counts[category]++;
      rows.push({id:rows.length+1,market,source,category,reason,
        before:a?.outcome??null,beforeRecord:a?.id??null,
        after:b?.outcome??null,afterRecord:b?.id??null});
    }
    for(const a of before.results){
      const k=key(a);
      append(a,pending.get(k));
      pending.delete(k);
    }
    for(const b of pending.values())append(null,b);
    return {...base,accept:true,counts,inventoryWarning,rows,before,after};
  }
  const record=(d,r,side)=>d[side].results[r[side+'Record']-1]??null;
  function csv(lib,d){
    const fields=['record','outcome','expected_path','last_recorded_path','last_status','observed_at','batch_id'];
    function cells(r,side){
      const item=record(d,r,side),last=item?.hops.at(-1);
      return [item?.id,item?.outcome,item?.target,last?.url,last?.status,
        item?.outcome==='mixed'?null:item?.hops[0]?.observed_at,d[side].batch];
    }
    function firstHttp(item){
      const first=item?.hops[0];
      if(!first||first.step!==0||first.url!==item.source||item.conflict_ids)return null;
      const steps=new Set();
      for(const h of item.hops){
        if(h.observed_at!==first.observed_at||steps.has(h.step))return null;
        steps.add(h.step);
      }
      return first.status;
    }
    return lib.csv([
      ['comparison','market','source','category','reason','inventory_warning',
        ...fields.map(k=>'before_'+k),...fields.map(k=>'after_'+k),'before_first_http','after_first_http'],
      ...d.rows.map(r=>[r.id,r.market,r.source,r.category,r.reason,d.inventoryWarning,...cells(r,'before'),...cells(r,'after'),
        firstHttp(record(d,r,'before')),firstHttp(record(d,r,'after'))])
    ]);
  }
  function handoff(delivery,d){
    // Deliberate allowlist. Do not copy route fields, scope, market or traces.
    return {schema:schema+'.handoff',approved:false,online_checked:false,counts:d.counts,
      inventoryWarning:d.inventoryWarning,
      rows:d.rows.map(({id,category,reason,beforeRecord,afterRecord})=>({id,category,reason,beforeRecord,afterRecord})),
      before:delivery.handoff(d.before),after:delivery.handoff(d.after)};
  }
  async function pack(lib,delivery,d,privateReport){
    if(!d.accept)throw Error('Compare two compatible reviews before exporting.');
    const text=s=>new TextEncoder().encode(s);
    const files=privateReport?{
      'comparison.csv':csv(lib,d),
      'evidence.json':text(JSON.stringify(d)+'\n')
    }:{'handoff.json':text(JSON.stringify(handoff(delivery,d))+'\n')};
    const intro=privateReport?
      'Private working copy. before_first_http and after_first_http show the observed source response at step 0. A blank means there is no unambiguous first response. '+
      'before_last_status and after_last_status show the last recorded response, which may be 200 for either a 301 or a 308 redirect. '+
      'Stable refers to the release policy. Use Country checks to verify the exact status required by the buyer. Keep paths and release details within the authorised project. Use evidence.json for the complete before and after results, line references and input fingerprints.':
      'Summary without paths, market codes, release details or times. Use beforeRecord and afterRecord with the corresponding numbered items in each review. File fingerprints may still identify a known export.';
    files['readme.txt']=text('RedirectMap · Retest comparison\n\n'+intro+'\n\n'+
      'Each row pairs an exact market and source. A missing record number means that side was absent. Only conclusive traces for the same target count as comparable. The retest must be later than the original window. '+
      'Check means the evidence or intent needs review. Added and missing describe coverage. A missing route is never a repair.\n\n'+
      (d.inventoryWarning?inventoryNote+'\n\n':'')+
      Object.entries(advice).map(([key,message])=>key+' — '+message).join('\n')+
      '\n\nVerify both sets of inputs independently. Only the supplied files were compared. No website was checked, changed or approved.\n');
    return delivery.archive(lib,schema,files);
  }
  return {compare,scopeMismatch,complete,record,labels,errors,advice,inventoryNote,pack,handoff};
})();
if(typeof module!=='undefined')module.exports=Retest;

/* A buyer decision is an input statement. It never approves a release. */
'use strict';
const Country=(()=>{
  const schema='redirectmap.launch-review.country/1';
  const stages=['Baseline','Retest 1','Retest 2'];
  const key=r=>r.market+'\t'+r.source;
  // The pinned general reviewer links inventory only to redirect targets.
  // Reuse its parser to look up unmapped regional sources without changing
  // general review exports, batches or the captured map.
  const directIndex=new WeakMap();
  async function capture(lib,buffers){
    const run=await lib.review(buffers);
    const direct=run.results.filter(r=>r.market!=='ALL'&&r.map.length===1&&!r.target);
    if(!direct.length||!run.files.checks)return run;
    const index=new Map(),file=run.files.inventory;
    let inventory;
    for(const bytes of buffers){
      if(bytes.length===file.size&&await lib.hash(bytes)===file.sha256){inventory=bytes;break;}
    }
    if(!inventory)throw Error('Reload the original inventory file.');
    // Keep each temporary lookup well below the 5 MB limit with UTF-8 paths.
    for(let i=0;i<direct.length;i+=1000){
      const batch=direct.slice(i,i+1000);
      const lookup=lib.csv([[...lib.headers.redirects,'market'],...batch.map(r=>[r.source,r.source,r.market])]);
      const projected=await lib.review([lookup,inventory]);
      for(const row of projected.results)index.set(key(row),row.inv);
    }
    directIndex.set(run,index);
    return run;
  }
  function directEvidence(run){
    if(directIndex.has(run))return directIndex.get(run);
    // A caller may have supplied a plain Launch.review. Without the original
    // bytes, a missing association is conclusive only if every row is linked.
    const index=new Map(),seen=new Set();
    for(const r of run.results){
      for(const item of r.candidate_inventory||[])seen.add(item.record);
      for(const item of r.inv)seen.add(item.record);
      if(r.target)index.set(r.market+'\t'+r.target,r.inv);
    }
    if(seen.size!==run.files.inventory.rows||run.results.some(r=>r.candidate_inventory))return null;
    return index;
  }
  // One decision per physical line. The four legacy commentary columns
  // are parsed for width only and never used as measurements or exported.
  async function buyerRows(lib,bytes){
    if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>lib.maxBytes)
      throw Error('Use a buyer CSV up to 5 MB.');
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    if(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(raw))
      throw Error('Remove control characters from the buyer sheet.');
    const required='market,source,request,buyer_status,required_http,approved_target'.split(',');
    const legacy=[...required,'baseline','retest_1','retest_2','manual_decision'];
    const rows=[],field=/(?:"((?:[^"]|"")*)"|([^",]*))(?:,|$)/y;
    let columns,number=0;
    for(const match of raw.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)){
      const line=match[0].replace(/[\r\n]+$/,'');
      number++;
      if(!line)continue;
      const values=[],label='Buyer line '+number;
      field.lastIndex=0;
      // Include a final delimiter so a trailing empty target remains a field.
      const input=line+',';
      while(field.lastIndex<input.length){
        const part=field.exec(input);
        if(!part||values.length>=10)throw Error(label+' needs one CSV record per line.');
        const value=part[1]===undefined?part[2]:part[1].replaceAll('""','"');
        if(value.length>2048)throw Error(label+' has an oversized field.');
        values.push(value);
      }
      if(!columns){
        columns=[required,legacy].find(cols=>cols.length===values.length&&cols.every((v,i)=>values[i]===v));
        if(!columns)throw Error('Use the buyer CSV header from the country sample.');
        continue;
      }
      if(values.length!==columns.length)throw Error(label+' has the wrong number of columns.');
      if(rows.length>=20000)throw Error('Split buyer sheets above 20,000 decisions.');
      const [market,source,request,buyer_status,code,target]=values;
      if(!['remove','preserve'].includes(request))throw Error(label+' needs remove or preserve.');
      if(!['approved','pending','rejected',''].includes(buyer_status))
        throw Error(label+' needs approved, pending, rejected or a blank decision.');
      if(code&&!/^[1-5]\d\d$/.test(code))throw Error(label+' needs a three-digit HTTP status.');
      rows.push({market,source,request,buyer_status,required_http:code?Number(code):null,
        approved_target:target||null,record:rows.length+1,lines:[number,number]});
    }
    if(!columns)throw Error('Use the buyer CSV header from the country sample.');
    // Validate buyer-only market/path pairs through the same pinned regional
    // map validator. This temporary map never contributes evidence.
    if(rows.length){
      const map=lib.csv([[...lib.headers.redirects,'market'],...rows.map(r=>[r.source,r.approved_target,r.market])]);
      try{await lib.review([map,lib.csv([[...lib.headers.inventory,'market']])]);}
      catch(e){throw Error(e.message.replace(/Redirects line (\d+)/,(_,n)=>'Buyer line '+rows[n-2].lines[0]));}
    }
    return rows;
  }
  const advice={
    missing_decision:'Add this market and source to the buyer sheet.',
    decision:'Confirm the buyer’s decision, HTTP status and destination before making a change.',
    status:'Specify 301 or 308 for a redirect, or 200 for a page kept in place.',
    destination:'Obtain an exact approved destination distinct from the source.',
    direct_target:'Leave the target blank for a direct 200.',
    policy:'Reconcile the requested 308 with the release’s 301 policy.',
    absent:'Include this exact source and market in every capture.',
    map:'Supply one map row per source and market.',
    target:'Align the map with the approved destination in all three sets.',
    missing:'Collect a complete trace for this route.',
    time:'Measure within this window and strictly after the previous window.',
    trace:'Resolve conflicting, mixed or incomplete evidence.',
    direct:'Restore a direct 200 on the original path with no Location.',
    direct_inventory:'Reconcile the direct 200 with the source inventory. Supply a single matching 200 if listed.',
    inventory_unknown:'Reload the original files to check source inventory for this direct page.',
    code:'Restore the exact requested first HTTP status.',
    wrong:'Redirect directly to the approved path with a final 200.',
    review:'Resolve the underlying review finding and repeat both tests.'
  };
  function decision(b,policy){
    if(!b)return 'missing_decision';
    if(b.buyer_status!=='approved')return 'decision';
    if(b.request==='preserve'&&b.required_http===200)return b.approved_target?'direct_target':null;
    if(![301,308].includes(b.required_http))return 'status';
    if(!b.approved_target||b.approved_target===b.source)return 'destination';
    if(policy==='301'&&b.required_http===308)return 'policy';
    return null;
  }
  function inspect(item,b,run,previous,sourceInventory){
    if(!item)return 'absent';
    if(item.map.length!==1)return 'map';
    const {hops,source}=item,first=hops[0],last=hops.at(-1);
    if(!first)return 'missing';
    if(first.observed_at<run.scope.launch_at||first.observed_at>run.scope.as_of||
       (previous&&first.observed_at<=previous.scope.as_of))return 'time';
    if(item.conflict_ids||first.url!==source||last.redirect||hops.some((h,i)=>
        h.step!==i||h.observed_at!==first.observed_at||
        (i&&hops[i-1].location!==h.url)||(!h.redirect&&h.location)))return 'trace';
    if(!b)return null;
    if(item.target!==b.approved_target)return 'target';
    // A removal can start broken. All preserved paths must already meet the brief.
    if(!previous&&b.request==='remove')return null;
    if(b.request==='preserve'&&b.required_http===200){
      if(hops.length!==1||first.status!==200)return 'direct';
      if(!sourceInventory)return 'inventory_unknown';
      return sourceInventory.length>1||sourceInventory.some(p=>p.status!==200)?'direct_inventory':null;
    }
    if(first.status!==b.required_http)return 'code';
    if(hops.length!==2||last.url!==b.approved_target||last.status!==200)return 'wrong';
    return item.outcome==='match'?null:'review';
  }
  async function check(lib,retest,bytes,runs){
    if(runs.length!==3||!runs.every(retest.complete))throw Error('Use four files for each of the three captures.');
    for(const [i,run] of runs.entries()){
      if(run.results.some(r=>r.market==='ALL'))throw Error(stages[i]+' needs a regional map and inventory.');
      if(i){
        const mismatch=retest.scopeMismatch(runs[i-1].scope,run.scope);
        if(mismatch)throw Error(stages[i]+' · '+retest.errors[mismatch]);
      }
    }
    const buyers=await buyerRows(lib,bytes);
    const entries=new Map();
    function entry(r){
      if(!entries.has(key(r)))entries.set(key(r),{id:entries.size+1,source:r.source,market:r.market,
        buyer:null,records:[null,null,null]});
      return entries.get(key(r));
    }
    for(const b of buyers){
      const row=entry(b);
      if(row.buyer)throw Error('Duplicate buyer decision on line '+b.lines[0]+'. Keep one decision per route.');
      row.buyer=b;
    }
    for(const [i,run] of runs.entries())for(const item of run.results)entry(item).records[i]=item.id;
    const counts={All:entries.size,Hold:0,Pass:0};
    const results=[...entries.values()];
    const inventories=runs.map(directEvidence);
    for(const row of results){
      const b=row.buyer;
      row.issue=decision(b,runs[0].scope.policy);
      if(b?.request==='preserve'&&b.required_http===200)
        row.sourceInventory=inventories.map(index=>index?(index.get(key(row))||[]):null);
      row.reasons=runs.map((run,i)=>inspect(run.results[row.records[i]-1],row.issue?null:b,run,runs[i-1],row.sourceInventory?.[i]));
      row.group=row.label=row.issue||row.reasons.some(Boolean)?'Hold':'Pass';
      counts[row.group]++;
    }
    return {schema,approved:false,online_checked:false,counts,results,runs,
      buyerFile:{sha256:await lib.hash(bytes),size:bytes.length,rows:buyers.length},
      inventoryWarnings:runs.slice(1).map((run,i)=>run.scope.inventory_at<=runs[i].scope.as_of)};
  }
  const record=(d,r,i)=>d.runs[i].results[r.records[i]-1];
  function handoff(delivery,d){
    return {schema:schema+'.handoff',approved:false,online_checked:false,counts:d.counts,
      buyerFile:d.buyerFile,inventoryWarnings:d.inventoryWarnings,runs:d.runs.map(delivery.handoff),
      results:d.results.map(({id,records,buyer,group,issue,reasons,sourceInventory})=>({
        id,records,buyerLines:buyer?.lines??null,group,issue,reasons,
        sourceInventoryLines:sourceInventory?.map(rows=>rows?.map(p=>p.lines)??null)}))};
  }
  function csv(lib,d){
    const fields=['record','finding','first_http','last_path','last_http','observed_at'];
    return lib.csv([['record','market','source','request','buyer_status','required_http','approved_target','result','buyer_issue',
      ...['baseline','retest_1','retest_2'].flatMap(s=>fields.map(k=>s+'_'+k))],
      ...d.results.map(r=>{
        const b=r.buyer;
        return [r.id,r.market,r.source,b?.request,b?.buyer_status,b?.required_http,b?.approved_target,r.group,r.issue,
          ...r.records.flatMap((id,i)=>{
            const hops=record(d,r,i)?.hops,first=hops?.[0],last=hops?.at(-1);
            return [id,r.reasons[i],first?.status,last?.url,last?.status,first?.observed_at];
          })];
      })]);
  }
  function pack(lib,delivery,d,privateReport){
    const text=s=>new TextEncoder().encode(s);
    const files=privateReport?{'country.csv':csv(lib,d),'evidence.json':text(JSON.stringify(d)+'\n')}:
      {'handoff.json':text(JSON.stringify(handoff(delivery,d))+'\n')};
    files['readme.txt']=text('RedirectMap · Country checks\n\n'+
      (privateReport?'Private working copy. See evidence.json for full traces, buyer fields and fingerprints.':
        'Summary with record numbers, line references and fingerprints. Keep within the authorised project.')+
      '\nRecords and findings follow baseline, retest 1, retest 2. A blank finding means no issue detected in that capture. Check the buyer issue and overall result as well. A removal may start broken. Preserved pages must match throughout. Direct 200s use trace evidence.\n'+
      (d.inventoryWarnings.some(Boolean)?'Some inventories predate or coincide with the previous window end. Request fresh exports.\n':'')+
      'Only supplied routes were checked. Verify buyer authority, coverage and original files independently. No website was visited or release approved.\n\n'+
      Object.entries(advice).map(([k,v])=>k+' — '+v).join('\n')+'\n');
    return delivery.archive(lib,schema,files);
  }
  return {capture,check,stages,advice,record,pack,handoff,csv,schema};
})();
if(typeof module!=='undefined')module.exports=Country;

/* Fictional regional shop. All files can be replayed independently. */
'use strict';
async function countrySample(lib){
  const routes=[
    ['DE','/de/chair','remove','approved',301,'/de/products/chair'],
    ['PL','/pl/chair','remove','approved',301,'/pl/products/chair'],
    ['DE','/de/stool','remove','pending','',''],
    ['AT','/at/chair','preserve','approved',301,'/at/products/chair'],
    ['NL','/nl/chair','preserve','approved',200,'']
  ];
  const files={'buyer-review.csv':lib.csv([
    ['market','source','request','buyer_status','required_http','approved_target'],...routes])};
  const day='2026-12-17T';
  for(const [i,prefix] of ['before','first','second'].entries()){
    const hour=day+'0'+i;
    const map=lib.csv([[...lib.headers.redirects,'market'],...routes.map(([m,s,,,,t])=>[s,t,m])]);
    const inventory=lib.csv([[...lib.headers.inventory,'market'],...routes.filter(r=>r[5]).map(([m,,,,,t])=>[t,200,m])]);
    const scope=lib.scopeFile({store:'Fictional home shop',release:'chair-r1',policy:'permanent',
      map_at:'2026-12-16T18:00:00Z',launch_at:day+'00:00:00Z',inventory_at:hour+':10:00Z',as_of:hour+':45:00Z'});
    const {batch}=await lib.review([map,inventory,scope]);
    const checks=[lib.headers.checks];
    for(const [m,s,,,code,t] of routes){
      if(m==='PL'&&i<2)continue;
      const leading=[batch,m,s,hour+':25:00Z'];
      const status=!code||(!i&&m==='DE')?404:i===2&&m==='AT'?308:code;
      const target=m==='PL'?routes[0][5]:status===404?'':t;
      checks.push([...leading,0,s,status,target]);
      if(target)checks.push([...leading,1,target,200,'']);
    }
    for(const [k,v] of Object.entries({redirects:map,inventory,scope,checks:lib.csv(checks)}))
      files[prefix+'-'+k+'.csv']=v;
  }
  files['readme.txt']=new TextEncoder().encode('Fictional example with a baseline, two retests and buyer decisions. Expect two passes (German chair and Dutch page) and three holds (Polish destination, pending stool and Austrian status drift). Fictional data only.\n');
  return files;
}
if(typeof module!=='undefined')module.exports=countrySample;

/* Content from a CSV is always inserted as text. No external resources. */
'use strict';
(()=>{
  const by=id=>document.getElementById(id);
  const el=(tag,cls='',text=null)=>{
    const node=document.createElement(tag);
    if(cls)node.className=cls;
    if(text!==null)node.textContent=text;
    return node;
  };
  const button=(label,cls,handler)=>{
    const b=el('button',cls,label);
    b.type='button';
    b.addEventListener('click',handler);
    return b;
  };
  const paths={
    file:'M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2M14 2v6h6',
    download:'M12 2v13m-5-5 5 5 5-5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4',
    safe:'M12 2 3 5v6c0 5 4 8.5 9 11 5-2.5 9-6 9-11V5L12 2ZM12 12a1.6 1.6 0 1 1 .01 0M12 12v3',
    copy:'M5 8h8q2 0 2 2v9q0 2-2 2H5q-2 0-2-2v-9q0-2 2-2ZM8 8V5q0-2 2-2h8q2 0 2 2v9q0 2-2 2h-3',
    search:'M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM16 16l6 6',
    back:'M21 12H3m7-7-7 7 7 7',forward:'M3 12h18m-7-7 7 7-7 7',
    chevron:'M9 5l7 7-7 7',close:'M5 5l14 14m0-14L5 19'
  };
  function icon(name){
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),p=document.createElementNS(ns,'path');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    p.setAttribute('d',paths[name]);svg.append(p);return svg;
  }
  for(const node of document.querySelectorAll('[data-icon]'))node.append(icon(node.dataset.icon));
  const narrow=matchMedia('(max-width:820px)');
  const layout=document.querySelector('.layout'), detail=by('detail'), list=by('list'), dialog=by('dialog');
  const pageSize=8;
  const tabs=new Map();
  let audit=null,page=0,selected=0,filter='All',query='',notice,loading=0;
  let comparison=null,mode='before',market='',sampleBatch;
  const comparing=()=>mode==='changes';
  const country=()=>audit?.schema===Country.schema;
  function notify(s) {
    clearTimeout(notice);
    by('toast').textContent=s;
    notice=setTimeout(()=>by('toast').textContent='',2900);
  }
  function showError(err){
    const p=by(dialog.open?'error':'failure');
    p.hidden=false;p.textContent=String(err?.message||err);
  }
  function hideError(){by('error').hidden=by('failure').hidden=true;}
  function popup(title){
    const space=by('contents');
    space.replaceChildren();hideError();
    by('modal-heading').textContent=title;
    if(!dialog.open)dialog.showModal();
    dialog.scrollTop=0;by('close').focus({preventScroll:true});
    return space;
  }
  by('close').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{loading++;by('contents').replaceChildren();});
  function download(name,blob) {
    const link=el('a'),address=URL.createObjectURL(blob);
    link.href=address;
    link.download=name;document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(address),30000);
  }
  const tuple=(dl,label,text,cls='')=>dl.append(el('dt','',label),el('dd',cls,text));
  const text=(s,cls='')=>el('p',cls,s);
  const missingTarget=r=>r.outcome==='ambiguous'?'No agreed target':'Not supplied';
  function details(title,body){
    const node=el('details');node.append(el('summary','',title),body);return node;
  }
  function showRecord(r,run=audit,stage='Evidence',countryNote=''){
    const pane=popup(stage+' · Record '+num(r));
    if(countryNote)pane.append(text(countryNote,'rule'),el('h3','','General redirect review'));
    pane.append(text(r.action,countryNote?'':'rule'),text('These are supplied records. This tool made no web requests and cannot verify product identity or search traffic.'));
    const dl=el('dl');
    tuple(dl,'Market',r.market);tuple(dl,'Source',r.source,'code');
    tuple(dl,'Expected',r.target||missingTarget(r),'code');
    tuple(dl,'Result',r.label);tuple(dl,'Code',r.outcome,'code');pane.append(dl);
    const lines=p=>p.lines[0]===p.lines[1]?'line '+p.lines[0]:'lines '+p.lines.join('–');
    function preview(name,rows,render) {
      pane.append(el('h3','',name+' · '+rows.length));
      for(const row of rows.slice(0,40))pane.append(text(lines(row)+' · '+render(row),'code'));
      if(rows.length>40)pane.append(text('Showing the first 40 records. The working copy contains all rows.','mute'));
      if(!rows.length)pane.append(text('No matching record supplied.','mute'));
    }
    preview('Map',r.map,p=>p.target||'Blank destination');
    if(r.candidate_inventory)preview('Candidate inventory',r.candidate_inventory,p=>p.target+' · '+(p.status||'No status'));
    else preview('Target inventory',r.inv,p=>p.status||'No status');
    preview('Trace',r.hops,p=>p.observed_at+' · '+p.step+' · '+p.url+' · '+p.status+(p.location?' → '+p.location:''));
    for(const id of r.conflict_ids||[]){
      const c=run.conflicts[id-1];
      preview('Conflict '+id+' · '+c.market+' · '+c.observed_at,c.responses,
        p=>'Record '+num(run.results[p.route-1])+' · '+c.url+' · '+p.status+(p.location?' → '+p.location:''));
    }
    const meta=run.scope;
    if(meta){
      const d=el('dl');
      tuple(d,'Store',meta.store);tuple(d,'Release',meta.release);
      tuple(d,'Map',meta.map_at);tuple(d,'Launch',meta.launch_at);
      tuple(d,'Inventory',meta.inventory_at);tuple(d,'Review',meta.as_of);
      tuple(d,'Policy',meta.policy==='permanent'?'301 or 308':'301 required');
      tuple(d,'Batch ID',run.batch,'code');pane.append(el('h3','','Release'),d);
    }
    const hashes=el('div');
    for(const [name,data] of Object.entries(run.files))hashes.append(text(name+' · '+data.rows+' rows'),text(data.sha256,'hash'));
    hashes.append(text('Fingerprints tie the records to the supplied bytes. Confirm their origin separately.','tip'));
    pane.append(details('Input fingerprints (SHA-256)',hashes));
  }
  const num=r=>String(r.id).padStart(2,'0');
  async function copyRecord(r){
    const s=['Record '+num(r),r.market,r.source,r.target||missingTarget(r),r.label,r.action].join(' · ');
    {
      const area=el('textarea');
      area.readOnly=true;area.setAttribute('aria-label','Record text');area.value=s;
      popup('Copy record').append(text('Copy the selected text.'),area);
      area.focus();area.select();
    }
  }
  function drawDetail(r){
    const copy=button('','glyph',()=>copyRecord(r));
    copy.setAttribute('aria-label','Copy record');copy.title='Copy record';copy.append(icon('copy'));
    const line=el('div','line');
    line.append(el('span','','Record '+num(r)),copy);
    const route=el('ol','track'),start=r.hops[0],last=r.hops[r.hops.length-1];
    const point=(title,path,code,cls='',missing='Not supplied')=>{
      const li=el('li',cls);li.append(el('strong','',title),
        path?el('code','',path):el('span','mute',missing));
      if(code)li.append(document.createTextNode(' '),el('span','status',code));
      route.append(li);
    };
    point('Source',r.source,start?.step===0&&start.url===r.source?start.status:null);
    point('Observed',last?.url,last?.status,r.group);
    point('Expected',r.target,null,'',missingTarget(r));
    const note=el('div','note');
    const btn=button('View evidence','flat',()=>showRecord(r));
    btn.append(icon('chevron'));
    note.append(el('h3','','Next step'),text(r.action),btn);
    detail.replaceChildren(line,el('h2','',r.label),route,note);
  }
  function drawChange(r){
    const heading=el('div','line change-id');
    heading.append(el('span','wrap',r.market),el('code','',r.source));
    const timeline=el('ol','track changes');
    for(const side of ['before','after']){
      const item=Retest.record(comparison,r,side),stage=side==='before'?'Before':'After';
      const li=el('li',item?.group||'');
      if(!item)li.append(el('strong','',stage),text('No record for this market and source.','mute'));
      else{
        const line=el('div','line');
        const link=button(stage+' · Record '+num(item),'flat',()=>showRecord(item,comparison[side],stage));
        link.append(icon('chevron'));
        line.append(link,el('span','badge '+item.group,item.label));
        li.append(line);
        const last=item.hops.at(-1),first=item.hops[0];
        const observed=first&&item.outcome!=='mixed'?first.observed_at:'';
        if(observed)li.append(text(observed,'mute moment'));
        if(last){
          const route=el('p','outcome');
          route.append(el('code','',last.url),el('span','status',item.hops.map(p=>p.status).join(' → ')));
          li.append(route);
        }else li.append(text('No measured response','mute'));
        const target=text('Expected ','target');
        target.append(el('code','',item.target||missingTarget(item)));li.append(target);
      }
      timeline.append(li);
    }
    const note=el('div','note');
    note.append(el('h3','','What changed'),text(Retest.advice[r.reason]));
    detail.replaceChildren(heading,el('h2','',Retest.labels[r.category]),timeline,note);
  }
  function drawCountry(r){
    const b=r.buyer,heading=el('div','line change-id');
    heading.append(el('span','wrap',r.market),el('code','',r.source));
    const brief=el('div','brief');
    if(b){
      brief.append(el('strong','',(b.request==='remove'?'Remove':'Preserve')+' · Buyer '+(b.buyer_status||'undecided')+' · Line '+b.lines[0]),
        text((b.required_http||'Status missing')+' → '+(b.approved_target||(b.required_http===200?'Stay in place':'Target missing')),'code'));
    }
    if(r.issue)brief.append(text(Country.advice[r.issue],'finding'));
    const timeline=el('ol','track changes');
    for(const [i,stage] of Country.stages.entries()){
      const item=Country.record(audit,r,i),reason=r.reasons[i];
      const li=el('li',reason?'Fix':'Matched');
      if(!item)li.append(el('strong','',stage));
      else{
        const line=el('div','line');
        const link=button(stage+' · Record '+num(item),'flat',()=>{
          const note=r.issue||reason?Country.advice[r.issue||reason]:
            b.required_http===200?'The direct 200 meets the preservation rule. The general review below expects a redirect.':
            i===0&&b.request==='remove'?'This establishes the starting response. Both retests must meet the buyer’s rule.':
            'This capture meets the buyer’s exact rule.';
          showRecord(item,audit.runs[i],stage,'Country checks · '+r.label+' · '+note);
          const matches=r.sourceInventory?.[i];
          if(matches?.length){
            const body=el('div');
            body.append(el('h3','','Source inventory · '+matches.length));
            for(const p of matches.slice(0,40))body.append(text('Line '+p.lines[0]+' · '+r.source+' · '+(p.status||'No status'),'code'));
            if(matches.length>40)body.append(text('See the working copy for all records.'));
            by('contents').firstChild.after(body);
          }
        });
        link.append(icon('chevron'));line.append(link);li.append(line);
        const last=item.hops.at(-1);
        if(last){
          li.append(text(item.hops[0].observed_at,'moment'));
          const route=el('p','outcome');
          route.append(el('code','',last.url),el('span','status',item.hops.map(p=>p.status).join(' → ')));
          li.append(route);
        }
      }
      if(reason)li.append(text(Country.advice[reason],'finding'));
      timeline.append(li);
    }
    detail.replaceChildren(heading,el('h2','',r.label),brief,timeline);
  }
  const groupOf=r=>r.category??r.group;
  const labelOf=r=>r.label??Retest.labels[r.category];
  const inMarket=r=>!market||market===r.market;
  function matching(){
    const term=query.trim().toLowerCase();
    const contains=v=>v?.toLowerCase().includes(term);
    const found=r=>r&&(contains(r.label)||contains(r.outcome)||r.hops.some(p=>contains(p.url))||r.map.some(p=>contains(p.target)));
    const items=comparing()?comparison.rows:audit.results;
    return items.filter(r=>inMarket(r)&&(filter==='All'||groupOf(r)===filter)&&(!term||
      contains(r.source)||contains(r.market)||contains(labelOf(r))||
      (country()?contains(r.buyer?.request)||contains(r.buyer?.buyer_status)||contains(r.buyer?.approved_target)||
        r.records.some((_,i)=>found(Country.record(audit,r,i))):comparing()?contains(r.category)||contains(r.reason)||found(Retest.record(comparison,r,'before'))||
          found(Retest.record(comparison,r,'after')):found(r))));
  }
  function render(focus=false){
    if(!audit)return;
    const rows=matching(), start=page*pageSize,pageRows=rows.slice(start,start+pageSize);
    const active=pageRows.find(r=>r.id===selected)||pageRows[0];
    selected=active?.id||0;
    for(const [name,b] of tabs)b.setAttribute('aria-pressed',String(filter===name));
    by('range').textContent=rows.length?(start+1)+'–'+(start+pageRows.length)+' of '+rows.length:'0 of 0';
    by('back').disabled=page===0;
    by('forward').disabled=start+pageSize>=rows.length;
    if(detail.parentElement!==layout)layout.append(detail);
    list.replaceChildren();detail.hidden=!active;
    let chosen=null;
    for(const r of pageRows){
      const row=el('tr');
      row.dataset.index=r.id;
      row.setAttribute('aria-selected',String(r===active));
      const first=el('td');
      const path=button(r.source,'code',()=>choose(r));
      path.title=r.source;
      path.setAttribute('aria-label',[r.source,r.market,labelOf(r)].join(', '));
      path.setAttribute('aria-pressed',String(r===active));
      first.append(path);
      const result=el('td');result.append(el('span','badge '+groupOf(r),labelOf(r)));
      row.append(first,el('td','wrap',r.market),result);
      row.addEventListener('click',e=>{if(!e.target.closest('button'))choose(r);});
      list.append(row);
      if(r===active){
        chosen=path;
        if(country())drawCountry(r);else if(comparing())drawChange(r);else drawDetail(r);
        if(narrow.matches){
          const extra=el('tr','inline-detail'),cell=el('td');cell.colSpan=3;
          cell.append(detail);extra.append(cell);list.append(extra);
        }
      }
    }
    if(!active){
      detail.replaceChildren();
      const tr=el('tr'),cell=el('td','empty','No matching routes. Try another filter or search.');
      cell.colSpan=3;tr.append(cell);list.append(tr);
    }
    if(focus&&chosen){
      chosen.focus({preventScroll:true});
      if(narrow.matches)chosen.closest('tr').scrollIntoView({block:'start'});
    }
  }
  function choose(r){selected=r.id;render(true);}
  function refresh(){page=0;selected=0;render();}
  function search(toggle) {
    by('search').hidden=!toggle;
    by('find').setAttribute('aria-expanded',String(toggle));
    if(toggle)by('query').focus();
    else{by('query').value=query='';by('find').focus();refresh();}
  }
  by('query').oninput=e=>{query=e.target.value;refresh();};
  by('query').onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();search(false);}};
  by('find').onclick=()=>search(by('search').hidden);
  by('clear').onclick=()=>search(false);
  by('back').onclick=()=>{page--;render(true);};
  by('forward').onclick=()=>{page++;render(true);};
  narrow.addEventListener('change',()=>render());
  function drawTabs(){
    const changes=comparing(),entries=changes?comparison.rows:audit.results;
    const groups=country()?['All','Hold','Pass']:changes?['All','repaired','regression','check','stable','open','added','removed']:['All','Fix','Check','Matched'];
    const counts=Object.fromEntries(groups.map(k=>[k,0]));
    for(const r of entries)if(inMarket(r)){
      counts.All++;counts[groupOf(r)]++;
    }
    tabs.clear();by('tabs').replaceChildren();
    by('tabs').classList.toggle('comparison',changes);
    for(const name of groups){
      const label=Retest.labels[name]||name;
      const b=button('',name,()=>{filter=name;refresh();});
      if(changes)b.append(el('span','',label),el('strong','',counts[name]));
      else b.textContent=label+' '+counts[name];
      tabs.set(name,b);by('tabs').append(b);
    }
  }
  by('market').onchange=e=>{market=e.target.value;filter='All';drawTabs();refresh();};
  function displayView(next,keepRoute=false){
    const previous=keepRoute&&(comparing()?comparison.rows:audit.results)[selected-1];
    hideError();mode=next;
    if(comparison)audit=mode==='after'?comparison.after:comparison.before;
    const d=country()?audit.runs[0]:audit,changes=comparing();
    by('review-title').textContent=changes?'Retest results':comparison?(mode==='after'?'After review':'Before review'):'Redirect checks';
    by('result-heading').textContent=changes?'Change':'Result';
    by('compare').disabled=false;
    by('country-demo').disabled=false;
    by('compare').value=comparison?'More examples':'Compare retest';
    by('export').lastChild.textContent=changes?'Export changes':'Export review';
    by('retest-tools').hidden=!comparison;
    by('inventory-note').hidden=!(changes&&comparison.inventoryWarning);
    by('inventory-note').textContent=by('inventory-note').hidden?'':Retest.inventoryNote;
    document.querySelector('main').classList.toggle('paired',!!comparison);
    for(const name of ['changes','before','after'])by('view-'+name).setAttribute('aria-pressed',String(name===mode));
    const date=d.scope?new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(d.scope.as_of)):'Dates missing';
    const label=d.scope?.store||'Local files';
    const total=changes?comparison.rows.length:d.counts.All;
    by('subtitle').replaceChildren(...[label,total+(total===1?' route':' routes'),changes?d.scope.release:date].map(s=>el('span','',s)));
    by('samples').textContent=country()?'Download country sample files':'Download sample files';
    if(country()){
      clearTimeout(notice);by('toast').textContent='';
      by('review-title').textContent='Country checks';
      by('subtitle').replaceChildren(...[label,d.scope.release,'2 retests'].map(s=>el('span','',s)));
      by('export').lastChild.textContent='Export checks';
      by('compare').value='Country sample';
      const note=by('inventory-note'),count=audit.counts.Hold;
      note.hidden=false;
      note.textContent=(count?'Hold · '+count+' of '+audit.counts.All+' need attention. ':'All sample routes met the specified rules. ')+
        'Check that all markets are listed and the client approved the rules.'+
        (audit.inventoryWarnings.some(Boolean)?' Request updated URL lists.':'');
    }
    filter='All';by('query').value=query='';by('search').hidden=true;by('find').setAttribute('aria-expanded','false');
    drawTabs();
    by('export').disabled=false;
    if(previous){
      const routes=matching();
      const position=routes.findIndex(r=>r.market===previous.market&&r.source===previous.source);
      if(position>=0){page=Math.floor(position/pageSize);selected=routes[position].id;render();return;}
      notify('This route is absent from the selected review.');
    }
    refresh();
  }
  for(const name of ['changes','before','after'])by('view-'+name).onclick=()=>displayView(name,true);
  function display(d){
    comparison=null;audit=d;market='';
    by('market').replaceChildren();by('windows').replaceChildren();
    displayView('before');
  }
  function displayComparison(pair){
    comparison=pair;market='';
    const markets=[...new Set(pair.rows.map(r=>r.market))].sort();
    by('market').replaceChildren(new Option('All markets',''));
    const choices=document.createDocumentFragment();
    for(const m of markets)choices.append(new Option(m,m));
    by('market').append(choices);
    const windowEnd=run=>run.scope.as_of.replace('T',' ').slice(0,-1);
    const start=windowEnd(pair.before),end=windowEnd(pair.after);
    const sameDay=start.slice(0,10)===end.slice(0,10);
    by('windows').replaceChildren(el('span','',sameDay?start.slice(0,10):start+' →'),
      el('span','',sameDay?start.slice(11)+' → '+end.slice(11)+' UTC':end+' UTC'));
    by('windows').title='End of first and second review windows';
    displayView('changes');
  }
  async function demo(){
    sampleBatch??=await Launch.review(Object.values(await sampleFiles(Launch)));
    return sampleBatch;
  }
  async function samples(regional=false){
    try{
      if(regional){
        download('redirectmap-country-sample.zip',Delivery.zip(await countrySample(Launch)));
        notify('Country sample downloaded.');
        return;
      }
      const data=await sampleFiles(Launch);
      download('redirectmap-sample.zip',Delivery.zip(data));
      notify('Sample files downloaded.');
    }catch(e){showError(e);}
  }
  by('samples').onclick=()=>samples(country());
  by('export').onclick=()=>{
    const pair=comparing()?comparison:null,current=audit;
    const regional=country();
    const content=popup(regional?'Export country checks':pair?'Export changes':'Export review');
    const total=pair?pair.rows.length:current.counts.All;
    content.append(text('All '+total+' routes are included, even when the list is filtered. Only fictional records are exported.'),
      text('The report compares sample files only. It does not check a live store or approve a release.','rule'));
    let busy=false;
    const save=async privateReport=>{
      if(busy)return;
      busy=true;
      const active=++loading;
      try{
        const blob=regional?await Country.pack(Launch,Delivery,current,privateReport):
          pair?await Retest.pack(Launch,Delivery,pair,privateReport):await Delivery.pack(Launch,current,privateReport);
        if(loading!==active||!dialog.open)return;
        download('sample-'+(regional?'redirectmap-country-':pair?'redirectmap-retest-':'redirectmap-')+(privateReport?'working-copy.zip':'summary.zip'),blob);
        dialog.close();
      }catch(e){showError(e);}finally{busy=false;}
    };
    content.append(el('h3','','Working copy'),text(regional?'Includes country.csv, client instructions, paths and full results from all three tests. Keep it private.':pair?'Includes the comparison CSV, paths, release details and full evidence for both reviews. Keep it private.':'Includes paths, release details, the CSV review and full evidence. Keep it private.'),
      button('Save working copy','main',()=>save(true)),
      el('h3','','Summary without paths'),text(pair?'Includes change categories, record numbers, outcomes, line references and fingerprints from both reviews. Excludes paths, markets, release details and times.':'Includes record numbers, outcomes, line references and file fingerprints. Use it with someone who has the same exports.'),
      button('Save summary','',()=>save(false)));
  };
  function countryDialog(){
    const first=country()?audit.runs[0]:comparison?.before||audit;
    const content=popup('Country checks');
    const run=async work=>{
      const ticket=++loading;
      const active=()=>ticket===loading&&dialog.open;
      hideError();
      try{await work(active);}
      catch(e){
        if(active()){
          showError(new Error(e.message+' No new country checks were loaded.'));
          by('error').scrollIntoView({block:'nearest'});
        }
      }
    };
    const finish=async(active,buyer,runs)=>{
      const report=await Country.check(Launch,Retest,buyer,runs);
      if(active()){
        display(report);
        dialog.close();
        by('review-title').focus({preventScroll:true});
        by('review-title').scrollIntoView({block:'start'});
      }
    };
    const sample=el('div','sample-retest');
    sample.append(text('Compare five sample links with the client’s instructions. See which redirects passed both retests and whether the pages meant to stay in place still work.'),
      button('Try country sample','main',()=>run(async active=>{
        const files=await countrySample(Launch);
        const runs=[];
        for(const prefix of ['before','first','second']){
          runs.push(await Country.capture(Launch,Object.keys(files).filter(k=>k.startsWith(prefix+'-')).map(k=>files[k])));
        }
        await finish(active,files['buyer-review.csv'],runs);
      })),
      button('Download country sample','text',()=>run(async active=>{
        const files=await countrySample(Launch);
        if(active())download('redirectmap-country-sample.zip',Delivery.zip(files));
      })));
    content.append(sample);
  }
  function retestDialog(){
    if(country())return countryDialog();
    const first=comparison?.before||audit;
    const content=popup('Compare retest');
    content.append(button('Country checks','text',countryDialog),text('Compare two retests with the client’s instructions for each market.','tip'));
    const run=async work=>{
      const ticket=++loading;
      const active=()=>ticket===loading&&dialog.open;
      hideError();
      try{await work(active);}
      catch(e){
        if(active())showError(new Error(e.message+' No new comparison was loaded.'));
      }
    };
    const compareNow=()=>run(async active=>{
      const buffers=Object.values(await sampleFiles(Launch,true));
      const second=await Launch.review(buffers);
      if(!active())return;
      const pair=Retest.compare(first,second);
      if(!pair.accept)throw Error(Retest.errors[pair.rejectReason]);
      displayComparison(pair);dialog.close();
      notify('Sample retest loaded');
    });
    {
      const sample=el('div','sample-retest');
      sample.append(text('Compare the original results with a second test to see what was fixed and what broke.'),
        button('Try sample retest','main',compareNow),
        button('Download sample retest','text',()=>run(async active=>{
          const files=await sampleFiles(Launch,true);
          if(active())download('redirectmap-sample-retest.zip',Delivery.zip(files));
        })));
      content.append(sample);
    }
  }
  by('country-demo').onclick=countryDialog;
  by('compare').onclick=retestDialog;
  by('load').onclick=()=>{
    loading++;
    demo().then(d=>{display(d);notify('Demo reset');}).catch(showError);
  };
  demo().then(display).catch(showError);
})();
