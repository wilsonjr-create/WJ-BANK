import {decimalMinor} from "./statement-model";
import {safeCsv,cell,zip} from "./statement-export";
import type {SpendingPageData} from "./spending-model";
const columns=["simulation","recorded_at_utc","category","amount_eur","counterpart_reference","saved_contact","journal_id"];
function records(p:SpendingPageData){
 if(p.offset!==0||p.totalCount>1000||p.rows.length!==p.totalCount)throw Error("INCOMPLETE_EXPORT");
 return p.rows.map(r=>["true",new Date(r.recordedAt).toISOString(),r.category,decimalMinor(r.amountMinor),r.counterpartRef,r.contactLabel??"",r.journalId]);
}
export function spendingCsv(p:SpendingPageData){return [columns.join(","),...records(p).map(row=>row.map((v,i)=>i===3?v:safeCsv(v)).join(","))].join("\r\n")+"\r\n";}
export function spendingXlsx(p:SpendingPageData){
 const declaration='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
 const sheet=(rows:string[][])=>declaration+'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'+rows.map((r,i)=>'<row r="'+(i+1)+'">'+r.map((v,j)=>cell(v,j,i+1)).join("")+'</row>').join("")+'</sheetData></worksheet>';
 const data=records(p);
 const summary=[["SIMULATION / NO REAL MONEY","true"],["month",p.month],["as_of",p.asOf],["classified_expenses_eur",decimalMinor(p.spentMinor)],["unclassified_transfers_eur",decimalMinor(p.unclassifiedMinor)],["excluded_transfers_eur",decimalMinor(p.excludedMinor)],["filtered_amount_eur",decimalMinor(p.filteredMinor)],["category","spent_eur","budget_eur"],...p.categories.map(c=>[c.category,decimalMinor(c.spentMinor),decimalMinor(c.budgetMinor)])];
 return zip({
 "[Content_Types].xml":declaration+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
 "_rels/.rels":declaration+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
 "xl/workbook.xml":declaration+'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="History" sheetId="1" r:id="rId1"/><sheet name="Spending summary" sheetId="2" r:id="rId2"/></sheets></workbook>',
 "xl/_rels/workbook.xml.rels":declaration+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>',
 "xl/worksheets/sheet1.xml":sheet([columns,...data]),"xl/worksheets/sheet2.xml":sheet(summary)
 });
}
const bytes=(s:string)=>new TextEncoder().encode(s);
const escape=(s:string)=>s.replace(/[^\x20-\x7e]/g,"?").replace(/[\\()]/g,"\\$&");
export function spendingPdf(p:SpendingPageData){
 const data=records(p);
 const text=(v:string,size:number,x:number,y:number)=>"BT /F1 "+size+" Tf "+x+" "+y+" Td ("+escape(v)+") Tj ET\n";
 const pages:string[]=[];
 let summary=text("Monthly spending | "+p.month.slice(0,7),18,42,690)+text("As of "+new Date(p.asOf).toISOString(),10,42,665)+text("Classified expenses: EUR "+decimalMinor(p.spentMinor),13,42,636)+text("Unclassified transfers: EUR "+decimalMinor(p.unclassifiedMinor),11,42,612)+text("Excluded transfers: EUR "+decimalMinor(p.excludedMinor),11,42,592)+text("Filtered history: "+p.totalCount+" records / EUR "+decimalMinor(p.filteredMinor),11,42,572);
 summary+=text("CATEGORY",10,42,532)+text("SPENT / EUR",10,265,532)+text("BUDGET / EUR",10,430,532);
 p.categories.forEach((c,i)=>{const y=506-i*29;summary+=text(c.category,12,42,y)+text(decimalMinor(c.spentMinor),12,265,y)+text(decimalMinor(c.budgetMinor),12,430,y);});
 summary+=text("Only transfers explicitly categorised by the user count as expenses.",10,42,194)+text("No deposits into savings pockets or local card simulations are included.",10,42,178);
 pages.push(summary);
 for(let i=0;i<data.length;i+=20){
  let content=text("Filtered movement history",18,42,690);
  for(const [j,row] of data.slice(i,i+20).entries()){
   const y=654-j*30;
   content+=text(row[1].slice(0,10)+"  "+row[2]+"  EUR "+row[3],11,42,y)+text(row[4]+"  |  "+row[6],8,42,y-13);
  }pages.push(content);
 }
 const objects:string[]=["<< /Type /Catalog /Pages 2 0 R >>","", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"],kids:string[]=[];
 pages.forEach((page,i)=>{
  const pageId=objects.length+1,streamId=pageId+1;kids.push(pageId+" 0 R");
  const content="0.06 0.10 0.14 rg 0 728 595 114 re f\n1 1 1 rg\n"+text("WJ BANK",26,42,780)+text("SIMULATION / NO REAL MONEY",11,42,748)+"0.1 0.15 0.19 rg\n"+page+text("Page "+(i+1)+" / "+pages.length,10,42,32);
  objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents "+streamId+" 0 R >>","<< /Length "+bytes(content).length+" >>\nstream\n"+content+"endstream");
 });
 objects[1]="<< /Type /Pages /Kids ["+kids.join(" ")+"] /Count "+pages.length+" >>";
 let out="%PDF-1.4\n";const offsets=[0];objects.forEach((o,i)=>{offsets.push(bytes(out).length);out+=(i+1)+" 0 obj\n"+o+"\nendobj\n";});
 const xref=bytes(out).length;out+="xref\n0 "+offsets.length+"\n0000000000 65535 f \n"+offsets.slice(1).map(n=>String(n).padStart(10,"0")+" 00000 n \n").join("")+"trailer\n<< /Size "+offsets.length+" /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n";
 return bytes(out);
}
