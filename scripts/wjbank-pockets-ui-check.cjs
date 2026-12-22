"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {pathToFileURL}=require("node:url");
const root=path.resolve(__dirname,".."),src=path.join(root,"apps","web","src"),lib=path.join(src,"lib");
const load=file=>import(pathToFileURL(path.join(lib,file)).href);
const scope="11111111-1111-1111-1111-111111111111",other="22222222-2222-2222-2222-222222222222",id="33333333-3333-3333-3333-333333333333",key="44444444-4444-4444-4444-444444444444",journal="55555555-5555-5555-5555-555555555555",movement="66666666-6666-6666-6666-666666666666";
async function model(){
 const m=await load("pocket-model.ts");
 assert.equal(m.pocketMinor("25,01"),"2501");assert.equal(m.pocketMinor("٠٫٠١"),"1");assert.equal(m.pocketMinor("1000000"),"100000000");
 for(const bad of ["0","-1","1e2","1.001","1000000.01",""])assert.equal(m.pocketMinor(bad),null);
 assert(m.validPocketName("Família"));assert(!m.validPocketName("a\u202eb"));assert(!m.validPocketName("x".repeat(65)));
 assert.equal(m.nextUtcDay(new Date("2026-12-31T22:00:00Z")),"2027-01-01");
 assert.equal(m.pocketProgress("2500","10000"),25);assert.equal(m.pocketProgress("20000","10000"),100);
 const pocket={id,name:"Travel",icon:"TRAVEL",targetMinor:"10000",savedMinor:"2000",version:1,archived:false,autoFrequency:null,autoMinor:null,nextDue:null,lastRun:null,lastResult:null};
 const data={scopeId:scope,currency:"EUR",simulated:true,availableMinor:"998000",reservedMinor:"2000",pockets:[pocket]};
 assert.deepEqual(m.decodePockets(data,scope),data);
 for(const bad of [{...data,scopeId:other},{...data,reservedMinor:"2001"},{...data,pockets:[pocket,pocket]},{...data,pockets:[{...pocket,archived:true}]},{...data,pockets:[{...pocket,autoFrequency:"DAILY",autoMinor:"100",nextDue:"2026-02-30"}]}])assert.throws(()=>m.decodePockets(bad,scope));
 assert.equal(m.pocketMoveError(data,pocket,"DEPOSIT","998001"),"Saldo insuficiente.");assert.equal(m.pocketMoveError(data,pocket,"WITHDRAW","2001"),"Saldo reservado insuficiente.");assert.equal(m.pocketMoveError(data,pocket,"WITHDRAW","2000"),"");
 console.log("PASS | Centavos exatos, metas, progresso, saldo reservado reconciliado e escopos");
 const op={id,key,direction:"DEPOSIT",amountMinor:"2501"};
 const receipt={scopeId:scope,pocketId:id,key,direction:"DEPOSIT",amountMinor:"2501",movementId:movement,journalId:journal,replayed:true,simulated:true};
 assert.deepEqual(m.decodePocketReceipt(receipt,scope,op),receipt);
 assert.throws(()=>m.decodePocketReceipt({...receipt,amountMinor:"2500"},scope,op));assert.throws(()=>m.decodePocketReceipt(receipt,other,op));
 const history={scopeId:scope,pocketId:id,totalCount:1,movements:[{id:movement,journalId:journal,direction:"DEPOSIT",source:"AUTO",amountMinor:"2501",recordedAt:"2026-12-20T12:00:00Z"}],simulated:true};
 assert.deepEqual(m.decodePocketHistory(history,scope,id),history);
 assert.throws(()=>m.decodePocketHistory({...history,movements:[{...history.movements[0],direction:"WITHDRAW"}]},scope,id));
 const dataStore=new Map(),storage={getItem:k=>dataStore.get(k)??null,setItem:(k,v)=>dataStore.set(k,v),removeItem:k=>dataStore.delete(k)};
 const store=m.createPocketPendingStore(()=>storage);store.save(scope,op);store.save(scope,op);assert.deepEqual(store.read(scope),op);assert.equal(store.read(other),null);
 assert.throws(()=>store.save(scope,{...op,amountMinor:"1"}));store.clear(scope,{...op,amountMinor:"1"});assert.deepEqual(store.read(scope),op);
 const reload=m.createPocketPendingStore(()=>storage);assert.deepEqual(reload.read(scope),op);reload.clear(scope,op);assert.equal(store.read(scope),null);
 assert.throws(()=>m.createPocketPendingStore(()=>null).save(scope,op));
 console.log("PASS | Recibo estrito, historico, operacao pendente persistida, replay e isolamento");
 const component=file=>fs.readFileSync(path.join(src,"components","dashboard",file),"utf8");
 const page=component("pockets-page.tsx"),section=component("dashboard-section.tsx"),shell=component("dashboard-shell.tsx"),widgets=component("dashboard-widgets.tsx");
 assert.match(section,/case "pockets":return <PocketsPage\/>/);
 assert.doesNotMatch(shell,/initialPockets/);assert.match(shell,/usePockets\(snapshot.identity.scopeId/);
 assert.match(page,/pendingStore.save\(scope,operation\)/);assert.match(page,/executePocketMove\(scope,operation\)/);
 assert.match(page,/if\(!visible\|\|busy\|\|lock.current\)return/);assert.match(widgets,/POCKET_DEPOSIT/);
 const {spendingSummary}=await load("account-tools-model.ts");assert.equal(spendingSummary([{amount:-2501,category:"Cofrinhos"},{amount:-100,category:"Compras"}]).total,100);
 const {OPERATIONS,categoryLabel}=await load("statement-model.ts");assert(OPERATIONS.includes("POCKET_DEPOSIT"));assert.equal(categoryLabel("POCKET_WITHDRAWAL"),"Cofrinhos");
 const bff=fs.readFileSync(path.join(src,"app","api","banking","[...path]","route.ts"),"utf8");assert.match(bff,/route==="pockets"/);assert.match(bff,/identity.scopeId!==expected/);
 const {CATALOG}=await load("i18n/catalog.ts"),{LANGUAGES}=await load("i18n/locale.ts");
 for(const k of new Set([...page.matchAll(/\bt\("([^"]+)"\)/g)].map(x=>x[1]).concat(["Depósito no cofrinho","Resgate do cofrinho","Diário","Semanal","Mensal","Cofrinho criado.","Cofrinho atualizado.","Cofrinho arquivado.","O cofrinho foi alterado. Atualize antes de tentar novamente.","Saldo reservado insuficiente.","Verifique os dados do cofrinho.","Operação pendente. Tente novamente com a mesma referência."]))){
  for(const language of LANGUAGES)assert(CATALOG[k]?.[language.locale],k+" / "+language.locale);
 }
 console.log("PASS | Rota dedicada, dashboard real, extrato, despesas sem reservas, privacidade e nove idiomas");
}
async function main(){
 await model();if(process.argv[2]==="model")return;if(process.argv[2])throw Error("Use model ou sem argumento");
 const base="http://127.0.0.1:3000",req=(url,options={})=>fetch(base+url,{...options,cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(20000)});
 const res=await req("/dashboard/pockets");assert.equal(res.status,200);const html=await res.text();assert.match(html,/data-wj-view="dashboard-gate"/);assert.doesNotMatch(html,/data-wj-pockets-page="true"/);
 assert.equal((await req("/api/banking/pockets",{headers:{"X-WJ-Expected-Scope":scope}})).status,401);
 for(const action of ["create","configure","move","history"]){const r=await req("/api/banking/pockets/"+action,{method:"POST",headers:{Origin:base,"Content-Type":"application/json","X-WJ-Expected-Scope":scope},body:"{}"});assert.equal(r.status,401);}
 console.log("PASS | Rota e APIs de cofrinhos protegidas sem gravar dados");
}
main().catch(e=>{console.error("STOP | "+e.message);process.exitCode=1;});
