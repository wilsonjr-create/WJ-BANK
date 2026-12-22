"use strict";
// This financial scenario is never allowed to run against the normal database.
const assert=require("node:assert/strict"),crypto=require("node:crypto"),target=require("./wjbank-homologation-target.cjs");
const base="http://127.0.0.1:3000",uuid=()=>crypto.randomUUID(),log=s=>console.log("PASS | "+s);
class Client{
 constructor(){this.cookie="";this.scope=null;}
 async request(method,route,body,headers={}){
  const r=await fetch(base+"/api/banking/"+route,{method,redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(25000),headers:{...(method==="POST"?{Origin:base}:{}),...(this.cookie?{Cookie:this.cookie}:{}),...(this.scope?{"X-WJ-Expected-Scope":this.scope}:{}),...(body!==undefined?{"Content-Type":"application/json"}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
  for(const line of r.headers.getSetCookie())if(line.startsWith("WJBANK_SESSION="))this.cookie=/Max-Age=0/i.test(line)?"":line.split(";")[0];
  return r;
 }
 async csrf(){const r=await this.request("GET","auth/csrf");assert.equal(r.status,200);const j=await r.json();assert(j.token);return {[j.headerName]:j.token};}
 async post(route,body,headers={}){return this.request("POST",route,body,{...await this.csrf(),...headers});}
 async json(route,body){const r=await this.post(route,body);assert.equal(r.status,200,route);assert.match(r.headers.get("cache-control")||"",/no-store/i);return r.json();}
 async get(route){const r=await this.request("GET",route);assert.equal(r.status,200,route);return r.json();}
 async register(name,password){assert.equal((await this.post("auth/register",{username:name,password})).status,201);}
 async login(username,password){const r=await this.post("auth/login",{username,password});assert.equal(r.status,200);const j=await r.json();this.scope=j.scopeId;assert.match(this.scope,/^[a-f0-9-]{36}$/);return j;}
}
async function main(){
 target.verify();
 // Legacy suites must have cleaned all their fixtures before this scenario.
 assert.equal(target.text("migrator","SELECT count(*) FROM bank.banking_scope;"),"0");
 const a=new Client(),b=new Client(),demo=new Client(),prefix=crypto.randomBytes(6).toString("hex"),na="wjhml-a-"+prefix,nb="wjhml-b-"+prefix,pa=crypto.randomBytes(24).toString("base64url"),pb=crypto.randomBytes(24).toString("base64url");
 await a.register(na,pa);await b.register(nb,pb);
 const ia=await a.login(na,pa),ib=await b.login(nb,pb);assert.notEqual(ia.scopeId,ib.scopeId);
 assert.equal((await a.post("accounts/primary",undefined,{"X-WJ-Expected-Scope":ib.scopeId})).status,409);
 const av=await a.json("accounts/primary"),bv=await b.json("accounts/primary");assert.equal(av.balanceMinor,"0");assert.equal(bv.balanceMinor,"0");
 const di=await demo.post("auth/demo");assert.equal(di.status,201);demo.scope=(await di.json()).scopeId;
 assert.equal((await demo.json("accounts/primary")).balanceMinor,"2485090");
 const grant=await a.json("accounts/primary/simulation-funding");assert.equal(grant.amountMinor,"1000000");
 const replayGrant=await a.json("accounts/primary/simulation-funding");assert.equal(replayGrant.fundingId,grant.fundingId);assert.equal(replayGrant.replayed,true);
 log("BFF: cadastro, WJ ID, demo isolada, conta EUR, concessao unica e protecao contra troca de escopo");
 const rec={recipientRef:bv.publicRef,label:"Integration receiver",favorite:true};
 assert.equal((await a.post("recipients/create",rec)).status,204);
 const contacts=await a.get("recipients");assert.equal(contacts.contacts.length,1);assert.equal((await b.get("recipients")).contacts.length,0);
 const key=uuid(),op={recipientRef:bv.publicRef,amountMinor:"12500"};
 const r=await a.post("transfers",op,{"Idempotency-Key":key});assert.equal(r.status,200);const receipt=await r.json();
 const rr=await a.post("transfers",op,{"Idempotency-Key":key});assert.equal(rr.status,200);assert.equal((await rr.json()).transferId,receipt.transferId);
 assert.equal((await a.get("dashboard")).account.balanceMinor,"987500");assert.equal((await b.get("dashboard")).account.balanceMinor,"12500");
 log("BFF: destinatario persistente, transferencia concluida, replay e saldos reconciliados");
 const id=uuid();assert.equal((await a.post("pockets/create",{id,name:"Travel",icon:"TRAVEL",targetMinor:"100000"})).status,204);
 await a.json("pockets/move",{id,key:uuid(),direction:"DEPOSIT",amountMinor:"25000"});
 const pockets=await a.get("pockets");assert.equal(pockets.reservedMinor,"25000");
 const tomorrow=new Date(Date.now()+40*86400000).toISOString().slice(0,10);
 assert.equal((await a.post("goals/save",{pocketId:id,version:0,pocketVersion:pockets.pockets.find(x=>x.id===id).version,targetMinor:"120000",deadline:tomorrow,priority:"HIGH",monthlyMinor:"25000",archive:false})).status,204);
 assert.equal((await a.get("goals")).goals[0].savedMinor,"25000");assert.equal((await b.get("pockets")).reservedMinor,"0");
 const sp={month:new Date().toISOString().slice(0,7)+"-01",filter:"ALL",search:"",offset:0,limit:25};
 let spending=await a.json("spending/query",sp);assert.equal(spending.unclassifiedMinor,"12500");assert.equal(spending.totalCount,1);
 assert.equal((await a.post("spending/classify",{journalId:spending.rows[0].journalId,category:"FOOD",version:0})).status,204);
 spending=await a.json("spending/query",sp);assert.equal(spending.spentMinor,"12500");assert.equal((await b.json("spending/query",sp)).totalCount,0);
 log("BFF: cofrinho, objetivo e despesas compartilham dados reais do ledger sem dupla contagem");
 const market=await a.json("exchange/market");assert.equal(market.simulated,true);assert.equal(market.usable,false);
 assert.equal((await a.post("exchange/watch",{currency:"USD",favorite:true,direction:"ABOVE",threshold:"1.2",version:0})).status,204);
 assert.equal((await a.json("exchange/profile")).watch.length,1);
 let portfolio=await a.json("investments/portfolio"),asset=portfolio.assets.find(x=>x.code==="SIM-GLB");
 const order={key:uuid(),code:asset.code,side:"BUY",units:"1",quoteDay:portfolio.quoteDay,priceMinor:asset.priceMinor};
 await a.json("investments/order",order);
 await a.json("investments/order",{...order,key:uuid(),side:"SELL"});
 portfolio=await a.json("investments/portfolio");assert.equal(portfolio.valueMinor,"0");assert.equal(portfolio.availableMinor,"962500");
 let rewards=await a.json("benefits/profile");assert.equal(rewards.points,0);
 await a.json("benefits/claim",{kind:"WELCOME",period:null});
 const redeemed=await a.json("benefits/redeem",{key:uuid(),offerCode:"WJ-CAF",points:"300",period:rewards.period});
 assert.equal((await a.json("benefits/use",{id:redeemed.id})).status,"USED");
 assert.equal((await a.json("benefits/profile")).points,900);
 const settings=await a.json("settings/save",{version:0,displayName:"Integration",locale:"en-GB",theme:"dark",hideBalances:true});
 assert.equal(settings.version,1);assert.equal((await b.json("settings/profile")).version,0);
 const filters={from:"",to:"",direction:"ALL",operation:"ALL",minMinor:"",maxMinor:"",query:"",offset:0,limit:25,asOf:null};
 const st=await a.json("accounts/primary/statement/query",filters),bst=await b.json("accounts/primary/statement/query",filters);
 assert.equal(st.balanceMinor,"962500");assert.equal(st.netMinor,st.balanceMinor);assert.equal(bst.balanceMinor,"12500");
 assert.equal((await a.get("dashboard")).account.balanceMinor,st.balanceMinor);
 assert.equal(target.text("migrator","SELECT count(*) FROM (SELECT j.id FROM bank.journal_entry j LEFT JOIN bank.journal_posting p ON p.journal_entry_id=j.id GROUP BY j.id HAVING count(p.id)<2 OR coalesce(sum(CASE p.side WHEN 'DEBIT' THEN p.amount_minor WHEN 'CREDIT' THEN -p.amount_minor ELSE 0 END),0)<>0) invalid;"),"0");
 assert.equal(target.text("migrator","SELECT count(*) FROM bank.internal_transfer;"),"1");
 log("BFF: cambio sem cotacao inventada, investimento buy/sell, pontos e preferencias; extrato e partidas dobradas conciliados");
 const oldScope=a.scope;assert.equal((await a.post("auth/logout")).status,204);a.scope=null;
 assert.equal((await a.request("GET","dashboard")).status,401);
 assert.equal((await a.login(na,pa)).scopeId,oldScope);
 assert.equal((await a.json("settings/profile")).hideBalances,true);assert.equal((await a.get("dashboard")).account.balanceMinor,"962500");
 assert.equal((await b.get("dashboard")).account.balanceMinor,"12500");
 log("BFF: persistencia e novo login; dados de teste permanecem somente no container descartavel");
}
main().catch(e=>{console.error("STOP | "+e.message);process.exitCode=1;});
