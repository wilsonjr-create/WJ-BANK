"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {pathToFileURL}=require("node:url"),{stripTypeScriptTypes}=require("node:module");
const root=path.resolve(__dirname,".."),src=path.join(root,"apps","web","src"),lib=path.join(src,"lib");
const load=file=>import(pathToFileURL(path.join(lib,file)).href);
const scope="11111111-1111-1111-1111-111111111111",other="22222222-2222-2222-2222-222222222222",id="33333333-3333-3333-3333-333333333333",ref="WJ-SIM-AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA";
const url=file=>JSON.stringify(pathToFileURL(path.join(lib,file)).href);
const moduleURL=code=>"data:text/javascript;base64,"+Buffer.from(stripTypeScriptTypes(code,{mode:"strip"})).toString("base64");
async function model(){
 const m=await load("spending-model.ts");
 const req=m.defaultSpendingRequest(new Date("2027-01-02T00:00:00Z"));
 const r={journalId:id,counterpartRef:ref,contactLabel:"=SUM(1,2)",amountMinor:"8001",recordedAt:"2027-01-02T00:00:00Z",category:"FOOD",version:1};
 const categories=m.CATEGORIES.map(c=>({category:c,spentMinor:c==="FOOD"?"8001":"0",count:c==="FOOD"?1:0,budgetMinor:c==="FOOD"?"10000":"0",budgetVersion:c==="FOOD"?1:0}));
 const p={scopeId:scope,currency:"EUR",simulated:true,asOf:"2027-01-02T01:00:00Z",month:req.month,accountOpen:true,spentMinor:"8001",unclassifiedMinor:"0",excludedMinor:"0",classifiedCount:1,categories,trend:Array.from({length:6},(_,i)=>({month:m.monthShift(req.month,i-5),spentMinor:i===5?"8001":i===4?"5000":"0"})),top:[r],recurring:[{counterpartRef:ref,contactLabel:null,category:"FOOD",count:3,months:2,totalMinor:"13001",lastDay:"2027-01-02"}],offset:0,limit:25,totalCount:1,filteredMinor:"8001",rows:[r]};
 assert.deepEqual(m.decodeSpending(p,scope,req),p);
 for(const bad of [{...p,scopeId:other},{...p,spentMinor:"8000"},{...p,totalCount:2},{...p,filteredMinor:"8000"},{...p,rows:[{...r,amountMinor:"-1"}]},{...p,recurring:[{...p.recurring[0],months:1}]},{...p,top:[{...r,category:"EXCLUDED"}]},{...p,categories:[...categories.slice(1),categories[1]]}])assert.throws(()=>m.decodeSpending(bad,scope,req));
 assert.equal(m.budgetStatus(categories[0]).state,"NEAR");
 assert.equal(m.budgetStatus({...categories[0],spentMinor:"10000"}).state,"LIMIT");
 assert.equal(m.budgetStatus({...categories[0],spentMinor:"7999"}).state,"OK");
 assert.equal(m.budgetStatus({...categories[0],budgetMinor:"0"}).state,"NONE");
 assert.equal(m.expensePercent("8001","10000"),80.01);assert.equal(m.expensePercent("0","0"),0);
 assert.deepEqual(m.comparison(p),{previous:"5000",difference:"3001"});
 assert.equal(m.monthShift("2027-01-01",-1),"2026-12-01");
 console.log("PASS | Centavos exatos, reconciliacao, seis meses UTC, orcamentos e alertas de 80%/100%, escopo e recorrencia");
 const base=moduleURL(fs.readFileSync(path.join(lib,"statement-export.ts"),"utf8").replace('"./statement-model"',url("statement-model.ts")));
 const code=fs.readFileSync(path.join(lib,"spending-export.ts"),"utf8").replace('"./statement-model"',url("statement-model.ts")).replace('"./statement-export"',JSON.stringify(base));
 const ex=await import(moduleURL(code));
 const csv=ex.spendingCsv(p),xlsx=ex.spendingXlsx(p),pdf=ex.spendingPdf(p);
 assert.match(csv,/"'=SUM\(1,2\)"/);assert.match(csv,/80\.01/);
 assert.equal(Buffer.from(xlsx).readUInt32LE(0),0x04034b50);assert.equal(Buffer.from(xlsx).readUInt32LE(xlsx.length-22),0x06054b50);assert(!Buffer.from(xlsx).includes(Buffer.from("<f>")));
 const pdfText=Buffer.from(pdf).toString("ascii");assert.match(pdfText,/^%PDF-1\.4/);assert.match(pdfText,/SIMULATION \/ NO REAL MONEY/);assert.match(pdfText,/\/Count 2/);assert.match(pdfText,/80\.01/);
 const xref=Number(pdfText.match(/startxref\n(\d+)/)[1]);assert.equal(pdfText.slice(xref,xref+4),"xref");
 const count=Number(pdfText.slice(xref).split("\n")[1].split(" ")[1]);for(const [i,line] of pdfText.slice(xref).split("\n").slice(3,3+count-1).entries())assert.equal(pdfText.slice(Number(line.slice(0,10)),Number(line.slice(0,10))+7),(i+1)+" 0 obj");
 for(const fn of [ex.spendingCsv,ex.spendingXlsx,ex.spendingPdf])assert.throws(()=>fn({...p,totalCount:1001}));
 console.log("PASS | CSV seguro, Excel OOXML, PDF com paginas e xref correto; exportacao parcial rejeitada");
 const component=file=>fs.readFileSync(path.join(src,"components","dashboard",file),"utf8");
 const page=component("spending-page.tsx"),section=component("dashboard-section.tsx"),bff=fs.readFileSync(path.join(src,"app","api","banking","[...path]","route.ts"),"utf8");
 assert.match(section,/case "spending":return <SpendingPage\/>/);assert.match(page,/postBanking\("spending\/query",request,undefined,scope\)/);assert.match(page,/postBanking\("spending\/classify"/);assert.match(page,/postBanking\("spending\/budget"/);assert.match(page,/!mounted.current\|\|!visibility.current/);assert.match(bff,/identity.scopeId!==expected/);
 const css=component("spending-page.module.css");
 assert.doesNotMatch(css,/(?:^|[},])\s*\[data-/m);assert.match(css,/\.flag\[data-state=NEAR\]/);
 const {CATALOG}=await load("i18n/catalog.ts"),{LANGUAGES}=await load("i18n/locale.ts");
 for(const k of new Set([...page.matchAll(/\bt\("([^"]+)"\)/g)].map(x=>x[1]).concat(["Alimentação","Transportes","Habitação","Compras","Serviços","Saúde","Educação","Lazer","Outras despesas","Por classificar","Não é despesa","Limite atingido","Perto do limite","Dentro do orçamento","Classificação guardada.","Orçamento guardado.","Relatório exportado.","Verifique os dados da despesa ou orçamento.","Movimento indisponível.","Os dados foram alterados. Atualize antes de tentar novamente."]))){
  for(const language of LANGUAGES)assert(CATALOG[k]?.[language.locale],k+" / "+language.locale);
 }
 console.log("PASS | Rota dedicada, privacidade, CSS Modules local, BFF e nove idiomas");
}
async function main(){
 await model();if(process.argv[2]==="model")return;if(process.argv[2])throw Error("Use model ou sem argumento");
 const base="http://127.0.0.1:3000",req=(url,options={})=>fetch(base+url,{...options,cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(20000)});
 const res=await req("/dashboard/spending");assert.equal(res.status,200,"GET /dashboard/spending retornou "+res.status+"; consulte o terminal Next.js");assert.match(await res.text(),/data-wj-view="dashboard-gate"/);
 for(const action of ["query","classify","budget"]){const r=await req("/api/banking/spending/"+action,{method:"POST",headers:{Origin:base,"Content-Type":"application/json","X-WJ-Expected-Scope":scope},body:"{}"});assert.equal(r.status,401);}
 console.log("PASS | Rota e APIs de despesas protegidas sem gravar dados");
}
main().catch(e=>{console.error("STOP | "+e.message);process.exitCode=1;});
