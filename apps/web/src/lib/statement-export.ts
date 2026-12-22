import {decimalMinor,type StatementMovement,type StatementPage} from "./statement-model";
const encoder=new TextEncoder();
const bytes=(s:string)=>encoder.encode(s);
const columns=["simulated","recorded_at_utc","operation_type","amount_eur","currency","journal_id","transfer_id","counterpart_reference","saved_contact"];
const records=(rows:StatementMovement[])=>rows.map(row=>["true",new Date(row.recordedAt).toISOString(),row.operationType,decimalMinor(row.amountMinor),"EUR",row.journalId,row.transferId??"",row.counterpartRef??"",row.contactLabel??""]);
export const safeCsv=(v:string)=>'"'+(/^[\s\u0000-\u001f]*[=+\-@]/u.test(v)||/^[\t\r\n]/.test(v)?"'"+v:v).replace(/"/g,'""')+'"';
function full(page:StatementPage){if(page.offset!==0||page.totalCount>1000||page.movements.length!==page.totalCount)throw Error("INCOMPLETE_EXPORT");}
export function statementCsv(page:StatementPage):string{
 full(page);
 return [columns.join(","),...records(page.movements).map(row=>row.map((v,i)=>i===3?v:safeCsv(v)).join(","))].join("\r\n")+"\r\n";
}
const xml=(s:string)=>s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,"�").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&apos;");
const declaration='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
export const cell=(v:string,index:number,row:number,numeric=false)=>numeric?'<c r="'+String.fromCharCode(65+index)+row+'"><v>'+v+'</v></c>':'<c r="'+String.fromCharCode(65+index)+row+'" t="inlineStr"><is><t xml:space="preserve">'+xml(v)+'</t></is></c>';
const crcTable=Uint32Array.from({length:256},(_,n)=>{let c=n;for(let i=0;i<8;i++)c=(c&1)?(0xedb88320^(c>>>1)):c>>>1;return c>>>0;});
function crc32(data:Uint8Array){let crc=0xffffffff;for(const b of data)crc=crcTable[(crc^b)&255]^(crc>>>8);return (crc^0xffffffff)>>>0;}
function concat(parts:Uint8Array[]){const out=new Uint8Array(parts.reduce((sum,p)=>sum+p.length,0));let off=0;for(const p of parts){out.set(p,off);off+=p.length;}return out;}
function header(length:number){const data=new Uint8Array(length),view=new DataView(data.buffer);return {data,u16:(off:number,v:number)=>view.setUint16(off,v,true),u32:(off:number,v:number)=>view.setUint32(off,v,true)};}
// Small deterministic ZIP32, STORE only; no external dependency or formulas.
export function zip(files:Record<string,string>){
 const local:Uint8Array[]=[],central:Uint8Array[]=[];let offset=0;
 for(const [name,content] of Object.entries(files)){
  const n=bytes(name),data=bytes(content),crc=crc32(data);
  const h=header(30);h.u32(0,0x04034b50);h.u16(4,20);h.u16(6,0x800);h.u16(12,33);h.u32(14,crc);h.u32(18,data.length);h.u32(22,data.length);h.u16(26,n.length);
  const c=header(46);c.u32(0,0x02014b50);c.u16(4,20);c.u16(6,20);c.u16(8,0x800);c.u16(14,33);c.u32(16,crc);c.u32(20,data.length);c.u32(24,data.length);c.u16(28,n.length);c.u32(42,offset);
  local.push(h.data,n,data);central.push(c.data,n);offset+=h.data.length+n.length+data.length;
 }
 const directory=concat(central),end=header(22),count=Object.keys(files).length;
 end.u32(0,0x06054b50);end.u16(8,count);end.u16(10,count);end.u32(12,directory.length);end.u32(16,offset);
 return concat([...local,directory,end.data]);
}
export function statementXlsx(page:StatementPage):Uint8Array{
 full(page);
 const rows=[columns,...records(page.movements)].map((row,i)=>'<row r="'+(i+1)+'">'+row.map((v,j)=>cell(v,j,i+1,i>0&&j===3&&v.replace(/[^0-9]/g,"").length<=15)).join("")+'</row>').join("");
 const summary=[["SIMULATION / NO REAL MONEY","true"],["as_of_utc",page.asOf],["account_reference",page.accountRef],["balance_eur",decimalMinor(page.balanceMinor)],["matching_incoming_eur",decimalMinor(page.incomingMinor)],["matching_outgoing_eur",decimalMinor(page.outgoingMinor)],["matching_net_eur",decimalMinor(page.netMinor)],["matching_count",String(page.totalCount)]].map((row,i)=>'<row r="'+(i+1)+'">'+row.map((v,j)=>cell(v,j,i+1)).join("")+'</row>').join("");
 const sheet=(data:string)=>declaration+'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'+data+'</sheetData></worksheet>';
 return zip({
 "[Content_Types].xml":declaration+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
 "_rels/.rels":declaration+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
 "xl/workbook.xml":declaration+'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Statement" sheetId="1" r:id="rId1"/><sheet name="Summary" sheetId="2" r:id="rId2"/></sheets></workbook>',
 "xl/_rels/workbook.xml.rels":declaration+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>',
 "xl/worksheets/sheet1.xml":sheet(rows),"xl/worksheets/sheet2.xml":sheet(summary)
 });
}
const pdfEscape=(s:string)=>s.replace(/[^\x20-\x7e]/g,"?").replace(/[\\()]/g,"\\$&");
// ASCII text with PDF xref offsets computed from actual bytes. English intentionally
// used for portable receipts; no fonts or assets from external services.
export function receiptPdf(row:StatementMovement,accountRef:string):Uint8Array{
 const fields=[["Operation",row.operationType],["Date / UTC",new Date(row.recordedAt).toISOString()],["Amount / EUR",decimalMinor(row.amountMinor)+" EUR"],["Account",accountRef],["Journal",row.journalId],["Transfer",row.transferId??"Not applicable"],["Counterparty",row.counterpartRef??"Not applicable"]];
 const line=(s:string,size:number,x:number,y:number)=>"BT /F1 "+size+" Tf "+x+" "+y+" Td ("+pdfEscape(s)+") Tj ET\n";
 let content="0.06 0.10 0.14 rg 0 710 595 132 re f\n1 1 1 rg\n"+line("WJ BANK",26,42,780)+line("Transaction receipt",16,42,750)+line("SIMULATION / NO REAL MONEY",11,42,724)+"0.1 0.15 0.19 rg\n";
 fields.forEach(([key,value],index)=>{const y=674-index*59;content+=line(key,10,42,y)+line(value,12,42,y-19);});
 content+=line("This document is a simulated ledger record, not a real bank receipt.",10,42,178);
 const objects=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [3 0 R] /Count 1 >>","<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>","<< /Length "+bytes(content).length+" >>\nstream\n"+content+"endstream"];
 let out="%PDF-1.4\n";const offsets=[0];objects.forEach((obj,i)=>{offsets.push(bytes(out).length);out+=(i+1)+" 0 obj\n"+obj+"\nendobj\n";});
 const xref=bytes(out).length;out+="xref\n0 "+offsets.length+"\n0000000000 65535 f \n"+offsets.slice(1).map(n=>String(n).padStart(10,"0")+" 00000 n \n").join("")+"trailer\n<< /Size "+offsets.length+" /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n";
 return bytes(out);
}
