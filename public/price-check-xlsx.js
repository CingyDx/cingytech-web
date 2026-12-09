import {validDate} from './price-check-model.js';

// Minimal, stored (uncompressed) ZIP for a static, browser-local XLSX. No external resources.
const utf8=new TextEncoder();
const xmlDecl='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const mimens='http://schemas.openxmlformats.org/package/2006/content-types';
const relNs='http://schemas.openxmlformats.org/package/2006/relationships';
const docNs='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const sheetNs='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const headers=['Kód produktu','Běžná cena','Akční cena','Doporučená cena','Měna','Výsledek','Důvod','Datum kontroly','Zdroj přehledu'];
const numeric=/^\d{1,9}(?:\.\d{1,2})?$/;
const forbiddenXml=/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;
const special={ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;' };
function asXml(s){return String(s??'').replace(forbiddenXml,'').replace(/[&<>"']/g,c=>special[c]);}
function textCell(ref,s){return '<c r="'+ref+'" t="inlineStr"><is><t xml:space="preserve">'+asXml(s)+'</t></is></c>';}
function numberCell(ref,value){
  const s=String(value??'');
  return numeric.test(s) ? '<c r="'+ref+'"><v>'+s+'</v></c>' : '<c r="'+ref+'"/>';
}
const crcTable=Uint32Array.from({length:256},(_,i)=>{
  let n=i;
  for(let k=0;k<8;k++) n=(n&1)?(0xedb88320^(n>>>1)):(n>>>1);
  return n>>>0;
});
function crc32(bytes){let crc=0xffffffff;for(const byte of bytes)crc=(crc>>>8)^crcTable[(crc^byte)&255];return (crc^0xffffffff)>>>0;}
function block(size,write){
  const a=new Uint8Array(size);
  const d=new DataView(a.buffer);
  write((at,value)=>d.setUint16(at,value,true),(at,value)=>d.setUint32(at,value,true));
  return a;
}
function storedZip(files){
  const local=[], central=[];
  let offset=0, size=0;
  for(const [name,xml] of files) {
    const n=utf8.encode(name), data=utf8.encode(xmlDecl+xml);
    const crc=crc32(data);
    const l=block(30,(s,w)=>{w(0,0x04034b50);s(4,20);s(6,0x0800);s(12,33);w(14,crc);w(18,data.length);w(22,data.length);s(26,n.length);});
    const c=block(46,(s,w)=>{w(0,0x02014b50);s(4,20);s(6,20);s(8,0x0800);s(14,33);w(16,crc);w(20,data.length);w(24,data.length);s(28,n.length);w(42,offset);});
    local.push(l,n,data); central.push(c,n);
    offset+=l.length+n.length+data.length;size+=c.length+n.length;
  }
  const end=block(22,(s,w)=>{w(0,0x06054b50);s(8,files.length);s(10,files.length);w(12,size);w(16,offset);});
  const out=new Uint8Array(offset+size+end.length);
  let i=0;
  for(const bytes of [...local,...central,end]) {out.set(bytes,i);i+=bytes.length;}
  return out;
}
export function reportXlsx(rows,date,isDemo=false){
  if(!validDate(date)) throw Error('Zadejte platné datum kontroly.');
  const source=isDemo?'Smyšlený příklad':'Vlastní soubory';
  const table=['<row r="1">'+headers.map((value,i)=>textCell(String.fromCharCode(65+i)+'1',value)).join('')+'</row>'];
  rows.forEach((v,i)=>{
    const row=i+2;
    const c=(letter)=>letter+row;
    const cells=[textCell(c('A'),v.sku),numberCell(c('B'),v.base),numberCell(c('C'),v.promo),numberCell(c('D'),v.price),textCell(c('E'),v.currency),textCell(c('F'),v.state),textCell(c('G'),v.reason),textCell(c('H'),date),textCell(c('I'),source)];
    table.push('<row r="'+row+'">'+cells.join('')+'</row>');
  });
  const worksheet='<worksheet xmlns="'+sheetNs+'"><dimension ref="A1:I'+(rows.length+1)+'"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="1" width="18" customWidth="1"/><col min="2" max="4" width="19" customWidth="1"/><col min="5" max="5" width="9" customWidth="1"/><col min="6" max="6" width="20" customWidth="1"/><col min="7" max="7" width="39" customWidth="1"/><col min="8" max="9" width="20" customWidth="1"/></cols><sheetData>'+table.join('')+'</sheetData><autoFilter ref="A1:I'+(rows.length+1)+'"/></worksheet>';
  return storedZip([
    ['[Content_Types].xml','<Types xmlns="'+mimens+'"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'],
    ['_rels/.rels','<Relationships xmlns="'+relNs+'"><Relationship Id="rId1" Type="'+docNs+'/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml','<workbook xmlns="'+sheetNs+'" xmlns:r="'+docNs+'"><bookViews><workbookView/></bookViews><sheets><sheet name="Přehled cen" sheetId="1" r:id="rId1"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels','<Relationships xmlns="'+relNs+'"><Relationship Id="rId1" Type="'+docNs+'/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'],
    ['xl/worksheets/sheet1.xml',worksheet],
  ]);
}
