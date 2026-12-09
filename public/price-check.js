import {LIMIT,readXml,compare,validDate} from './price-check-model.js';
import {reportXlsx} from './price-check-xlsx.js';

const $=id=>document.getElementById(id);
const form=$('price-form'), result=$('report'), body=$('price-rows'), reportButton=$('download-report'), demoButton=$('show-demo');
const dateField=$('as-of'), baseInput=$('base'), promoInput=$('promo'), errorBox=$('price-error');
const sampleBase='<prices><item sku="A-104" unit="ea" tax="gross" currency="CZK" price="499.90"/><item sku="B-208" unit="ea" tax="gross" currency="CZK" price="299.90"/><item sku="C-310" unit="pack" tax="gross" currency="CZK" price="199.00"/></prices>';
const samplePromo='<prices><item sku="A-104" unit="ea" tax="gross" currency="CZK" price="399.90" starts="2026-12-01" ends="2026-12-15"/><item sku="B-208" unit="ea" tax="gross" currency="CZK" price="249.90" starts="2026-11-01" ends="2026-11-30"/><item sku="C-310" unit="ea" tax="gross" currency="CZK" price="149.00" starts="2026-12-01" ends="2026-12-15"/></prices>';
const displayDate=d=>d.split('-').reverse().map(x=>String(Number(x))).join('. ');
function dateToday(){const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');}

let request=0, displayed=null;
const counts=new Intl.PluralRules('cs');
function counted(n, labels){return n+' '+labels[counts.select(n)];}
function clear(){
  result.hidden=true; body.replaceChildren(); displayed=null; reportButton.disabled=true; $('summary').textContent='';
  errorBox.textContent='';
  for(const field of [baseInput,promoInput,dateField]) field.removeAttribute('aria-invalid');
}
function draw(rows,label,date,isDemo) {
  const frag=document.createDocumentFragment();
  for(const r of rows){
    const tr=document.createElement('tr');
    const values=[r.sku,r.base,r.promo,r.price,r.currency,r.state,r.reason];
    for(const [idx,v] of values.entries()) {
      const cell=document.createElement(idx===0?'th':'td');
      if(idx===0) cell.scope='row';
      if(idx===3 && v) cell.className='emphasis';
      cell.textContent=v || '—';
      tr.append(cell);
    }
    frag.append(tr);
  }
  body.replaceChildren(frag);
  const items=counted(rows.length,{one:'položka',few:'položky',other:'položek'});
  $('summary').textContent=label+' k '+displayDate(date)+': '+items+', k ruční kontrole: '+rows.filter(r=>!r.price).length+'.';
  displayed={rows,date,isDemo};
  reportButton.disabled=!rows.length;
  result.hidden=false;
  $('results-heading').focus();
}
function problem(field,message) {const error=new Error(message); error.field=field; return error;}
async function fileRows(field,label) {
  const file=field.files[0];
  if(!file) throw problem(field,'Vyberte soubor: '+label+'.');
  if(!file.size) throw problem(field,'Soubor „'+label+'“ je prázdný.');
  if(file.size>LIMIT) throw problem(field,'Soubor „'+label+'“ má víc než 512 KiB. Zkuste menší export.');
  let contents;
  try { contents=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()); }
  catch{ throw problem(field,'Soubor „'+label+'“ se nepodařilo načíst jako UTF-8. Vyexportujte ho znovu jako XML v UTF-8.'); }
  try {
    const rows=readXml(contents);
    if(field===baseInput&&!rows.size) throw Error('Neobsahuje žádné položky.');
    return rows;
  } catch(error) { throw problem(field,'Soubor „'+label+'“: '+error.message+' Zkontrolujte formát níže.'); }
}
for(const field of [baseInput,promoInput,dateField]) field.addEventListener('change',()=>{++request;clear();});
demoButton.addEventListener('click',()=>{
  ++request;clear();const date='2026-12-09';
  draw(compare(readXml(sampleBase),readXml(samplePromo),date),'Příklad se smyšlenými daty',date,true);
});
form.addEventListener('submit',async e=>{
  e.preventDefault();
  const attempt=++request;clear();
  try{
    if(!baseInput.files.length) throw problem(baseInput,'Vyberte XML soubor s běžnými cenami.');
    if(!promoInput.files.length) throw problem(promoInput,'Vyberte XML soubor s akčními cenami.');
    const date=dateField.value;
    if(!validDate(date)) throw problem(dateField,'Zadejte platné datum, ke kterému ceník kontrolujete.');
    const [base,promo]=await Promise.all([fileRows(baseInput,'běžné ceny'),fileRows(promoInput,'akční ceny')]);
    if(attempt===request) draw(compare(base,promo,date),'Výsledek z vlastních souborů',date,false);
  } catch(error) {
    if(attempt!==request) return;
    errorBox.textContent=error.message;
    if(error.field){error.field.setAttribute('aria-invalid','true');error.field.setAttribute('aria-errormessage','price-error');error.field.focus();}
  }
});
reportButton.addEventListener('click',()=>{
  if(!displayed?.rows.length) return;
  const {rows,date,isDemo}=displayed;
  const url=URL.createObjectURL(new Blob([reportXlsx(rows,date,isDemo)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
  const link=document.createElement('a');
  link.href=url;
  link.download=(isDemo?'ukazka-cen-':'prehled-cen-')+date+'.xlsx';
  document.body.append(link); link.click(); link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30_000);
});
dateField.value=dateToday();
demoButton.disabled=false;
$('check-prices').disabled=false;
