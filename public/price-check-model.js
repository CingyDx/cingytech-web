export const LIMIT = 512 * 1024;
const skuPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const amount = /^[0-9]{1,9}(?:\.[0-9]{1,2})?$/;
const enums = {unit:['ea','pack','kg'],tax:['gross','net'],currency:['PLN','EUR','CZK']};
export function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || s.startsWith('0000')) return false;
  const d = new Date(s+'T00:00:00Z');
  return !Number.isNaN(+d) && d.toISOString().slice(0,10) === s;
}
export function readXml(raw, Parser = globalThis.DOMParser) {
  if (raw.includes('\0') || /<!\s*(DOCTYPE|ENTITY)\b/i.test(raw)) throw Error('XML nesmí obsahovat DTD ani vlastní entity.');
  const enc = raw.match(/^\s*<\?xml[^?]*encoding\s*=\s*["']([^"']+)/i)?.[1];
  if (enc && !/^utf-?8$/i.test(enc)) throw Error('Soubor musí být uložený jako UTF-8.');
  const doc = new Parser().parseFromString(raw, 'application/xml');
  const root = doc.documentElement;
  if (root?.tagName !== 'prices' || root.attributes.length || root.namespaceURI || doc.querySelector('parsererror')) throw Error('Očekáváme jednoduchý XML ceník s kořenem <prices>.');
  const data = new Map();
  for (const [i, node] of Array.from(root.childNodes).filter(n => n.nodeType !== 8 && !(n.nodeType === 3 && !n.textContent.trim())).entries()) {
    if (node.nodeType !== 1 || node.tagName !== 'item' || node.children.length || node.textContent.trim() || node.namespaceURI) throw Error('Pod <prices> očekáváme pouze položky <item>.');
    const row = Object.fromEntries(Array.from(node.attributes, a => [a.name,a.value]));
    if (!skuPattern.test(row.sku || '')) throw Error('Neplatný nebo chybějící kód produktu u položky ' + (i+1) + '.');
    if (!data.has(row.sku)) data.set(row.sku, []);
    data.get(row.sku).push(row);
  }
  return data;
}
export function compare(base, promo, date) {
  if (!validDate(date)) throw Error('Zadejte platné datum kontroly.');
  return [...new Set([...base.keys(), ...promo.keys()])].sort().map(sku => {
    const bs=base.get(sku)||[], ps=promo.get(sku)||[], b=bs[0], p=ps[0];
    const row = {sku, base:bs.length===1 && amount.test(b.price || '') ? b.price : '', promo:ps.length===1 && amount.test(p.price || '') ? p.price : '', currency:bs.length===1 && enums.currency.includes(b.currency) ? b.currency : ''};
    const out=(state, reason, price='')=>({...row,state,reason,price});
    const held=reason=>out('Ručně ověřit',reason);
    if (bs.length>1 || ps.length>1) return held('Kód je v ceníku vícekrát');
    if (!b) return held('Chybí běžná cena');
    for (const [key,label] of [['unit','jednotka'],['tax','režim DPH'],['currency','měna']]) if (!enums[key].includes(b[key]) || (p && b[key]!==p[key])) return held('Nesouhlasí nebo chybí '+label);
    if (!row.base || Number(row.base)<=0 || (p && (!row.promo || Number(row.promo)<=0))) return held('Neplatná cena');
    if (!p) return out('Běžná cena','Bez akce',row.base);
    if (!validDate(p.starts)||!validDate(p.ends)||p.starts>p.ends) return held('Neplatné datum akce');
    if(p.ends<date) return out('Běžná cena','Akce už skončila',row.base);
    if(p.starts>date) return out('Běžná cena','Akce ještě nezačala',row.base);
    if(Number(row.promo)>Number(row.base)) return held('Akční cena je vyšší než běžná');
    return out('Akční cena','Akce platí ke zvolenému dni',row.promo);
  });
}

const csvHeaders=['Kód produktu','Běžná cena','Akční cena','Doporučená cena','Měna','Výsledek','Důvod','Datum kontroly','Zdroj přehledu'];
const csvKeys=['sku','base','promo','price','currency','state','reason'];
export function csvCell(value) {
  let s=String(value??'');
  // Treat every field as potentially untrusted, even if current XML validation limits its values.
  const formula=/^[\s\p{Cf}\p{Cc}]*[=+\-@＝＋－＠]/u.test(s) || /^[\t\r\n]/.test(s);
  s=s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g,' ');
  if(formula) s="'"+s;
  return '"'+s.replaceAll('"','""')+'"';
}
export function reportCsv(rows,date,isDemo=false) {
  if(!validDate(date)) throw Error('Zadejte platné datum kontroly.');
  const source=isDemo?'Smyšlený příklad':'Vlastní soubory';
  const lines=[csvHeaders,...rows.map(row=>[...csvKeys.map(k=>row[k]),date,source])];
  return '\uFEFF'+lines.map(line=>line.map(csvCell).join(';')).join('\r\n')+'\r\n';
}
