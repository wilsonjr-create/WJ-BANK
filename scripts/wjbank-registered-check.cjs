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
const username = label => "wjtest-" + label + "-" + nonce;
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
  assert.equal(r.status,0,"database assertion failed");
  return r.stdout.trim();
}
function cleanup(){
  if(!created.size)return;
  assert([...created].every(x=>/^wjtest-[ab]-[0-9a-f]{14}$/.test(x)));
  const names=[...created].map(x=>"'"+x+"'").join(",");
  const sql=`DO $cleanup$
DECLARE ids uuid[];
BEGIN
 SELECT array_agg(scope_id) INTO ids FROM bank.registered_identity WHERE username IN (${names});
 IF ids IS NULL THEN RETURN; END IF;
 IF EXISTS (SELECT 1 FROM bank.bank_account WHERE scope_id=ANY(ids))
    OR EXISTS (SELECT 1 FROM bank.ledger_account WHERE scope_id=ANY(ids))
    OR EXISTS (SELECT 1 FROM bank.journal_entry WHERE scope_id=ANY(ids)) THEN
    RAISE EXCEPTION 'WJBANK_TEST_CLEANUP_REFUSED_FINANCIAL_RECORDS';
 END IF;
 DELETE FROM bank.registered_identity WHERE username IN (${names}) AND scope_id=ANY(ids);
 DELETE FROM bank.banking_scope WHERE kind='REGISTERED' AND id=ANY(ids);
 IF EXISTS (SELECT 1 FROM bank.banking_scope WHERE id=ANY(ids)) THEN
    RAISE EXCEPTION 'WJBANK_TEST_CLEANUP_INCOMPLETE';
 END IF;
END;
$cleanup$;
SELECT count(*) FROM bank.registered_identity WHERE username IN (${names});
`;
  assert.equal(psql("migrator",sql),"0");
  log("Identidades de teste removidas sem tocar em contas ou journals");
}
async function main(){
  const a=new Client(),b=new Client(),c=new Client();
  const nameA=username("a"),nameB=username("b"),pA=password(),pB=password();
  try {
    assert.equal(psql("migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE version IN ('4','5') AND success;\n"),"2");
    log("Flyway V4/V5 aplicadas");
    assert.equal(psql("app","SELECT has_table_privilege(current_user,'bank.registered_identity','SELECT'),has_table_privilege(current_user,'bank.registered_identity','INSERT'),has_table_privilege(current_user,'bank.journal_entry','INSERT');\n"),"f|f|f");
    log("Runtime sem acesso direto a credenciais ou journal");
    assert.equal((await a.request("POST","/api/v1/auth/register",{}, {username:nameA,password:pA})).status,403);
    log("Cadastro sem CSRF bloqueado");
    assert.equal((await a.post("register",{username:nameA,password:"short"})).status,400);
    log("Senha invalida rejeitada");
    const initialRegistered=Number(psql("migrator","SELECT count(*) FROM bank.banking_scope WHERE kind='REGISTERED';\n"));
    await a.register(nameA.toUpperCase(),pA);
    await b.register(nameB,pB);
    log("Dois clientes registrados com aliases canonicos");
    assert.equal((await a.post("register",{username:nameA,password:pA})).status,409);
    assert.equal(Number(psql("migrator","SELECT count(*) FROM bank.banking_scope WHERE kind='REGISTERED';\n")),initialRegistered+2);
    log("Alias duplicado rejeitado sem criar escopo orfao");
    assert.equal(psql("migrator",`SELECT count(*) FROM bank.registered_identity WHERE username IN ('${nameA}','${nameB}') AND password_hash ~ '^\\$2[aby]\\$12\\$[./A-Za-z0-9]{53}$';\n`),"2");
    log("Somente hashes bcrypt com custo 12 armazenados");
    assert.equal((await a.post("login",{username:nameA,password:password()})).status,401);
    assert.equal((await c.post("login",{username:username("missing"),password:password()})).status,401);
    log("Credenciais incorretas e usuario ausente rejeitados");
    const one=await a.login(nameA,pA),two=await b.login(nameB,pB);
    assert.notEqual(one.scopeId,two.scopeId);
    log("Login com cookies seguros, rotacao e escopos distintos");
    assert.equal((await a.post("demo")).status,409);
    log("Troca implicita de identidade bloqueada");
    assert.equal((await a.request("GET","/api/v1/auth/session")).status,200);
    await a.logout();
    assert.equal((await b.request("GET","/api/v1/auth/session")).status,200);
    const reopened=await a.login(nameA,pA);
    assert.equal(reopened.scopeId,one.scopeId);
    log("Logout isolado e novo login retorna o mesmo cliente persistente");
    await a.logout();await b.logout();
    const missing=username("limit");
    for(let i=0;i<5;i++) assert.equal((await c.post("login",{username:missing,password:password()})).status,401);
    const limited=await c.post("login",{username:missing,password:password()});
    assert.equal(limited.status,429); assert(limited.headers.has("retry-after"));
    log("Limite de tentativas responde 429");
  } finally { cleanup(); }
}
main().catch(error=>{console.error("STOP | "+error.message);process.exitCode=1;});
