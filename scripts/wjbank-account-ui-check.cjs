"use strict";
const assert=require("node:assert/strict");
const path=require("node:path");
const fs=require("node:fs");
const {pathToFileURL}=require("node:url");
const root=path.resolve(__dirname,"..");
const src=path.join(root,"apps","web","src");
const lib=path.join(src,"lib");
async function modelCheck(){
  const {summarizeAccountActivity,euroDecimal,accountActivityCsv}=await import(pathToFileURL(path.join(lib,"account-page-model.ts")).href);
  const {CATALOG}=await import(pathToFileURL(path.join(lib,"i18n","catalog.ts")).href);
  const {LANGUAGES}=await import(pathToFileURL(path.join(lib,"i18n","locale.ts")).href);
  const now="2026-12-20T12:00:00Z";
  const row=(journalId,recordedAt,amount,operationType="INTERNAL_TRANSFER")=>({journalId,recordedAt,amount,operationType,counterpartRef:null,transferId:null});
  const data=[
    row("a","2026-12-20T11:00:00Z",1000),
    row("b","2026-12-14T00:00:00Z",-251),
    row("c","2026-12-13T23:59:59Z",20000),
    row("d","2026-12-20T12:00:01Z",-500),
    row("e","2026-12-19T00:00:00Z",-49)
  ];
  assert.deepEqual(summarizeAccountActivity(data,now,7),{incoming:1000,outgoing:300,net:700,count:3});
  assert.deepEqual(summarizeAccountActivity(data,now,30),{incoming:21000,outgoing:300,net:20700,count:4});
  assert.deepEqual(summarizeAccountActivity([],now,90),{incoming:0,outgoing:0,net:0,count:0});
  assert.deepEqual(summarizeAccountActivity([row("a",now,-12500)],now,7),{incoming:0,outgoing:12500,net:-12500,count:1});
  assert.throws(()=>summarizeAccountActivity([row("x",now,.1)],now,7));
  assert.throws(()=>summarizeAccountActivity(data,"invalid",7));
  assert.throws(()=>summarizeAccountActivity(data,now,8));
  assert.equal(euroDecimal(-251),"-2.51");assert.equal(euroDecimal(0),"0.00");assert.equal(euroDecimal(1),"0.01");assert.equal(euroDecimal(10_000_000_000_000),"100000000000.00");
  assert.throws(()=>euroDecimal(1.5));assert.throws(()=>euroDecimal(Infinity));
  console.log("PASS | Fluxo UTC de 7/30/90 dias, entradas, saidas, liquido e centavos exatos");
  const csv=accountActivityCsv([row("a",now,-251,'=SUM(1,2)'),row('b',now,120,'normal,"quoted"')]);
  assert.match(csv,/^simulated,recorded_at_utc,operation_type,amount_eur,currency,journal_id,counterpart_reference,transfer_id\r\n/);
  assert.match(csv,/true,"2026-12-20T12:00:00\.000Z","'=SUM\(1,2\)",-2\.51,EUR/);
  assert.match(csv,/"normal,""quoted""",1\.20,EUR/);
  assert.equal(csv.split("\r\n").filter(Boolean).length,3);
  assert.throws(()=>accountActivityCsv([row("x","invalid",100)]));
  console.log("PASS | CSV identificado como simulacao, escape de texto, centavos e protecao contra formulas");
  const page=fs.readFileSync(path.join(src,"components","dashboard","account-page.tsx"),"utf8");
  assert.match(page,/if\(!visible\|\|!account\|\|!rows.length\)return/);
  assert.match(page,/if\(!visible\)return/);
  assert.match(page,/period=\{period\} onPeriodChange=\{setPeriod\}/);
  assert.match(page,/snapshot.movements.map/);
  assert.match(page,/grant\?\.status==="AVAILABLE"/);
  assert.match(fs.readFileSync(path.join(src,"components","dashboard","dashboard-section.tsx"),"utf8"),/case "account":return <AccountPage\/>/);
  const keys=[...page.matchAll(/\bt\("([^"]+)"\)/g)].map(m=>m[1]).concat([...page.matchAll(/notify\("([^"]+)"\)/g)].map(m=>m[1]),["Ativa","FROZEN","CLOSED","Conta não aberta","Visíveis","Ocultos"]);
  for(const key of keys)for(const locale of LANGUAGES)assert(CATALOG[key]?.[locale.locale],key+" / "+locale.locale);
  console.log("PASS | Account isolada, nove idiomas, privacidade e fonte de dados existente");
}
async function main(){
  await modelCheck();
  if(process.argv[2]==="model")return;
  if(process.argv[2])throw Error("Use model ou sem argumento");
  const response=await fetch("http://127.0.0.1:3000/dashboard/account",{cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(20000)});
  assert.equal(response.status,200);
  const html=await response.text();
  assert.match(html,/data-wj-view="dashboard-gate"/);
  assert.doesNotMatch(html,/data-wj-account-page="true"/);
  const api=await fetch("http://127.0.0.1:3000/api/banking/dashboard",{cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(20000)});
  assert.equal(api.status,401);
  console.log("PASS | Rota Account e API sem dados privados em sessao anonima");
}
main().catch(e=>{console.error("STOP | "+e.message);process.exitCode=1;});
