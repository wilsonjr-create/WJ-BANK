"use strict";
const homTarget=require("./wjbank-homologation-target.cjs");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const base = "http://127.0.0.1:8088";
const created = new Set();
const nonce = crypto.randomBytes(7).toString("hex");
const username = label => "wjacct-" + label + "-" + nonce;
const password = () => crypto.randomBytes(24).toString("base64url");
const log = label => console.log("PASS | " + label);
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class Client {
  constructor(){ this.cookie=""; this.lastCookie=""; }
  async request(method, route, headers={}, data) {
    const res = await fetch(base+route,{
      method, redirect:"manual", signal:AbortSignal.timeout(20000),
      headers:{...headers,...(this.cookie?{Cookie:this.cookie}:{}),...(data?{"Content-Type":"application/json"}:{})},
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
    const res=await this.request("GET","/api/v1/auth/csrf");
    assert.equal(res.status,200);
    const body=await res.json(); assert(body.token);
    return {[body.headerName]:body.token};
  }
  async post(route,data){
    return this.request("POST","/api/v1/auth/"+route,await this.csrf(),data);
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
    const res=await this.request("POST","/api/v1/auth/login",headers,{username:name,password:secret});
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
    assert.equal((await this.request("GET","/api/v1/auth/session")).status,401);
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
const route="/api/v1/accounts/primary";
const counts="SELECT (SELECT count(*) FROM bank.banking_scope),(SELECT count(*) FROM bank.registered_identity),(SELECT count(*) FROM bank.primary_account),(SELECT count(*) FROM bank.bank_account),(SELECT count(*) FROM bank.ledger_account),(SELECT count(*) FROM bank.journal_entry),(SELECT count(*) FROM bank.journal_posting);\n";
function cleanup(){
  if(!created.size)return;
  assert([...created].every(x=>/^wjacct-[ab]-[0-9a-f]{14}$/.test(x)));
  const names=[...created].map(x=>"'"+x+"'").join(",");
  // Only freshly registered test fixtures with zero postings/journals.
  // Refuse cleanup on any unexpected ledger or account shape.
  assert.equal(psql("migrator",`DO $cleanup$
DECLARE ids uuid[];
BEGIN
 SELECT array_agg(scope_id) INTO ids FROM bank.registered_identity WHERE username IN (${names});
 IF ids IS NULL THEN RETURN; END IF;
 IF EXISTS (SELECT 1 FROM bank.journal_entry WHERE scope_id=ANY(ids))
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
async function readAccount(res,kind,minor){
  assert.equal(res.status,200);
  assert.match(res.headers.get("cache-control")||"",/no-store/i);
  const body=await res.json();
  assert(idPattern.test(body.accountId));
  assert.match(body.publicRef,/^WJ-SIM-[A-Z0-9-]{8,64}$/);
  assert.equal(body.currency,"EUR");assert.equal(body.status,"ACTIVE");
  assert.equal(body.balanceMinor,minor);assert.equal(body.identityKind,kind);
  assert.equal(body.simulated,true);
  return body;
}
async function main(){
  const baseline=psql("migrator",counts);
  assert.equal(psql("migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE version='6' AND success;"),"1");
  log("Flyway V6 aplicada");
  assert.equal(psql("app",`SELECT has_table_privilege(current_user,'bank.primary_account','SELECT'),
    has_table_privilege(current_user,'bank.bank_account','INSERT'),
    has_table_privilege(current_user,'bank.journal_posting','INSERT'),
    has_function_privilege(current_user,'bank.read_primary_account(uuid)','EXECUTE'),
    has_function_privilege(current_user,'bank.ensure_primary_account(uuid)','EXECUTE');`),"f|f|f|t|t");
  log("Runtime utiliza somente funcoes autorizadas");
  // The demo ledger is tested as runtime in a rollback transaction. Force
  // the deferred validations in the restricted role before rollback.
  assert.equal(psql("app",`BEGIN;
SELECT scope_id AS fixture FROM bank.open_demo_scope() \\gset
SELECT account_id IS NULL FROM bank.read_primary_account(:'fixture');
SELECT account_id AS primary_id, balance_minor AS initial FROM bank.ensure_primary_account(:'fixture') \\gset
SELECT :'initial';
SELECT account_id=:'primary_id'::uuid AND balance_minor=2485090 FROM bank.ensure_primary_account(:'fixture');
SET CONSTRAINTS ALL IMMEDIATE;
SELECT account_id=:'primary_id'::uuid AND balance_minor=2485090 FROM bank.read_primary_account(:'fixture');
ROLLBACK;`),"t\n2485090\nt\nt");
  log("Demo recebe exatamente 24850,90 EUR uma vez; validacao diferida e rollback");
  assert.equal(psql("migrator",`BEGIN;
SELECT scope_id AS fixture FROM bank.open_demo_scope() \\gset
SELECT account_id AS opened FROM bank.ensure_primary_account(:'fixture') \\gset
SELECT account_id AS reopened FROM bank.ensure_primary_account(:'fixture') \\gset
SET CONSTRAINTS ALL IMMEDIATE;
SELECT (SELECT count(*) FROM bank.bank_account WHERE scope_id=:'fixture')=1,
       (SELECT count(*) FROM bank.primary_account WHERE scope_id=:'fixture')=1,
       (SELECT count(*) FROM bank.journal_entry WHERE scope_id=:'fixture' AND operation_key='account:opening:primary')=1,
       (SELECT count(*) FROM bank.journal_posting WHERE scope_id=:'fixture')=2,
       (SELECT sum(amount_minor) FROM bank.journal_posting WHERE scope_id=:'fixture' AND side='DEBIT')=2485090,
       (SELECT sum(amount_minor) FROM bank.journal_posting WHERE scope_id=:'fixture' AND side='CREDIT')=2485090;
ROLLBACK;`),"t|t|t|t|t|t");
  log("Credito demo confirmado por um journal e dois postings equilibrados");

  assert.equal(psql("migrator",`BEGIN;
INSERT INTO bank.banking_scope(id,kind,created_at,expires_at)
VALUES (gen_random_uuid(),'DEMO',now()-interval '2 hours',now()-interval '1 hour')
RETURNING id AS expired \\gset
SELECT count(*) FROM bank.ensure_primary_account(:'expired');
SELECT count(*) FROM bank.read_primary_account(:'expired');
SELECT count(*) FROM bank.primary_account WHERE scope_id=:'expired'::uuid;
ROLLBACK;`),"0\n0\n0");
  log("Escopo demo expirado nao abre nem consulta conta");
  const a=new Client(), b=new Client(), anon=new Client();
  const nameA=username("a"),nameB=username("b"),pA=password(),pB=password();
  try {
    assert.equal((await anon.request("GET",route)).status,401);
    assert.equal((await anon.request("POST",route,await anon.csrf())).status,401);
    log("Consulta e abertura sem autenticacao bloqueadas");
    await a.register(nameA,pA);await b.register(nameB,pB);
    const ia=await a.login(nameA,pA),ib=await b.login(nameB,pB);
    assert.notEqual(ia.scopeId,ib.scopeId);
    assert.equal((await a.request("GET",route)).status,404);
    assert.equal((await b.request("GET",route)).status,404);
    assert.equal(psql("migrator",`SELECT count(*) FROM bank.primary_account WHERE scope_id IN ('${ia.scopeId}','${ib.scopeId}');`),"0");
    log("GET nao abre conta nem produz lancamento");
    assert.equal((await a.request("POST",route)).status,403);
    log("Abertura sem CSRF rejeitada");
    const headers=await a.csrf();
    const opened=await Promise.all(Array.from({length:4},()=>a.request("POST",route,headers)));
    const views=await Promise.all(opened.map(res=>readAccount(res,"REGISTERED","0")));
    const first=views[0];
    assert(views.every(v=>v.accountId===first.accountId&&v.publicRef===first.publicRef));
    assert.equal(psql("migrator",`SELECT count(*) FROM bank.bank_account WHERE scope_id='${ia.scopeId}';`),"1");
    assert.equal(psql("migrator",`SELECT count(*) FROM bank.journal_entry WHERE scope_id='${ia.scopeId}';`),"0");
    log("Quatro aberturas concorrentes retornam uma unica conta EUR zerada");
    assert.equal((await b.request("GET",route+"?scopeId="+ia.scopeId)).status,404);
    const second=await readAccount(await b.request("POST",route+"?scopeId="+ia.scopeId,await b.csrf(),{scopeId:ia.scopeId,amountMinor:999999999}),"REGISTERED","0");
    assert.notEqual(second.accountId,first.accountId);
    const owner=await readAccount(await a.request("GET",route+"?scopeId="+ib.scopeId),"REGISTERED","0");
    assert.equal(owner.accountId,first.accountId);
    log("Scope e saldo enviados pelo cliente nao controlam a conta acessada");
    await a.logout();
    assert.equal((await a.request("GET",route)).status,401);
    await a.login(nameA,pA);
    const reopened=await readAccount(await a.request("GET",route),"REGISTERED","0");
    assert.equal(reopened.accountId,first.accountId);
    log("Conta persistente sobrevive a logout e novo login");
    assert.equal(psql("migrator",`UPDATE bank.registered_identity SET enabled=false WHERE username='${nameA}'; SELECT count(*) FROM bank.registered_identity WHERE username='${nameA}' AND NOT enabled;`),"1");
    assert.equal((await a.request("GET",route)).status,401);
    assert.equal((await readAccount(await b.request("GET",route),"REGISTERED","0")).accountId,second.accountId);
    log("Identidade desabilitada perde acesso sem afetar outro cliente");
    await b.logout();
  } finally {cleanup();}
  assert.equal(psql("migrator",counts),baseline);
  log("Nenhum dado financeiro ou identidade de teste persistido");
}
main().catch(error=>{console.error("STOP | "+error.message);process.exitCode=1;});
