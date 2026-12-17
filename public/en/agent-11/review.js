/* RedirectMap Launch Review. A separate, offline consumer of operator exports.
 * Only compares supplied paths, responses, times and selected rule. It never
 * fetches a URL, approves a release or changes the RedirectMap r2 ledger. */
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
    first_conflict:['Check','Conflicting first responses','Records for the same time disagree on the first response. Keep all records. Ask your team to reconcile the original logs. Leave this route open until resolved.'],
    mixed:['Check','Mixed traces','Check repeated steps against the original logs. Review measurements from different times in separate batches.'],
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
    const starts=new Map();
    for(const hop of hops){
      if(hop.step!==0||hop.url!==source)continue;
      const prior=starts.get(hop.observed_at);
      if(prior&&(prior.status!==hop.status||(prior.location&&hop.location&&prior.location!==hop.location)))return 'first_conflict';
      if(!prior||hop.location)starts.set(hop.observed_at,hop);
    }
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
    return destinationRule(hops,source,target,market,scope);
  }
  // Also used for a single direct observation without a release or inventory.
  function destinationRule(hops,source,target,market,scope){
    const start=hops[0],end=hops[hops.length-1];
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
  function one({source,target,actual,first,last,policy}){
    for(const [name,value] of [['Original path',source],['Approved destination',target],['Observed destination',actual]]){
      assert(!/[\u202a-\u202e\u2066-\u2069]/u.test(value),name+' contains a direction control.');
      path(value,name);
    }
    const a=status(first,'Redirect status'),b=status(last,'Destination status');
    assert([301,302,303,307,308].includes(a),'Choose the redirect response.');
    assert(policy==='301'||policy==='permanent','Choose an approved redirect rule.');
    const hops=[{url:source,status:a,location:actual},{url:actual,status:b,location:null}];
    const outcome=target===source?'self':b===429?'rate':b>=500?'server':
      [401,403].includes(b)?'restricted':actual===source?'cycle':
      b>=300&&b<400?'incomplete':destinationRule(hops,source,target,'ALL',{policy});
    const [group,label,baseAction]=codes[outcome];
    const action=outcome==='match'?'The supplied path and codes meet the selected rule. Confirm the page shows the intended product.':
      outcome==='incomplete'?'The next response is also a 3xx. Check the full sequence with dated CSV files.':baseAction;
    return {market:'ALL',source,target,hops,outcome,group,label,action};
  }
  return {one,review,scopeFile,template,csv,hash,headers,maxBytes,version:VERSION};
})();
if(typeof module!=='undefined')module.exports=Launch;
