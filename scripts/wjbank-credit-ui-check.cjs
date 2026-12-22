"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {pathToFileURL}=require("node:url");
const src=path.join(__dirname,"..","apps","web","src"),lib=path.join(src,"lib"),components=path.join(src,"components","dashboard");
const load=(file)=>import(pathToFileURL(path.join(lib,file)).href);
const read=(file)=>fs.readFileSync(path.join(components,file),"utf8");
async function modelCheck(){
 const {CREDIT_LIMIT,INITIAL_CREDIT_USED}=await load("services-model.ts");
 const {initialCreditDemo,creditDemoReducer:reduce,creditInvoices:invoices,creditUsedMinor:used,creditAvailableMinor:available,creditPaymentBudget:budget,billingCycle,closingDate,dueDate,splitInstallments,validCreditPurchase,MAX_CREDIT_ATTEMPTS,MAX_CREDIT_PAYMENTS,MAX_CREDIT_ADVANCES}=await load("credit-card-demo.ts");
 const {CATALOG}=await load("i18n/catalog.ts");
 const {LANGUAGES}=await load("i18n/locale.ts");
 const start="2026-12-20T23:59:59Z";
 const initial=()=>initialCreditDemo(start,CREDIT_LIMIT,INITIAL_CREDIT_USED);
 const buy=(state,options={})=>reduce(state,{type:"purchase",id:"physical",category:"Compras",channel:"chip",international:false,minor:100,installments:1,accountActive:true,...options});
 const pay=(state,options={})=>reduce(state,{type:"payment",cycle:billingCycle(state.asOf),minor:100,accountActive:true,balanceMinor:2_485_090,...options});
 const result=(state,approved,reason)=>{assert.equal(state.attempts.at(-1).approved,approved);assert.equal(state.notice,reason);};
 const verify=state=>{
  const rows=invoices(state);
  assert.equal(rows.reduce((sum,row)=>sum+row.outstanding,0),used(state));
  assert.equal(used(state)+available(state),CREDIT_LIMIT);
  assert(used(state)>=0&&used(state)<=CREDIT_LIMIT);
  for(const row of rows){assert(row.paid>=0&&row.outstanding>=0);assert.equal(row.charged-row.paid,row.outstanding);assert.equal(row.lines.reduce((sum,item)=>sum+item.amountMinor,0),row.charged);}
 };
 assert.equal(billingCycle(start),"2026-12");assert.equal(billingCycle("2026-12-21T00:00:00Z"),"2027-01");
 assert.equal(closingDate("2026-12"),"2026-12-20");assert.equal(dueDate("2026-12"),"2027-01-05");
 assert.equal(billingCycle("2028-02-29"),"2028-03");assert.throws(()=>billingCycle("invalid"));
 assert.deepEqual(splitInstallments(10001,3),[3334,3334,3333]);
 assert.deepEqual(splitInstallments(12,12),Array(12).fill(1));
 assert(!validCreditPurchase(11,12));assert(!validCreditPurchase(100,13));assert(!validCreditPurchase(0,1));assert(!validCreditPurchase(10.1,2));
 let s=initial(),other=initial();verify(s);assert.equal(used(s),83540);assert.equal(available(s),416460);
 assert.equal(invoices(s)[0].outstanding,INITIAL_CREDIT_USED);
 console.log("PASS | Limite inicial preservado, calendario UTC, virada de ano e parcelas em centavos exatos");
 s=reduce(s,{type:"create-virtual"});s=reduce(s,{type:"create-virtual"});assert.equal(s.cards.length,2);assert.equal(other.cards.length,1);
 s=buy(s,{minor:10001,installments:3,id:"virtual",channel:"online"});result(s,true,"Compra simulada aprovada.");
 assert.equal(used(s),INITIAL_CREDIT_USED+10001);
 let rows=invoices(s);assert.deepEqual(rows.map(row=>row.cycle),["2026-12","2027-01","2027-02"]);assert.deepEqual(rows.map(row=>row.outstanding),[INITIAL_CREDIT_USED+3334,3334,3333]);
 assert.equal(rows[1].status,"future");verify(s);
 s=buy(s,{minor:available(s)+1});result(s,false,"Limite de crédito simulado insuficiente.");verify(s);
 const before=used(s);s=buy(s,{id:"virtual",channel:"chip"});result(s,false,"Canal indisponível para este cartão.");
 s=reduce(s,{type:"control",id:"virtual",control:"contactless",enabled:true});assert.equal(s.cards[1].controls.contactless,false);
 s=reduce(s,{type:"freeze",id:"physical",frozen:true});s=buy(s);result(s,false,"Cartão simulado bloqueado.");
 s=reduce(s,{type:"freeze",id:"physical",frozen:false});s=buy(s,{international:true});result(s,false,"Compras internacionais desativadas.");
 s=reduce(s,{type:"control",id:"physical",control:"online",enabled:false});s=buy(s,{channel:"online"});result(s,false,"Compras online desativadas.");
 s=reduce(s,{type:"control",id:"physical",control:"contactless",enabled:false});s=buy(s,{channel:"contactless"});result(s,false,"Pagamento por aproximação desativado.");
 s=buy(s,{accountActive:false});result(s,false,"A conta não está ativa.");assert.equal(used(s),before);verify(s);
 console.log("PASS | Cartoes fisico e virtual, limite compartilhado, parcelamento e recusas sem consumo");
 let paidState=pay(s,{minor:100,balanceMinor:99});assert.equal(paidState.payments.length,0);
 paidState=pay(s,{cycle:"2027-01",minor:1});assert.equal(paidState.payments.length,0);
 paidState=pay(s,{minor:INITIAL_CREDIT_USED+3335});assert.equal(paidState.payments.length,0);
 paidState=pay(s,{minor:1,accountActive:false});assert.equal(paidState.payments.length,0);
 s=pay(s,{minor:1});assert.equal(s.payments.length,1);assert.equal(used(s),before-1);assert.equal(budget(s,100),99);verify(s);
 const old=s;s=pay(s,{minor:INITIAL_CREDIT_USED+3333});assert.equal(invoices(s)[0].outstanding,0);assert.equal(old.payments.length,1);assert.equal(used(s),6667);verify(s);
 s=pay(s,{minor:1});assert.equal(s.payments.length,2);
 console.log("PASS | Pagamento antecipado, parcial e total, valor em divida, orcamento e recomposicao do limite");
 s=reduce(s,{type:"advance"});assert.equal(s.asOf,"2026-12-21");assert.equal(billingCycle(s.asOf),"2027-01");
 rows=invoices(s);assert.equal(rows[0].status,"paid");assert.equal(rows[1].status,"open");assert.equal(rows[2].status,"future");
 s=reduce(s,{type:"advance"});assert.equal(s.asOf,"2027-01-21");assert.equal(invoices(s)[1].status,"closed");
 s=reduce(s,{type:"advance"});assert.equal(invoices(s)[1].status,"overdue");
 s=pay(s,{cycle:"2027-01",minor:3334});assert.equal(invoices(s)[1].status,"paid");assert.equal(used(s),3333);verify(s);
 console.log("PASS | Fechamento, vencimento, fatura futura, atraso e liquidacao posterior");
 let scenario=initial();for(let i=0;i<MAX_CREDIT_ATTEMPTS;i++){scenario=buy(scenario,{minor:1});verify(scenario);}
 assert.equal(scenario.attempts.length,MAX_CREDIT_ATTEMPTS);assert.equal(buy(scenario).attempts.length,MAX_CREDIT_ATTEMPTS);
 for(let i=0;i<MAX_CREDIT_PAYMENTS;i++){scenario=pay(scenario,{minor:1});verify(scenario);}
 assert.equal(scenario.payments.length,MAX_CREDIT_PAYMENTS);assert.equal(pay(scenario,{minor:1}).payments.length,MAX_CREDIT_PAYMENTS);
 for(let i=0;i<MAX_CREDIT_ADVANCES;i++)scenario=reduce(scenario,{type:"advance"});
 assert.equal(reduce(scenario,{type:"advance"}).asOf,scenario.asOf);
 scenario=reduce(scenario,{type:"reset",date:start});assert.deepEqual(scenario.cards,initial().cards);assert.deepEqual(scenario.attempts,[]);assert.deepEqual(scenario.payments,[]);assert.equal(used(scenario),INITIAL_CREDIT_USED);assert.deepEqual(other,initial());verify(scenario);
 console.log("PASS | Limites de operacoes, reinicio e isolamento entre sessoes");
 const page=read("credit-cards-page.tsx"),model=fs.readFileSync(path.join(lib,"credit-card-demo.ts"),"utf8"),shell=read("dashboard-shell.tsx"),section=read("dashboard-section.tsx");
 assert.match(section,/case "credit":return <CreditCardsPage\/>/);
 assert.match(section,/CREDIT_LIMIT-creditUsed/);
 assert.match(shell,/creditUsed=creditUsedMinor\(creditDemo\)/);
 assert.match(shell,/key=\{banking.state.snapshot.identity.scopeId\}/);
 assert.doesNotMatch(page+model,/postBanking|fetch\(|localStorage|sessionStorage|document.cookie/);
 assert.match(page,/if\(!visible\)return/);assert.match(page,/visible\?eur\(minor\):"••••"/);
 const keys=[...page.matchAll(/\bt\("([^"]+)"\)/g)].map(m=>m[1]);
 for(const key of [...keys,...[...page.matchAll(/"([^"\n]+)"/g),...model.matchAll(/"([^"\n]+)"/g)].map(m=>m[1]).filter(k=>/[áéíóúãõçêàâ]|^[A-Z][a-z]+(?: |$)/.test(k)), "A pronto","Pagamentos","Fatura","Paga","Fechada","Futura","Em atraso","Em aberto"]){
  for(const lang of LANGUAGES)assert(CATALOG[key]?.[lang.locale],key+" / "+lang.locale);
 }
 console.log("PASS | Rota Credit, nove idiomas, privacidade, resumo reconciliado e nenhum acesso financeiro");
}
async function main(){
 await modelCheck();if(process.argv[2]==="model")return;if(process.argv[2])throw Error("Use model ou sem argumento");
 const response=await fetch("http://127.0.0.1:3000/dashboard/credit",{cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(20000)});
 assert.equal(response.status,200);const html=await response.text();assert.match(html,/data-wj-view="dashboard-gate"/);assert.doesNotMatch(html,/data-wj-credit-page="true"/);
 const api=await fetch("http://127.0.0.1:3000/api/banking/dashboard",{cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(20000)});
 assert.equal(api.status,401);console.log("PASS | Rota Credit e API protegem dados de sessoes anonimas");
}
main().catch(e=>{console.error("STOP | "+e.message);process.exitCode=1;});
