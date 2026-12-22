"use strict";
const homTarget=require("./wjbank-homologation-target.cjs");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync, spawn } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const base = "http://127.0.0.1:8088";
const created = new Set();
const nonce = crypto.randomBytes(7).toString("hex");
const username = label => "wjxfer-" + label + "-" + nonce;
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
const counts="SELECT (SELECT count(*) FROM bank.banking_scope),(SELECT count(*) FROM bank.registered_identity),(SELECT count(*) FROM bank.primary_account),(SELECT count(*) FROM bank.bank_account),(SELECT count(*) FROM bank.ledger_account),(SELECT count(*) FROM bank.journal_entry),(SELECT count(*) FROM bank.journal_posting),(SELECT count(*) FROM bank.internal_transfer);\n";
function cleanup(){
  if(!created.size)return;
  assert([...created].every(x=>/^wjxfer-[ab]-[0-9a-f]{14}$/.test(x)));
  const names=[...created].map(x=>"'"+x+"'").join(",");
  // Only freshly registered test fixtures with zero postings/journals.
  // Refuse cleanup on any unexpected ledger or account shape.
  assert.equal(psql("migrator",`DO $cleanup$
DECLARE ids uuid[];
BEGIN
 SELECT array_agg(scope_id) INTO ids FROM bank.registered_identity WHERE username IN (${names});
 IF ids IS NULL THEN RETURN; END IF;
 IF EXISTS (SELECT 1 FROM bank.internal_transfer WHERE sender_scope_id=ANY(ids) OR recipient_scope_id=ANY(ids))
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
const transferRoute="/api/v1/transfers";
const statementRoute="/api/v1/accounts/primary/statement";
const uuid=()=>crypto.randomUUID();
const ref=id=>"WJ-SIM-"+id.toUpperCase();
const q=s=>"'"+String(s).replace(/'/g,"''")+"'";
function docker(args,options={}){
  const r=spawnSync("docker",args,{encoding:"utf8",timeout:120000,...options});
  if(r.error||r.status!==0)throw Error("Docker "+args[0]+": "+(r.error?.message||r.stderr||"falhou").trim());
  return r.stdout.trim();
}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function isolatedDatabase(){
  const name="wjbank-transfer-test-"+crypto.randomBytes(8).toString("hex");
  const values={POSTGRES_DB:"wjbank",POSTGRES_USER:"wjbank_admin",
    POSTGRES_PASSWORD:crypto.randomBytes(32).toString("hex"),
    WJBANK_MIGRATOR_PASSWORD:crypto.randomBytes(32).toString("hex"),
    WJBANK_APP_PASSWORD:crypto.randomBytes(32).toString("hex"),
    POSTGRES_INITDB_ARGS:"--auth-host=scram-sha-256"};
  let container;
  const commands={
    app:'export PGPASSWORD="$WJBANK_APP_PASSWORD"; exec psql -X -w -h 127.0.0.1 -U wjbank_app -d wjbank -qAt -v ON_ERROR_STOP=1',
    migrator:'export PGPASSWORD="$WJBANK_MIGRATOR_PASSWORD"; exec psql -X -w -h 127.0.0.1 -U wjbank_migrator -d wjbank -qAt -v ON_ERROR_STOP=1'
  };
  const args=role=>["exec","-i",container,"sh","-c",commands[role]];
  const sql=(role,query)=>docker(args(role),{input:query});
  const failing=(role,query,marker)=>{
    const r=spawnSync("docker",args(role),{input:query,encoding:"utf8",timeout:30000});
    assert(r.status!==0 && (r.stderr||"").includes(marker),"expected "+marker+": "+(r.stderr||"").trim());
  };
  const concurrent=(role,query)=>new Promise((resolve,reject)=>{
    const child=spawn("docker",args(role),{stdio:["pipe","pipe","pipe"]});
    let out="",err="";
    const timer=setTimeout(()=>{child.kill();reject(Error("Timeout em operacao concorrente"));},30000);
    child.stdout.setEncoding("utf8").on("data",s=>out+=s);
    child.stderr.setEncoding("utf8").on("data",s=>err+=s);
    child.on("error",e=>{clearTimeout(timer);reject(e);});
    child.on("close",code=>{clearTimeout(timer);code===0?resolve(out.trim()):reject(Error(err.trim()||"SQL concorrente falhou"));});
    child.stdin.on("error",()=>{});
    child.stdin.end(query);
  });
  try {
    container=docker(["run","--pull=never","--rm","--detach","--network","none","--name",name,
      "--label","org.wjbank.test=transfer",...Object.keys(values).flatMap(key=>["-e",key]),"postgres:17"],
      {env:{...process.env,...values}});
    assert.match(container,/^[a-f0-9]{64}$/);
    let ready=false;
    for(let i=0;i<60;i++){
      const r=spawnSync("docker",["exec",container,"pg_isready","-h","127.0.0.1","-U","wjbank_admin","-d","wjbank"],{encoding:"utf8",timeout:5000});
      if(r.status===0){ready=true;break;}await wait(1000);
    }
    assert(ready,"PostgreSQL descartavel nao iniciou");
    docker(["exec","-i",container,"bash","-s"],{input:fs.readFileSync(path.join(root,"infra","postgres","init","01-roles.sh"),"utf8").replace(/\r\n/g,"\n")});
    const dir=path.join(root,"services","banking-core","src","main","resources","db","migration");
    const migrations=fs.readdirSync(dir).filter(f=>/^V[1-7]__.*\.sql$/.test(f)).sort();
    assert.equal(migrations.length,7);
    for(const file of migrations)sql("migrator","BEGIN;\n"+fs.readFileSync(path.join(dir,file),"utf8")+"\nCOMMIT;\n");
    log("PostgreSQL descartavel isolado criado; V1-V7 executadas");
    assert.equal(sql("app",`SELECT has_table_privilege(current_user,'bank.internal_transfer','INSERT'),
      has_table_privilege(current_user,'bank.journal_posting','INSERT'),
      has_function_privilege(current_user,'bank.execute_internal_transfer(uuid,text,bigint,uuid)','EXECUTE'),
      has_function_privilege(current_user,'bank.read_primary_statement(uuid)','EXECUTE');`),"f|f|t|t");
    log("Runtime sem escrita direta de transferencias e journal");
    const hash="$2a$12$"+"A".repeat(53);
    const a=sql("app",`SELECT bank.create_registered_identity('fixture-a',${q(hash)});`);
    const b=sql("app",`SELECT bank.create_registered_identity('fixture-b',${q(hash)});`);
    assert(idPattern.test(a)&&idPattern.test(b)&&a!==b);
    const open=id=>sql("app",`SELECT public_ref FROM bank.ensure_primary_account(${q(id)});`);
    const ar=open(a),br=open(b);
    const balance=id=>sql("app",`SELECT balance_minor FROM bank.read_primary_account(${q(id)});`);
    assert.equal(balance(a),"0");assert.equal(balance(b),"0");
    // Privileged seed exclusively in the disposable database, not an API.
    sql("migrator",`BEGIN;
INSERT INTO bank.ledger_account(id,scope_id,kind) VALUES(gen_random_uuid(),${q(a)},'FUNDING_CLEARING');
INSERT INTO bank.journal_entry(id,scope_id,operation_key,operation_type)
VALUES(gen_random_uuid(),${q(a)},'fixture:funding','OPENING_FUNDING');
INSERT INTO bank.journal_posting(id,scope_id,journal_entry_id,ledger_account_id,side,amount_minor)
SELECT gen_random_uuid(),l.scope_id,j.id,l.id,CASE WHEN l.kind='FUNDING_CLEARING' THEN 'DEBIT' ELSE 'CREDIT' END,10000
FROM bank.ledger_account l JOIN bank.journal_entry j ON j.scope_id=l.scope_id
WHERE l.scope_id=${q(a)} AND j.operation_key='fixture:funding';
COMMIT;`);
    assert.equal(balance(a),"10000");
    const query=(sender,recipient,amount,key)=>`SELECT result_code,coalesce(transfer_id::text,''),replayed FROM bank.execute_internal_transfer(${q(sender)},${q(recipient)},${amount},${q(key)});\n`;
    const key=uuid();
    const repeated=await Promise.all(Array.from({length:4},()=>concurrent("app",query(a,br,2500,key))));
    const result=repeated.map(s=>s.split("|"));
    assert(result.every(r=>r[0]==="COMPLETED"&&idPattern.test(r[1])&&r[1]===result[0][1]));
    assert.equal(result.filter(r=>r[2]==="f").length,1);
    assert.equal(result.filter(r=>r[2]==="t").length,3);
    assert.equal(balance(a),"7500");assert.equal(balance(b),"2500");
    log("Quatro requisicoes concorrentes com a mesma chave debitam uma vez");
    assert.equal(sql("app",query(a,br,2501,key)),"IDEMPOTENCY_CONFLICT||f");
    assert.equal(sql("app",query(a,ar,2500,key)),"IDEMPOTENCY_CONFLICT||f");
    log("Chave reutilizada com valor ou destinatario diferente rejeitada");
    const race=await Promise.all([concurrent("app",query(a,br,5000,uuid())),concurrent("app",query(a,br,5000,uuid()))]);
    assert.equal(race.filter(s=>s.startsWith("COMPLETED|")).length,1);
    assert.equal(race.filter(s=>s==="INSUFFICIENT_FUNDS||f").length,1);
    assert.equal(balance(a),"2500");assert.equal(balance(b),"7500");
    log("Debitos concorrentes distintos nao deixam saldo negativo");
    assert(sql("app",query(b,ar,1000,uuid())).startsWith("COMPLETED|"));
    assert.equal(balance(a),"3500");assert.equal(balance(b),"6500");
    assert.equal(sql("migrator",`SELECT count(*) FROM bank.internal_transfer;`),"3");
    assert.equal(sql("migrator",`SELECT count(*) FROM bank.journal_entry WHERE operation_type='INTERNAL_TRANSFER';`),"6");
    assert.equal(sql("migrator",`SELECT count(*) FROM bank.journal_posting p JOIN bank.journal_entry j ON j.id=p.journal_entry_id WHERE j.operation_type='INTERNAL_TRANSFER';`),"12");
    assert.equal(sql("migrator",`SELECT coalesce(sum(CASE p.side WHEN 'DEBIT' THEN p.amount_minor ELSE -p.amount_minor END),0)
        FROM bank.journal_posting p JOIN bank.ledger_account l ON l.id=p.ledger_account_id WHERE l.kind='TRANSFER_CLEARING';`),"0");
    log("Tres transferencias, seis journals, doze postings e compensacao global zero");
    assert.equal(sql("app",`SELECT count(*),sum(amount_minor) FROM bank.read_primary_statement(${q(a)});`),"4|3500");
    assert.equal(sql("app",`SELECT count(*),sum(amount_minor) FROM bank.read_primary_statement(${q(b)});`),"3|6500");
    assert.equal(sql("app",`SELECT count(*) FROM bank.read_primary_statement(${q(uuid())});`),"0");
    log("Extratos isolados reconciliam com o saldo de cada titular");
    assert.equal(sql("app",query(a,ar,1,uuid())),"SELF_TRANSFER||f");
    const d=sql("app","SELECT scope_id FROM bank.open_demo_scope();"),dr=open(d);
    assert.equal(sql("app",query(d,ar,1,uuid())),"SENDER_INACTIVE||f");
    assert.equal(sql("app",query(a,dr,1,uuid())),"RECIPIENT_UNAVAILABLE||f");
    assert.equal(sql("app",query(a,ref(uuid()),1,uuid())),"RECIPIENT_UNAVAILABLE||f");
    sql("migrator",`UPDATE bank.bank_account SET status='FROZEN' WHERE scope_id=${q(b)};`);
    assert.equal(sql("app",query(a,br,1,uuid())),"RECIPIENT_UNAVAILABLE||f");
    assert.equal(sql("app",query(b,ar,1,uuid())),"SENDER_ACCOUNT_UNAVAILABLE||f");
    sql("migrator",`UPDATE bank.bank_account SET status='ACTIVE' WHERE scope_id=${q(b)};`);
    sql("migrator",`UPDATE bank.registered_identity SET enabled=false WHERE scope_id=${q(b)};`);
    assert.equal(sql("app",query(a,br,1,uuid())),"RECIPIENT_UNAVAILABLE||f");
    assert.equal(sql("app",query(b,ar,1,uuid())),"SENDER_INACTIVE||f");
    sql("migrator",`UPDATE bank.registered_identity SET enabled=true WHERE scope_id=${q(b)};`);
    log("Demo, conta propria, inexistente, congelada e identidade desabilitada bloqueadas");
    assert.equal(sql("migrator","SELECT count(*) FROM bank.internal_transfer;"),"3");
    failing("migrator","UPDATE bank.internal_transfer SET amount_minor=1;","WJBANK_LEDGER_IMMUTABLE");
    const orphan=uuid();
    failing("migrator",`BEGIN;
INSERT INTO bank.journal_entry(id,scope_id,operation_key,operation_type) VALUES(${q(orphan)},${q(a)},'fixture:orphan','INTERNAL_TRANSFER');
INSERT INTO bank.journal_posting(id,scope_id,journal_entry_id,ledger_account_id,side,amount_minor)
SELECT gen_random_uuid(),l.scope_id,${q(orphan)},l.id,CASE WHEN l.kind='CUSTOMER_LIABILITY' THEN 'DEBIT' ELSE 'CREDIT' END,1
FROM bank.ledger_account l WHERE l.scope_id=${q(a)} AND l.kind IN ('CUSTOMER_LIABILITY','TRANSFER_CLEARING');
SET CONSTRAINTS ALL IMMEDIATE; ROLLBACK;`,"WJBANK_TRANSFER_JOURNAL_UNLINKED");
    log("Registro imutavel e journal de transferencia sem par rejeitado");
    failing("migrator",`BEGIN;
SELECT transfer_id AS transfer FROM bank.execute_internal_transfer(${q(a)},${q(br)},1,${q(uuid())}) \\gset
SET CONSTRAINTS bank.transfer_must_match IMMEDIATE;
INSERT INTO bank.journal_posting(id,scope_id,journal_entry_id,ledger_account_id,side,amount_minor)
SELECT gen_random_uuid(),l.scope_id,t.sender_journal_id,l.id,CASE WHEN l.kind='CUSTOMER_LIABILITY' THEN 'DEBIT' ELSE 'CREDIT' END,1
FROM bank.internal_transfer t JOIN bank.ledger_account l ON l.scope_id=t.sender_scope_id
WHERE t.id=:'transfer'::uuid AND l.kind IN ('CUSTOMER_LIABILITY','TRANSFER_CLEARING');
SET CONSTRAINTS ALL IMMEDIATE; ROLLBACK;`,"WJBANK_TRANSFER_SHAPE_INVALID");
    assert.equal(balance(a),"3500");assert.equal(balance(b),"6500");
    assert.equal(sql("migrator","SELECT count(*) FROM bank.internal_transfer;"),"3");
    log("Postings extras apos validacao antecipada rejeitados e transacao desfeita");
  } finally {
    if(container && /^[a-f0-9]{64}$/.test(container)){
      // Container ID was returned by this invocation; --rm removes its anonymous data volume.
      docker(["stop","-t","3",container]);
      log("PostgreSQL de teste descartado; banco principal intocado");
    }
  }
}
async function localHttp(){
  const baseline=psql("migrator",counts);
  assert.equal(psql("migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE version='7' AND success;"),"1");
  log("Flyway V7 aplicada no banco local");
  const a=new Client(),b=new Client(),anon=new Client();
  const na=username("a"),nb=username("b"),pa=password(),pb=password();
  try{
    assert.equal((await anon.request("GET",statementRoute)).status,401);
    assert.equal((await anon.request("POST",transferRoute,await anon.csrf(),{recipientRef:ref(uuid()),amountMinor:"1"})).status,401);
    log("Extrato e transferencia anonimos bloqueados");
    await a.register(na,pa);await b.register(nb,pb);
    const ia=await a.login(na,pa),ib=await b.login(nb,pb);
    const openedA=await a.request("POST",route,await a.csrf());
    const openedB=await b.request("POST",route,await b.csrf());
    assert.equal(openedA.status,200);assert.equal(openedB.status,200);
    const av=await openedA.json(),bv=await openedB.json();
    assert.equal(av.balanceMinor,"0");assert.equal(bv.balanceMinor,"0");
    const data={recipientRef:bv.publicRef,amountMinor:"100",senderScopeId:ib.scopeId};
    assert.equal((await a.request("POST",transferRoute,{"Idempotency-Key":uuid()},data)).status,403);
    log("Transferencia sem CSRF bloqueada");
    const headers={...await a.csrf(),"Idempotency-Key":uuid()};
    const malformed=await a.request("POST",transferRoute,headers,{...data,amountMinor:"1.99"});
    assert.equal(malformed.status,400);
    assert.equal((await malformed.json()).code,"INVALID_TRANSFER");
    const invalidKey=await a.request("POST",transferRoute,{...headers,"Idempotency-Key":"short"},data);
    assert.equal(invalidKey.status,400);
    log("Valor inexato e chave invalida rejeitados pela API");
    const insufficient=await a.request("POST",transferRoute,headers,data);
    assert.equal(insufficient.status,409);assert.equal((await insufficient.json()).code,"INSUFFICIENT_FUNDS");
    const self=await a.request("POST",transferRoute,{...headers,"Idempotency-Key":uuid()},{recipientRef:av.publicRef,amountMinor:"1"});
    assert.equal(self.status,400);assert.equal((await self.json()).code,"SELF_TRANSFER");
    log("API aplica saldo insuficiente e bloqueio de transferencia propria");
    const statement=await a.request("GET",statementRoute+"?scopeId="+ib.scopeId);
    assert.equal(statement.status,200);assert.match(statement.headers.get("cache-control")||"",/no-store/);
    assert.deepEqual(await statement.json(),{currency:"EUR",simulated:true,movements:[]});
    assert.equal(psql("migrator",`SELECT count(*) FROM bank.internal_transfer WHERE sender_scope_id IN (${q(ia.scopeId)},${q(ib.scopeId)}) OR recipient_scope_id IN (${q(ia.scopeId)},${q(ib.scopeId)});`),"0");
    log("Extrato autenticado sem dados inventados e sem lancamentos rejeitados");
    await a.logout();await b.logout();
  } finally {cleanup();}
  assert.equal(psql("migrator",counts),baseline);
  log("Nenhum dado financeiro ou identidade de teste persistido no banco local");
}
async function main(){await isolatedDatabase();await localHttp();}
main().catch(e=>{console.error("STOP | "+e.message);process.exitCode=1;});
