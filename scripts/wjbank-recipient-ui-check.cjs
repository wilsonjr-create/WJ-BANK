"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {pathToFileURL}=require("node:url");
const root=path.resolve(__dirname,".."),src=path.join(root,"apps","web","src"),lib=path.join(src,"lib");
const load=file=>import(pathToFileURL(path.join(lib,file)).href);
const scope="11111111-1111-1111-1111-111111111111",other="22222222-2222-2222-2222-222222222222",id="33333333-3333-3333-3333-333333333333",recipientRef="WJ-SIM-AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA";
async function model(){
 const {normalizeRecipientQuery,validRecipientLabel,decodeDirectory,decodeLookup,decodeRecipientActivity,filterRecipients}=await load("recipient-model.ts");
 assert.equal(normalizeRecipientQuery(" WJ-1234-5678-9012 "),"wj-1234-5678-9012");
 assert.equal(normalizeRecipientQuery(recipientRef.toLowerCase()),recipientRef);
 for(const input of ["","wj-1234","alice","%","wj-1234-5678-9012*"])assert.equal(normalizeRecipientQuery(input),null);
 assert(validRecipientLabel("Família"));assert(validRecipientLabel("界".repeat(64)));
 for(const input of [null,""," ","a".repeat(65),"bad\u0000","bad\u202e"," a"])assert(!validRecipientLabel(input));
 const contact={id,recipientRef,label:"Família",favorite:true,available:true,version:1},envelope={scopeId:scope,simulated:true};
 const good={...envelope,contacts:[contact]};
 assert.deepEqual(decodeDirectory(good,scope),good);
 assert.throws(()=>decodeDirectory(good,other));
 for(const contacts of [[contact,contact],[{...contact,version:0}],[{...contact,available:"yes"}],[{...contact,label:"bad\u0000"}]])assert.throws(()=>decodeDirectory({...envelope,contacts},scope));
 assert.deepEqual(filterRecipients([contact],"familia",true,true),[contact]);
 assert.deepEqual(filterRecipients([contact],"not matched",true,false),[contact]);
 assert.deepEqual(decodeLookup({...envelope,recipientRef,available:true},scope),{...envelope,recipientRef,available:true});
 assert.throws(()=>decodeLookup({...envelope,recipientRef,available:false},scope));
 console.log("PASS | Pesquisa exata, nomes validados, favoritos e isolamento de respostas");
 const mv=(n,amountMinor)=>({transferId:"00000000-0000-0000-0000-"+String(n).padStart(12,"0"),amountMinor,recordedAt:"2026-12-20T12:00:00Z"});
 const activity={...envelope,contactId:id,sentMinor:"2501",receivedMinor:"501",totalCount:2,movements:[mv(1,"-2501"),mv(2,"501")]};
 assert.deepEqual(decodeRecipientActivity(activity,scope,id),activity);
 for(const bad of [{...activity,scopeId:other},{...activity,contactId:other},{...activity,sentMinor:"2500"},{...activity,totalCount:3},{...activity,movements:[mv(1,"-2501"),mv(1,"501")]}])assert.throws(()=>decodeRecipientActivity(bad,scope,id));
 const many={...activity,sentMinor:"60",receivedMinor:"0",totalCount:60,movements:Array.from({length:50},(_,i)=>mv(i+1,"-1"))};
 assert.deepEqual(decodeRecipientActivity(many,scope,id),many);
 console.log("PASS | Historico individual, totais reconciliados e janela de 50 transferencias");
 const component=file=>fs.readFileSync(path.join(src,"components","dashboard",file),"utf8");
 const page=component("recipients-page.tsx"),transfer=component("transfers-page.tsx"),shell=component("dashboard-shell.tsx"),section=component("dashboard-section.tsx");
 assert.match(section,/case "recipients":return <RecipientsPage\/>/);
 assert.match(shell,/router.push\("\/dashboard\/recipients"\)/);
 assert.match(transfer,/useRecipientDirectory\(scope,registered\)/);
 assert.match(page,/openTransfer\(selected.recipientRef\)/);
 assert.match(page,/editVersion!==selected.version/);
 assert.match(page,/if\(!registered\)return/);
 assert.doesNotMatch(page,/localStorage|sessionStorage|document.cookie|fetch\(/);
 const bff=fs.readFileSync(path.join(src,"app","api","banking","[...path]","route.ts"),"utf8");
 for(const endpoint of ["lookup","create","update","delete","history"])assert(bff.includes('"recipients/'+endpoint+'"'));
 assert.match(bff,/identity.scopeId!==expected/);
 const {CATALOG}=await load("i18n/catalog.ts"),{LANGUAGES}=await load("i18n/locale.ts");
 const keys=[...page.matchAll(/\bt\("([^"]+)"\)/g)].map(x=>x[1]);
 for(const key of new Set([...keys,"Disponível","Indisponível","Favoritos","Todos","Destinatário atualizado.","Destinatário guardado.","Destinatário removido.","Contactos guardados e referências recentes","Introduza um WJ ID ou uma referência WJ-SIM válida."])){
  for(const language of LANGUAGES)assert(CATALOG[key]?.[language.locale],key+" / "+language.locale);
 }
 console.log("PASS | Rota dedicada, pesquisa global, privacidade, nove idiomas e integracao com transferencias");
}
async function main(){
 await model();if(process.argv[2]==="model")return;if(process.argv[2])throw Error("Use model ou sem argumento");
 const base="http://127.0.0.1:3000",request=(url,options={})=>fetch(base+url,{...options,cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(20000)});
 const res=await request("/dashboard/recipients");assert.equal(res.status,200);const html=await res.text();assert.match(html,/data-wj-view="dashboard-gate"/);assert.doesNotMatch(html,/data-wj-recipients-page="true"/);
 assert.equal((await request("/api/banking/recipients",{headers:{"X-WJ-Expected-Scope":scope}})).status,401);
 for(const endpoint of ["lookup","create","update","delete","history"]){
  const r=await request("/api/banking/recipients/"+endpoint,{method:"POST",headers:{Origin:base,"Content-Type":"application/json","X-WJ-Expected-Scope":scope},body:"{}"});assert.equal(r.status,401);
 }
 console.log("PASS | Rota privada e API anonima bloqueadas sem gravar dados");
}
main().catch(e=>{console.error("STOP | "+e.message);process.exitCode=1;});
