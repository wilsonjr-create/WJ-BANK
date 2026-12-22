"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {pathToFileURL}=require("node:url"),{stripTypeScriptTypes}=require("node:module");
const root=path.resolve(__dirname,".."),src=path.join(root,"apps","web","src"),lib=path.join(src,"lib");
const load=file=>import(pathToFileURL(path.join(lib,file)).href);
const scope="11111111-1111-1111-1111-111111111111",other="22222222-2222-2222-2222-222222222222",ref="WJ-SIM-AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA",counterpart="WJ-SIM-BBBBBBBB-BBBB-BBBB-BBBB-BBBBBBBBBBBB";
const id=n=>"00000000-0000-0000-0000-"+String(n).padStart(12,"0");
const item=(n,amountMinor,contactLabel=null)=>({journalId:id(n),operationType:"INTERNAL_TRANSFER",amountMinor,recordedAt:"2026-12-20T12:00:00Z",transferId:id(1000+n),counterpartRef:counterpart,contactLabel});
async function model(){
 const m=await load("statement-model.ts"),{CATALOG}=await load("i18n/catalog.ts"),{LANGUAGES}=await load("i18n/locale.ts");
 assert.equal(m.amountFilter("25,01"),"2501");assert.equal(m.amountFilter("0.01"),"1");assert.equal(m.amountFilter(""),"");
 for(const bad of ["1.001","-1","1e2","999999999999.99","25,01,1"])assert.equal(m.amountFilter(bad),null);
 assert.equal(m.decimalMinor("-9007199254740993123"),"-90071992547409931.23");
 assert.equal(m.currencyMinor("-1","en-GB"),"-€0.01");
 assert.equal(m.currencyMinor("9007199254740993123","en-GB"),"€90,071,992,547,409,931.23");
 assert.deepEqual(m.periodFilters(7,new Date("2027-01-02T02:00:00Z")),{from:"2026-12-27",to:"2027-01-02"});
 const req={...m.emptyFilters(),offset:0,limit:25,asOf:null};
 const page={scopeId:scope,accountRef:ref,asOf:"2026-12-20T13:00:00Z",currency:"EUR",simulated:true,offset:0,limit:25,totalCount:2,balanceMinor:"998000",incomingMinor:"501",outgoingMinor:"2501",netMinor:"-2000",movements:[item(1,"501","=SUM(1,2)"),item(2,"-2501","Família & \"test\"")]};
 assert.deepEqual(m.decodeStatement(page,scope,req),page);
 for(const bad of [{...page,scopeId:other},{...page,totalCount:3},{...page,netMinor:"-2001"},{...page,offset:25},{...page,movements:[page.movements[0],page.movements[0]]},{...page,movements:[{...page.movements[0],recordedAt:"2026-12-21T00:00:00Z"},page.movements[1]]}])assert.throws(()=>m.decodeStatement(bad,scope,req));
 assert.equal(m.groupByDate(page.movements).length,1);assert.equal(m.categoryLabel("INTERNAL_TRANSFER"),"Transferências");
 console.log("PASS | Filtros de centavos exatos, datas UTC, valores grandes, totais e isolamento da resposta");
 const code=fs.readFileSync(path.join(lib,"statement-export.ts"),"utf8").replace('"./statement-model"',JSON.stringify(pathToFileURL(path.join(lib,"statement-model.ts")).href));
 const ex=await import("data:text/javascript;base64,"+Buffer.from(stripTypeScriptTypes(code,{mode:"strip"})).toString("base64"));
 const csv=ex.statementCsv(page),xlsx=ex.statementXlsx(page),pdf=ex.receiptPdf(page.movements[0],ref);
 assert.match(csv,/"'=SUM\(1,2\)"/);assert.match(csv,/-25\.01/);assert.match(csv,/Família & ""test""/);
 assert.equal(Buffer.from(xlsx).readUInt32LE(0),0x04034b50);assert.equal(Buffer.from(xlsx).readUInt32LE(xlsx.length-22),0x06054b50);
 assert(Buffer.from(xlsx).includes(Buffer.from('t="inlineStr"')));assert(!Buffer.from(xlsx).includes(Buffer.from("<f>")));
 const pdfText=Buffer.from(pdf).toString("ascii");assert.match(pdfText,/^%PDF-1\.4/);assert.match(pdfText,/SIMULATION \/ NO REAL MONEY/);
 assert.match(pdfText,/5\.01 EUR/);const xref=Number(pdfText.match(/startxref\n(\d+)/)[1]);assert.equal(pdfText.slice(xref,xref+4),"xref");
 const entries=pdfText.slice(xref).split("\n").slice(3,8);entries.forEach((line,i)=>assert.equal(pdfText.slice(Number(line.slice(0,10)),Number(line.slice(0,10))+7),(i+1)+" 0 obj"));
 assert.throws(()=>ex.statementCsv({...page,totalCount:1001}));assert.throws(()=>ex.statementXlsx({...page,totalCount:3}));
 if(process.env.WJBANK_FORMAT_TEST_DIR){fs.writeFileSync(path.join(process.env.WJBANK_FORMAT_TEST_DIR,"statement.xlsx"),xlsx);fs.writeFileSync(path.join(process.env.WJBANK_FORMAT_TEST_DIR,"receipt.pdf"),pdf);}
 console.log("PASS | CSV seguro, XLSX OOXML sem formulas, PDF com xref valido e exportacao parcial rejeitada");
 const component=file=>fs.readFileSync(path.join(src,"components","dashboard",file),"utf8");
 const ui=component("statement-page.tsx"),section=component("dashboard-section.tsx"),bff=fs.readFileSync(path.join(src,"app","api","banking","[...path]","route.ts"),"utf8");
 assert.match(section,/case "statement":return <StatementPage\/>/);
 assert.match(ui,/postBanking\("accounts\/primary\/statement\/query",request,undefined,scope\)/);
 assert.match(ui,/if\(!visible\|\|!page\|\|loading\|\|exportLock.current\)return/);
 assert.match(ui,/generation.current!==id/);assert.match(ui,/result.totalCount!==current.totalCount/);
 assert.doesNotMatch(ui,/localStorage|sessionStorage|document.cookie/);assert.match(bff,/identity.scopeId!==expected/);
 for(const key of new Set([...ui.matchAll(/\bt\("([^"]+)"\)/g)].map(x=>x[1]).concat(["Financiamento simulado","Estornos","Transferência enviada","Transferência recebida","Verifique os filtros do extrato.","Reduza os filtros para exportar até 1000 movimentos.","O extrato foi atualizado. Atualize a lista antes de exportar.","Extrato exportado."]))){
  for(const locale of LANGUAGES)assert(CATALOG[key]?.[locale.locale],key+" / "+locale.locale);
 }
 console.log("PASS | Pagina dedicada, privacidade, nove idiomas, BFF e exportacao autenticada");
}
async function main(){
 await model();if(process.argv[2]==="model")return;if(process.argv[2])throw Error("Use model ou sem argumento");
 const base="http://127.0.0.1:3000";
 const res=await fetch(base+"/dashboard/statement",{cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(20000)});assert.equal(res.status,200);const html=await res.text();assert.match(html,/data-wj-view="dashboard-gate"/);assert.doesNotMatch(html,/data-wj-statement-page="true"/);
 const post=await fetch(base+"/api/banking/accounts/primary/statement/query",{method:"POST",headers:{Origin:base,"Content-Type":"application/json","X-WJ-Expected-Scope":scope},body:"{}",cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(20000)});assert.equal(post.status,401);
 console.log("PASS | Extrato e API anonima protegidos sem gravar dados");
}
main().catch(e=>{console.error("STOP | "+e.message);process.exitCode=1;});
