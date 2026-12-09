import {LIMIT,readXml,compare} from './price-check-model.js';
const $=id=>document.getElementById(id);
const form=$('price-form'), result=$('results'), head=$('summary'), body=$('price-rows');
const sampleBase='<prices><item sku="A-104" unit="ea" tax="gross" currency="CZK" price="499.90"/><item sku="B-208" unit="ea" tax="gross" currency="CZK" price="299.90"/><item sku="C-310" unit="pack" tax="gross" currency="CZK" price="199.00"/></prices>';
const samplePromo='<prices><item sku="A-104" unit="ea" tax="gross" currency="CZK" price="399.90" starts="2026-12-01" ends="2026-12-15"/><item sku="B-208" unit="ea" tax="gross" currency="CZK" price="249.90" starts="2026-11-01" ends="2026-11-30"/><item sku="C-310" unit="ea" tax="gross" currency="CZK" price="149.00" starts="2026-12-01" ends="2026-12-15"/></prices>';
function dateToday(){const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');}
$('as-of').value=dateToday();
function draw(rows,label){
 body.replaceChildren();
 for(const r of rows){
   const tr=document.createElement('tr');
   for(const v of [r.sku,r.base,r.promo,r.price,r.currency,r.state,r.reason]){const cell=document.createElement('td');cell.textContent=v || '—';tr.append(cell);}
   body.append(tr);
 }
 head.textContent=label+': '+rows.length+' položek, '+rows.filter(r=>!r.price).length+' k ruční kontrole.';
 result.hidden=false;
}
const fileText=async f=>{if(!f||f.size>LIMIT) throw Error('Každý z obou souborů musí mít nejvýše 512 kB.');return new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer());};
let request=0;
$('show-demo').addEventListener('click',()=>{++request;$('price-error').textContent='';draw(compare(readXml(sampleBase),readXml(samplePromo),'2026-12-09'),'Příklad se smyšlenými daty k 9. 12. 2026');});
form.addEventListener('submit',async e=>{
 e.preventDefault(); const attempt=++request; result.hidden=true; body.replaceChildren(); head.textContent=''; $('price-error').textContent='';
 try{const [base,promo]=await Promise.all([fileText($('base').files[0]),fileText($('promo').files[0])]);if(attempt===request) draw(compare(readXml(base),readXml(promo),$('as-of').value),'Vlastní soubory');}
 catch(error){if(attempt===request) $('price-error').textContent='Kontrolu se nepodařilo dokončit. '+error.message;}
});


document.getElementById("show-demo").disabled=false;
document.getElementById("check-prices").disabled=false;
