"use strict";
const homTarget=require("./wjbank-homologation-target.cjs");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const base = "http://127.0.0.1:3000";
const created = new Set();
const nonce = crypto.randomBytes(7).toString("hex");
const username = label => "wjweb-" + label + "-" + nonce;
const password = () => crypto.randomBytes(24).toString("base64url");
const log = label => console.log("PASS | " + label);
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class Client {
  constructor(){ this.cookie=""; this.lastCookie=""; }
  async request(method, route, headers={}, data) {
    const res = await fetch(base+"/api/banking"+route,{
      method, redirect:"manual", signal:AbortSignal.timeout(20000),
      headers:{...(method==="POST"?{Origin:base}:{}),...headers,...(this.cookie?{Cookie:this.cookie}:{}),...(data?{"Content-Type":"application/json"}:{})},
      ...(data?{body:JSON.stringify(data)}:{})
    });
    for(const line of res.headers.getSetCookie()){
      if(!line.startsWith("WJBANK_SESSION="))continue;
      this.lastCookie=line;
      this.cookie=/(?:^|;)\s*Max-Age=0(?:;|$)/i.test(line)?"":line.split(";")[0];
    }
    return res;
  }
  async csrf(){
    const res=await this.request("GET","/auth/csrf");
    assert.equal(res.status,200);
    const body=await res.json(); assert(body.token);
    return {[body.headerName]:body.token};
  }
  async post(route,data){
    return this.request("POST","/auth/"+route,await this.csrf(),data);
  }
  async register(name, secret){
    const res=await this.post("register",{username:name,password:secret});
    assert.equal(res.status,201,"register");
    created.add(name.toLowerCase());
    const body=await res.json();
    assert.equal(body.username,name.toLowerCase());
    assert(!("password" in body)&&!("passwordHash" in body));
  }
  async login(name, secret){
    const headers=await this.csrf();
    const before=this.cookie;
    const res=await this.request("POST","/auth/login",headers,{username:name,password:secret});
    assert.equal(res.status,200,"login");
    const body=await res.json();
    assert.equal(body.kind,"REGISTERED");
    assert(idPattern.test(body.scopeId));
    assert(new Date(body.expiresAt).getTime()>Date.now());
    assert.notEqual(this.cookie,before);
    assert.match(this.lastCookie,/;\s*HttpOnly(?:;|$)/i);
    assert.match(this.lastCookie,/;\s*SameSite=Strict(?:;|$)/i);
    return body;
  }
  async logout(){
    assert.equal((await this.post("logout")).status,204);
    assert.equal((await this.request("GET","/auth/session")).status,401);
  }
}
function psql(role, sql){
  if(homTarget.active())return homTarget.text(role,sql);
  const envPath=path.join(root,"infra",".env");
  const values=Object.fromEntries(fs.readFileSync(envPath,"utf8").split(/\r?\n/)
    .filter(line=>/^[A-Z_]+=[0-9a-f]{64}$/.test(line)).map(line=>line.split("=")));
  const commands={
    app:'export PGPASSWORD="$WJBANK_APP_PASSWORD"; exec psql -X -w -h 127.0.0.1 -U wjbank_app -d wjbank -qAt -v ON_ERROR_STOP=1',
    migrator:'export PGPASSWORD="$WJBANK_MIGRATOR_PASSWORD"; exec psql -X -w -h 127.0.0.1 -U wjbank_migrator -d wjbank -qAt -v ON_ERROR_STOP=1'
  };
  const r=spawnSync("docker",["compose","--project-name","wjbank-local","--env-file",envPath,
    "-f",path.join(root,"infra","compose.yml"),"exec","-T","postgres","sh","-c",commands[role]],
    {cwd:root,env:{...process.env,...values},input:sql,encoding:"utf8",timeout:15000});
  assert.equal(r.status,0,"database assertion failed: "+(r.stderr||"").trim());
  return r.stdout.trim();
}
const route="/accounts/primary";
const counts="SELECT (SELECT count(*) FROM bank.banking_scope),(SELECT count(*) FROM bank.registered_identity),(SELECT count(*) FROM bank.primary_account),(SELECT count(*) FROM bank.bank_account),(SELECT count(*) FROM bank.ledger_account),(SELECT count(*) FROM bank.journal_entry),(SELECT count(*) FROM bank.journal_posting),(SELECT count(*) FROM bank.internal_transfer),(SELECT count(*) FROM bank.simulation_funding);\n";
function cleanup(expected){
  if(!created.size)return;
  assert([...created].every(x=>expected.has(x)));
  const names=[...created].map(x=>"'"+x+"'").join(",");
  // Only freshly registered test fixtures with zero postings/journals.
  // Refuse cleanup on any unexpected ledger or account shape.
  assert.equal(psql("migrator",`DO $cleanup$
DECLARE ids uuid[];
BEGIN
 SELECT array_agg(scope_id) INTO ids FROM bank.registered_identity WHERE username IN (${names});
 IF ids IS NULL THEN RETURN; END IF;
 IF EXISTS (SELECT 1 FROM bank.simulation_funding WHERE scope_id=ANY(ids))
    OR EXISTS (SELECT 1 FROM bank.internal_transfer WHERE sender_scope_id=ANY(ids) OR recipient_scope_id=ANY(ids))
    OR EXISTS (SELECT 1 FROM bank.journal_entry WHERE scope_id=ANY(ids))
    OR EXISTS (SELECT 1 FROM bank.journal_posting WHERE scope_id=ANY(ids))
    OR EXISTS (SELECT 1 FROM bank.ledger_account l WHERE l.scope_id=ANY(ids)
               AND (l.kind <> 'CUSTOMER_LIABILITY' OR NOT EXISTS
                   (SELECT 1 FROM bank.primary_account m WHERE m.scope_id=l.scope_id AND m.account_id=l.bank_account_id)))
    OR EXISTS (SELECT 1 FROM bank.bank_account a WHERE a.scope_id=ANY(ids)
               AND NOT EXISTS (SELECT 1 FROM bank.primary_account m WHERE m.scope_id=a.scope_id AND m.account_id=a.id)) THEN
   RAISE EXCEPTION 'WJBANK_TEST_CLEANUP_REFUSED_UNEXPECTED_FINANCIAL_RECORDS';
 END IF;
 DELETE FROM bank.primary_account WHERE scope_id=ANY(ids);
 DELETE FROM bank.ledger_account WHERE scope_id=ANY(ids);
 DELETE FROM bank.bank_account WHERE scope_id=ANY(ids);
 DELETE FROM bank.registered_identity WHERE scope_id=ANY(ids) AND username IN (${names});
 DELETE FROM bank.banking_scope WHERE kind='REGISTERED' AND id=ANY(ids);
 IF EXISTS (SELECT 1 FROM bank.banking_scope WHERE id=ANY(ids)) THEN
    RAISE EXCEPTION 'WJBANK_TEST_CLEANUP_INCOMPLETE';
 END IF;
END;
$cleanup$;
SELECT count(*) FROM bank.registered_identity WHERE username IN (${names});
`),"0");
  log("Somente contas de teste sem lancamentos e seus escopos removidos");
}
const {pathToFileURL}=require("node:url");
const scopeHeader=scope=>({"X-WJ-Expected-Scope":scope});
const key=()=>crypto.randomUUID();
async function modelCheck(){
  const lib=path.join(root,"apps","web","src","lib");
  const {CATALOG}=await import(pathToFileURL(path.join(lib,"i18n","catalog.ts")).href);
  const {LANGUAGES,DEFAULT_LOCALE,isLocale,direction}=await import(pathToFileURL(path.join(lib,"i18n","locale.ts")).href);
  assert.equal(DEFAULT_LOCALE,"en-GB");assert.equal(LANGUAGES.length,9);
  const locales=LANGUAGES.map(item=>item.locale);
  assert.equal(new Set(locales).size,9);
  assert.equal(new Set(LANGUAGES.map(item=>item.flag)).size,9);
  assert(!isLocale("invalid"));assert.equal(direction("ar-SA"),"rtl");
  for(const locale of locales) {
    assert(isLocale(locale));
    assert(new Intl.NumberFormat(locale,{style:"currency",currency:"EUR"}).format(24850.9).length>0);
    for(const [key,values] of Object.entries(CATALOG)){
      assert.equal(Object.keys(values).length,9,key);assert.equal(typeof values[locale],"string",key);assert(values[locale].length,key);
      assert.deepEqual((key.match(/\{[a-z]+\}/g)||[]).sort(),(values[locale].match(/\{[a-z]+\}/g)||[]).sort(),key);
    }
  }
  assert.equal(CATALOG["A sua conta"]["en-GB"],"Your account");
  const {parseEuroCents}=await import(pathToFileURL(path.join(lib,"account-tools-model.ts")).href);
  for(const value of ["12.34","12,34","١٢٫٣٤","۱۲٫۳۴","１２．３４"]){assert.equal(parseEuroCents(value),1234);}
  for(const value of ["1,234.56","١٬٢٣٤","1e2","-12","0.001","  "])assert.equal(parseEuroCents(value),null);
  log("Nove idiomas, catalogo completo, RTL, formatos EUR e valores decimais validados");
  const {exactMinor,decodeSnapshot,ledgerHistory,validPending}=await import(pathToFileURL(path.join(root,"apps","web","src","lib","banking-model.ts")).href);
  const {createCustomerId,displayCustomerId,registrationError,LOGIN_ID,CUSTOMER_ID}=await import(pathToFileURL(path.join(root,"apps","web","src","lib","customer-access.ts")).href);
  for(let i=0;i<100;i++){
    const id=createCustomerId();
    assert(CUSTOMER_ID.test(id));assert(LOGIN_ID.test(id));assert.equal(displayCustomerId(id.toLowerCase()),id);
  }
  assert.equal(displayCustomerId("cliente.antigo"),"cliente.antigo");
  assert(registrationError("short","short"));assert(registrationError("a".repeat(12),"a".repeat(13)));
  assert.equal(registrationError("a".repeat(12),"a".repeat(12)),null);
  assert.equal(registrationError("😀".repeat(18),"😀".repeat(18)),null);
  assert(registrationError("😀".repeat(19),"😀".repeat(19)));
  assert(registrationError("a".repeat(12)+"\0","a".repeat(12)+"\0"));
  log("WJ ID, alias legado e politica de palavra-passe validados");
  const scope=key(),accountId=key(),ref="WJ-SIM-"+key().toUpperCase();
  const snapshot={identity:{scopeId:scope,kind:"REGISTERED",expiresAt:"2027-01-01T00:00:00Z",customerId:"wj-1234-5678-9012"},
    account:{accountId,publicRef:ref,currency:"EUR",status:"ACTIVE",balanceMinor:"987500",identityKind:"REGISTERED",simulated:true},
    movements:[
      {journalId:key(),operationType:"INTERNAL_TRANSFER",amountMinor:"-12500",recordedAt:"2026-12-20T13:00:00Z",transferId:key(),counterpartRef:"WJ-SIM-"+key().toUpperCase()},
      {journalId:key(),operationType:"SIMULATION_FUNDING",amountMinor:"1000000",recordedAt:"2026-12-18T13:00:00Z",transferId:null,counterpartRef:null}
    ],funding:null,capturedAt:"2026-12-20T14:00:00Z",simulated:true};
  assert.equal(exactMinor("987500"),987500);
  for(const bad of ["1.2","1e3","9007199254740992",1,null])assert.throws(()=>exactMinor(bad));
  assert.deepEqual(ledgerHistory(decodeSnapshot(snapshot),7),[
    {date:"2026-12-18",cents:1000000},{date:"2026-12-19",cents:1000000},{date:"2026-12-20",cents:987500}
  ]);
  assert.deepEqual(ledgerHistory(null,30),[]);
  assert(validPending({key:key(),recipientRef:ref,amountMinor:"100"}));
  assert(!validPending({key:key(),recipientRef:ref,amountMinor:"100000001"}));
  assert.throws(()=>decodeSnapshot({...snapshot,simulated:false}));
  assert.throws(()=>decodeSnapshot({...snapshot,identity:{...snapshot.identity,customerId:"<invalid>"}}));
  assert.throws(()=>decodeSnapshot({...snapshot,identity:{...snapshot.identity,kind:"DEMO"},account:null,movements:[]}));
  assert.equal(decodeSnapshot(snapshot).identity.customerId,"wj-1234-5678-9012");
  log("Modelo web preserva centavos, dados contabilisticos e limites de transferencia");
}
async function main(){
  await modelCheck();
  if(process.argv[2]==="model")return;
  if(process.argv[2]!==undefined)throw Error("Use model ou sem argumento");
  const index=await fetch(base+"/",{redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(20000)});
  assert.equal(index.status,200,"landing page");
  const html=await index.text();
  assert.match(html,/data-wj-view="marketing"/,"initial page must show marketing");
  assert.match(html,/<html[^>]*lang="en-GB"/,"English is the initial locale");
  for(const section of ["business","personal","payments","cards","exchange"])assert.match(html,new RegExp('id="'+section+'"'),"marketing scene "+section);
  assert.doesNotMatch(html,/data-wj-view="dashboard"/,"initial page must not render the dashboard");
  log("Landing institucional com cinco cenas e ingles padrao sem renderizar o dashboard");
  const baseline=psql("migrator",counts);
  const a=new Client(),b=new Client(),anon=new Client();
  const {createCustomerId}=await import(pathToFileURL(path.join(root,"apps","web","src","lib","customer-access.ts")).href);
  const na=username("a"),nb=createCustomerId(),pa=password(),pb=password();
  const expected=new Set([na.toLowerCase(),nb.toLowerCase()]);
  assert.equal((await anon.request("GET","/dashboard")).status,401);
  assert.equal((await anon.request("GET","/actuator/health")).status,404);
  assert.equal((await anon.request("POST","/auth/demo",{Origin:"https://example.invalid"})).status,403);
  log("BFF bloqueia acesso anonimo, rotas fora da lista e origem externa");
  const csrf=await anon.csrf();
  assert(anon.cookie,"Cookie de sessao ausente");
  assert.match(anon.lastCookie,/;\s*HttpOnly(?:;|$)/i);
  assert.match(anon.lastCookie,/;\s*SameSite=Strict(?:;|$)/i);
  assert.equal((await anon.request("POST","/auth/demo")).status,403);
  log("Cookie HttpOnly, SameSite Strict e CSRF preservados pelo BFF");
  try{
    await a.register(na,pa);await b.register(nb,pb);
    const ia=await a.login(na,pa),ib=await b.login(nb,pb);
    assert.notEqual(ia.scopeId,ib.scopeId);
    const load=async client=>{
      const res=await client.request("GET","/dashboard");
      assert.equal(res.status,200);assert.match(res.headers.get("cache-control")||"",/no-store/i);
      const body=await res.json();assert.equal(body.simulated,true);return body;
    };
    const ready=await load(a);assert.equal(ready.identity.scopeId,ia.scopeId);assert.equal(ready.account,null);assert.deepEqual(ready.movements,[]);
    assert.equal(ready.identity.customerId,na.toLowerCase());
    assert.equal((await load(b)).identity.customerId,nb.toLowerCase());
    log("Cadastro e login com alias legado e WJ ID; cada sessao recebe apenas seu identificador");
    const ah=await a.csrf(),bh=await b.csrf();
    assert.equal((await a.request("POST",route,ah)).status,400);
    assert.equal((await a.request("POST",route,{...ah,...scopeHeader(ib.scopeId)})).status,409);
    assert.equal((await a.request("POST",route,scopeHeader(ia.scopeId))).status,403);
    assert.equal((await load(b)).account,null);
    log("Protecao contra troca de identidade em outra aba e CSRF na abertura");
    assert.equal((await a.request("POST",route,{...ah,...scopeHeader(ia.scopeId)})).status,200);
    assert.equal((await b.request("POST",route,{...bh,...scopeHeader(ib.scopeId)})).status,200);
    const ad=await load(a),bd=await load(b);
    assert.equal(ad.account.balanceMinor,"0");assert.equal(bd.account.balanceMinor,"0");
    assert.notEqual(ad.account.publicRef,bd.account.publicRef);
    assert.equal(ad.funding.status,"AVAILABLE");assert.deepEqual(ad.movements,[]);
    log("Dashboard e concessao disponivel refletem contas persistentes distintas");
    const fund="/accounts/primary/simulation-funding";
    const rejected=await a.request("POST",fund,{...await a.csrf(),...scopeHeader(ia.scopeId)},{amountMinor:"99999999"});
    assert.equal(rejected.status,400);
    const transfer=await a.request("POST","/transfers",{...await a.csrf(),...scopeHeader(ia.scopeId),"Idempotency-Key":key()},{recipientRef:bd.account.publicRef,amountMinor:"1"});
    assert.equal(transfer.status,409);assert.equal((await transfer.json()).code,"INSUFFICIENT_FUNDS");
    assert.deepEqual((await load(a)).movements,[]);
    assert.equal((await load(b)).account.balanceMinor,"0");
    log("Proxy impede concessao adulterada e transferencia sem saldo");
    assert.equal((await a.request("POST","/auth/logout",{...await a.csrf(),...scopeHeader(ia.scopeId)})).status,204);
    assert.equal((await a.request("GET","/dashboard")).status,401);
    assert.equal((await load(b)).identity.scopeId,ib.scopeId);
    assert.equal((await b.request("POST","/auth/logout",{...await b.csrf(),...scopeHeader(ib.scopeId)})).status,204);
    log("Logout remove acesso de uma sessao sem afetar a outra");
    const ib2=await b.login(nb.toLowerCase(),pb);
    assert.equal(ib2.scopeId,ib.scopeId);
    const restored=await load(b);
    assert.equal(restored.identity.customerId,nb.toLowerCase());
    assert.equal(restored.account.accountId,bd.account.accountId);
    assert.equal((await b.request("POST","/auth/logout",{...await b.csrf(),...scopeHeader(ib.scopeId)})).status,204);
    log("WJ ID e conta persistem apos novo login sem diferenciar maiusculas");
  }finally{cleanup(expected);}
  assert.equal(psql("migrator",counts),baseline);
  log("Nenhuma identidade ou dado financeiro de teste persistido");
}
main().catch(e=>{console.error("STOP | "+e.message);process.exitCode=1;});
