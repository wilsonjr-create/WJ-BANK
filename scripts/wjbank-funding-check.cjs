"use strict";
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync, spawn } = require("node:child_process");
const root = path.resolve(__dirname, "..");
let base = "";
const created = new Set();
const nonce = crypto.randomBytes(7).toString("hex");
const username = label => "wjfund-" + label + "-" + nonce;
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
const fundingRoute=route+"/simulation-funding",statementRoute=route+"/statement",transferRoute="/api/v1/transfers";
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const uuid=()=>crypto.randomUUID();
const q=s=>"'"+String(s).replace(/'/g,"''")+"'";
const status=async(res,code,expected)=>{
  assert.equal(res.status,code,"status HTTP: "+res.status+" (esperado "+code+")");
  if(expected!==undefined)assert.equal((await res.json()).code,expected);
};
function docker(args,options={}){
  const r=spawnSync("docker",args,{encoding:"utf8",timeout:120000,...options});
  if(r.error||r.status!==0)throw Error("Docker "+args[0]+": "+(r.error?.message||r.stderr||"falhou").trim());
  return r.stdout.trim();
}
function buildJar(){
  const cwd=path.join(root,"services","banking-core");
  const win=process.platform==="win32";
  console.log("INFO | Empacotando backend para homologacao isolada...");
  const r=spawnSync(win?"cmd.exe":"mvn",win?["/d","/s","/c","mvn.cmd -q -DskipTests package"]:["-q","-DskipTests","package"],
    {cwd,stdio:"inherit",timeout:600000});
  if(r.error||r.status!==0)throw Error("Empacotamento Maven falhou: "+(r.error?.message||r.status));
  const jar=path.join(cwd,"target","banking-core-0.1.0-SNAPSHOT.jar");
  assert(fs.statSync(jar).isFile(),"JAR nao encontrado");
  log("Backend empacotado");
  return jar;
}
function sanitizedEnvironment(values){
  const env={...process.env};
  for(const key of Object.keys(env)){
    if(/^(SPRING_|SERVER_|MANAGEMENT_|WJBANK_|LOGGING_|JAVA_TOOL_OPTIONS$|JDK_JAVA_OPTIONS$|_JAVA_OPTIONS$|CLASSPATH$)/i.test(key))delete env[key];
  }
  env.WJBANK_APP_PASSWORD=values.WJBANK_APP_PASSWORD;
  env.WJBANK_MIGRATOR_PASSWORD=values.WJBANK_MIGRATOR_PASSWORD;
  return env;
}
async function localCheck(){
  const res=await fetch("http://127.0.0.1:8088/actuator/health",{signal:AbortSignal.timeout(5000)});
  assert.equal(res.status,200);assert.equal((await res.json()).status,"UP");
  assert.equal(psql("migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE version='8' AND success;"),"1");
  log("Backend principal UP com Flyway V8 aplicada");
  assert.equal(psql("app",`SELECT current_user,
    has_table_privilege(current_user,'bank.simulation_funding','INSERT'),
    has_table_privilege(current_user,'bank.journal_posting','INSERT'),
    has_function_privilege(current_user,'bank.read_simulation_funding(uuid)','EXECUTE'),
    has_function_privilege(current_user,'bank.claim_simulation_funding(uuid)','EXECUTE');`),"wjbank_app|f|f|t|t");
  log("Banco principal conferido somente por leitura; runtime restrito");
}
async function isolatedCheck(){
  const jar=buildJar();
  const name="wjbank-funding-test-"+crypto.randomBytes(8).toString("hex");
  const values={POSTGRES_DB:"wjbank",POSTGRES_USER:"wjbank_admin",
    POSTGRES_PASSWORD:crypto.randomBytes(32).toString("hex"),
    WJBANK_MIGRATOR_PASSWORD:crypto.randomBytes(32).toString("hex"),
    WJBANK_APP_PASSWORD:crypto.randomBytes(32).toString("hex"),
    POSTGRES_INITDB_ARGS:"--auth-host=scram-sha-256"};
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"wjbank-e2e-"));
  let container,server,serverExited=false,serverPort,serverOutput="",serverError;
  let cleaned=false;
  const commands={
    app:'export PGPASSWORD="$WJBANK_APP_PASSWORD"; exec psql -X -w -h 127.0.0.1 -U wjbank_app -d wjbank -qAt -v ON_ERROR_STOP=1',
    migrator:'export PGPASSWORD="$WJBANK_MIGRATOR_PASSWORD"; exec psql -X -w -h 127.0.0.1 -U wjbank_migrator -d wjbank -qAt -v ON_ERROR_STOP=1'
  };
  const args=role=>["exec","-i",container,"sh","-c",commands[role]];
  const sql=(role,query)=>docker(args(role),{input:query});
  const failSql=(role,query,marker)=>{
    const r=spawnSync("docker",args(role),{input:query,encoding:"utf8",timeout:30000});
    assert(r.status!==0&&(r.stderr||"").includes(marker),"expected "+marker+": "+(r.stderr||"").trim());
  };
  const safeLogs=()=>{
    let s=serverOutput;
    for(const key of ["POSTGRES_PASSWORD","WJBANK_MIGRATOR_PASSWORD","WJBANK_APP_PASSWORD"])s=s.replaceAll(values[key],"[REDACTED]");
    return s.slice(-8000);
  };
  async function cleanup(){
    if(cleaned)return;cleaned=true;
    // Only the child JVM and random container created by this invocation.
    let cleanupError;
    if(server && !serverExited){
      server.kill();
      for(let i=0;i<40&&!serverExited;i++)await wait(100);
      if(!serverExited){
        server.kill("SIGKILL");
        for(let i=0;i<20&&!serverExited;i++)await wait(100);
      }
      if(!serverExited)cleanupError=Error("JVM descartavel nao encerrou; PID "+server.pid);
      else log("Spring Boot de teste encerrado");
    }
    if(container && /^[a-f0-9]{64}$/.test(container)){
      try{docker(["stop","-t","3",container]);log("PostgreSQL descartavel removido");}
      catch(e){cleanupError=Error("Falha na limpeza do container de teste "+name+": "+e.message);}
    }
    try{fs.rmSync(tmp,{recursive:true,force:true});}catch(e){cleanupError??=e;}
    if(cleanupError)throw cleanupError;
  }
  const onSignal=async()=>{
    try{await cleanup();}catch(e){console.error("STOP | "+e.message);}
    process.exit(130);
  };
  process.once("SIGINT",onSignal);process.once("SIGTERM",onSignal);
  try{
    console.log("INFO | Iniciando PostgreSQL descartavel em porta local dinamica...");
    container=docker(["run","--pull=never","--rm","--detach","--name",name,"--label","org.wjbank.test=funding",
        "--publish","127.0.0.1::5432",...Object.keys(values).flatMap(key=>["-e",key]),"postgres:17"],
        {env:{...process.env,...values}});
    assert.match(container,/^[a-f0-9]{64}$/);
    const binding=docker(["port",container,"5432/tcp"]).match(/^127\.0\.0\.1:(\d+)$/);
    assert(binding,"Porta Docker nao esta restrita a loopback");
    const dbPort=Number(binding[1]);assert(dbPort>0&&dbPort<=65535&&dbPort!==5548,"Porta de teste invalida");
    let ready=false;
    for(let i=0;i<60;i++){
      const r=spawnSync("docker",["exec",container,"pg_isready","-h","127.0.0.1","-U","wjbank_admin","-d","wjbank"],
        {encoding:"utf8",timeout:5000});
      if(r.status===0){ready=true;break;}await wait(1000);
    }
    assert(ready,"PostgreSQL descartavel nao iniciou");
    docker(["exec","-i",container,"bash","-s"],{input:fs.readFileSync(path.join(root,"infra","postgres","init","01-roles.sh"),"utf8").replace(/\r\n/g,"\n")});
    log("Banco novo isolado, credenciais temporarias e porta dinamica");
    const url="jdbc:postgresql://127.0.0.1:"+dbPort+"/wjbank";
    server=spawn("java",["-jar",jar,
      "--spring.config.location=classpath:/","--spring.config.name=application","--spring.profiles.active=local",
      "--spring.datasource.url="+url,"--spring.datasource.username=wjbank_app",
      "--spring.flyway.url="+url,"--spring.flyway.user=wjbank_migrator",
      "--spring.flyway.enabled=true","--spring.flyway.clean-disabled=true",
      "--server.address=127.0.0.1","--server.port=0","--logging.level.root=INFO"],
      {cwd:tmp,env:sanitizedEnvironment(values),stdio:["ignore","pipe","pipe"],windowsHide:true});
    // Receive the ephemeral port from the actual Spring Boot/Tomcat output.
    const observe=chunk=>{
      serverOutput=(serverOutput+chunk).slice(-30000);
      const match=serverOutput.match(/Tomcat started on port (\d+)\b/);
      if(match)serverPort=Number(match[1]);
    };
    server.stdout.setEncoding("utf8").on("data",observe);server.stderr.setEncoding("utf8").on("data",observe);
    server.on("error",e=>{serverError=e;serverExited=true;});
    server.on("exit",()=>{serverExited=true;});
    console.log("INFO | Aguardando Spring Boot isolado aplicar V1-V8...");
    ready=false;
    for(let i=0;i<120;i++){
      if(serverExited)throw Error("Spring Boot de teste encerrou: "+(serverError?.message||safeLogs()));
      if(serverPort && serverPort!==8088){
        try{
          base="http://127.0.0.1:"+serverPort;
          const res=await fetch(base+"/actuator/health",{signal:AbortSignal.timeout(1500)});
          ready=res.status===200&&(await res.json()).status==="UP";
          if(ready)break;
        }catch{}
      }
      await wait(1000);
    }
    assert(ready,"Timeout na inicializacao do Spring Boot: "+safeLogs());
    assert.equal(sql("migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE version IN ('1','2','3','4','5','6','7','8') AND success;"),"8");
    assert.equal(sql("migrator","SELECT count(*) FROM bank.banking_scope;"),"0");
    log("Spring Boot real em porta separada aplicou Flyway V1-V8 em banco vazio");
    assert.equal(sql("app",`SELECT current_user,has_table_privilege(current_user,'bank.simulation_funding','INSERT'),
      has_table_privilege(current_user,'bank.journal_entry','INSERT'),has_function_privilege(current_user,'bank.claim_simulation_funding(uuid)','EXECUTE');`),
      "wjbank_app|f|f|t");
    log("Runtime sem escrita direta; concessao por funcao autorizada");

    const a=new Client(),b=new Client(),anon=new Client(),demo=new Client();
    const na=username("a"),nb=username("b"),pa=password(),pb=password();
    await status(await anon.request("GET",fundingRoute),401);
    await status(await anon.request("POST",fundingRoute,await anon.csrf()),401);
    log("Consulta e concessao anonimas bloqueadas");
    await a.register(na,pa);await b.register(nb,pb);
    const ia=await a.login(na,pa),ib=await b.login(nb,pb);
    assert.notEqual(ia.scopeId,ib.scopeId);
    await status(await a.request("GET",fundingRoute),404,"ACCOUNT_NOT_OPEN");
    await status(await a.request("POST",fundingRoute,await a.csrf()),409,"ACCOUNT_NOT_OPEN");
    assert.equal(sql("migrator","SELECT count(*) FROM bank.journal_entry;"),"0");
    log("Cadastro nao abre conta nem concede saldo automaticamente");
    const open=async(client)=>{
      const res=await client.request("POST",route,await client.csrf());
      await status(res,200);const body=await res.json();assert.equal(body.currency,"EUR");
      assert(idPattern.test(body.accountId));return body;
    };
    const av=await open(a),bv=await open(b);
    const bal=async(client)=>{
      const res=await client.request("GET",route);await status(res,200);
      return (await res.json()).balanceMinor;
    };
    assert.equal(av.balanceMinor,"0");assert.equal(bv.balanceMinor,"0");
    const available=await a.request("GET",fundingRoute);
    await status(available,200);assert.match(available.headers.get("cache-control")||"",/no-store/i);
    const info=await available.json();assert.equal(info.status,"AVAILABLE");assert.equal(info.amountMinor,"1000000");
    assert.equal(info.simulated,true);assert.equal(await bal(a),"0");
    log("GET informa saldo ficticio disponivel sem creditar conta");
    await status(await a.request("POST",fundingRoute),403);
    await status(await a.request("POST",fundingRoute,await a.csrf(),{amountMinor:"999999999",scopeId:ib.scopeId}),400,"FUNDING_NO_INPUT_ALLOWED");
    await status(await a.request("POST",fundingRoute+"?scopeId="+ib.scopeId,await a.csrf()),400,"FUNDING_NO_INPUT_ALLOWED");
    assert.equal(await bal(a),"0");assert.equal(await bal(b),"0");
    log("CSRF obrigatorio; valor e escopo enviados pelo cliente rejeitados");
    const demoRes=await demo.post("demo");await status(demoRes,201);
    const demoAccount=await open(demo);assert.equal(demoAccount.balanceMinor,"2485090");
    await status(await demo.request("GET",fundingRoute),403);
    await status(await demo.request("POST",fundingRoute,await demo.csrf()),403);
    log("Demo permanece isolada e conserva o saldo original");
    const claim=async(client,headers)=>{const res=await client.request("POST",fundingRoute,headers||await client.csrf());await status(res,200);
      assert.match(res.headers.get("cache-control")||"",/no-store/i);
      const body=await res.json();assert.equal(body.status,"CLAIMED");assert.equal(body.amountMinor,"1000000");
      assert.equal(body.currency,"EUR");assert.equal(body.simulated,true);assert(idPattern.test(body.fundingId));return body;};
    const h=await a.csrf();
    const receipts=await Promise.all(Array.from({length:4},()=>claim(a,h)));
    const grant=receipts[0];
    assert(receipts.every(r=>r.fundingId===grant.fundingId&&r.recordedAt===grant.recordedAt));
    assert.equal(receipts.filter(r=>r.replayed===false).length,1);
    assert.equal(receipts.filter(r=>r.replayed===true).length,3);
    assert.equal(await bal(a),"1000000");assert.equal(await bal(b),"0");
    log("Quatro concessoes concorrentes creditam EUR 10.000 uma unica vez");
    const send=async(client,recipient,minor,key)=>{
      const res=await client.request("POST",transferRoute,{...await client.csrf(),"Idempotency-Key":key},{recipientRef:recipient,amountMinor:minor});
      await status(res,200);const receipt=await res.json();assert.equal(receipt.amountMinor,minor);assert.equal(receipt.simulated,true);
      assert(idPattern.test(receipt.transferId));return receipt;
    };
    const key=uuid(),first=await send(a,bv.publicRef,"12500",key);
    assert.equal(first.replayed,false);
    const replay=await send(a,bv.publicRef,"12500",key);
    assert.equal(replay.replayed,true);assert.equal(replay.transferId,first.transferId);
    assert.equal(await bal(a),"987500");assert.equal(await bal(b),"12500");
    const again=await claim(a);assert.equal(again.fundingId,grant.fundingId);assert.equal(again.replayed,true);
    assert.equal(await bal(a),"987500");
    log("Transferencia HTTP real no sandbox, repeticao idempotente e sem recarga apos gasto");
    sql("migrator",`UPDATE bank.bank_account SET status='FROZEN' WHERE scope_id=${q(ib.scopeId)};`);
    await status(await b.request("POST",fundingRoute,await b.csrf()),409,"ACCOUNT_UNAVAILABLE");
    sql("migrator",`UPDATE bank.bank_account SET status='ACTIVE' WHERE scope_id=${q(ib.scopeId)};`);
    const bg=await claim(b);assert.notEqual(bg.fundingId,grant.fundingId);assert.equal(bg.replayed,false);
    assert.equal(await bal(b),"1012500");assert.equal(await bal(a),"987500");
    log("Conta congelada nao recebe concessao; segundo cliente tem concessao propria");
    const statement=async client=>{
      const res=await client.request("GET",statementRoute);await status(res,200);
      const body=await res.json();assert.equal(body.currency,"EUR");assert.equal(body.simulated,true);return body.movements;
    };
    const am=await statement(a),bm=await statement(b);
    const sum=items=>items.reduce((acc,m)=>acc+BigInt(m.amountMinor),0n).toString();
    assert.equal(sum(am),"987500");assert.equal(sum(bm),"1012500");assert.equal(am.length,2);assert.equal(bm.length,2);
    assert(am.some(m=>m.operationType==="SIMULATION_FUNDING"&&m.amountMinor==="1000000"));
    assert(am.some(m=>m.operationType==="INTERNAL_TRANSFER"&&m.amountMinor==="-12500"&&m.transferId===first.transferId));
    assert(bm.some(m=>m.operationType==="INTERNAL_TRANSFER"&&m.amountMinor==="12500"&&m.transferId===first.transferId));
    log("Extratos HTTP isolados conciliam saldo, concessao e transferencia");
    assert.equal(sql("migrator",`SELECT (SELECT count(*) FROM bank.simulation_funding),
       (SELECT count(*) FROM bank.journal_entry WHERE operation_type='SIMULATION_FUNDING'),
       (SELECT count(*) FROM bank.journal_posting p JOIN bank.journal_entry j ON j.id=p.journal_entry_id WHERE j.operation_type='SIMULATION_FUNDING'),
       (SELECT count(*) FROM bank.internal_transfer);`),"2|2|4|1");
    log("Duas concessoes, dois journals de concessao e quatro postings; uma transferencia");
    await a.logout();await a.login(na,pa);
    const after=await a.request("GET",fundingRoute);await status(after,200);
    const saved=await after.json();assert.equal(saved.fundingId,grant.fundingId);assert.equal(await bal(a),"987500");
    sql("migrator",`UPDATE bank.registered_identity SET enabled=false WHERE scope_id=${q(ib.scopeId)};`);
    await status(await b.request("POST",fundingRoute,await b.csrf()),401,"SCOPE_INACTIVE");
    assert.equal(await bal(a),"987500");
    log("Concessao persistente apos novo login; identidade desabilitada sem acesso");
    failSql("migrator","UPDATE bank.simulation_funding SET amount_minor=1;","WJBANK_LEDGER_IMMUTABLE");
    const orphan=uuid();
    failSql("migrator",`BEGIN;
INSERT INTO bank.journal_entry(id,scope_id,operation_key,operation_type) VALUES(${q(orphan)},${q(ia.scopeId)},'fixture:funding:orphan','SIMULATION_FUNDING');
INSERT INTO bank.journal_posting(id,scope_id,journal_entry_id,ledger_account_id,side,amount_minor)
SELECT gen_random_uuid(),l.scope_id,${q(orphan)},l.id,CASE WHEN l.kind='FUNDING_CLEARING' THEN 'DEBIT' ELSE 'CREDIT' END,1000000
FROM bank.ledger_account l WHERE l.scope_id=${q(ia.scopeId)} AND l.kind IN ('FUNDING_CLEARING','CUSTOMER_LIABILITY');
SET CONSTRAINTS ALL IMMEDIATE; ROLLBACK;`,"WJBANK_SIMULATION_FUNDING_UNLINKED");
    log("Registro imutavel e journal de concessao sem registro rejeitado");
    const hash="$2a$12$"+"A".repeat(53);
    failSql("migrator",`BEGIN;
SELECT bank.create_registered_identity('funding-shape-fixture',${q(hash)}) AS fixture \\gset
SELECT account_id AS fixture_account FROM bank.ensure_primary_account(:'fixture') \\gset
SELECT funding_id AS grant_id FROM bank.claim_simulation_funding(:'fixture') \\gset
SET CONSTRAINTS bank.simulation_funding_must_match IMMEDIATE;
INSERT INTO bank.journal_posting(id,scope_id,journal_entry_id,ledger_account_id,side,amount_minor)
SELECT gen_random_uuid(),l.scope_id,f.journal_id,l.id,CASE WHEN l.kind='FUNDING_CLEARING' THEN 'DEBIT' ELSE 'CREDIT' END,1
FROM bank.simulation_funding f JOIN bank.ledger_account l ON l.scope_id=f.scope_id
WHERE f.id=:'grant_id'::uuid AND l.kind IN ('FUNDING_CLEARING','CUSTOMER_LIABILITY');
SET CONSTRAINTS ALL IMMEDIATE; ROLLBACK;`,"WJBANK_SIMULATION_FUNDING_SHAPE_INVALID");
    assert.equal(sql("migrator","SELECT count(*) FROM bank.simulation_funding;"),"2");
    log("Postings extras apos validacao antecipada rejeitados e rollback confirmado");
    await a.logout();await demo.logout();
    log("Homologacao de ponta a ponta concluida somente na base descartavel");
  } catch(e){
    if(serverExited&&serverOutput)console.error(safeLogs());
    throw e;
  } finally{
    process.removeListener("SIGINT",onSignal);process.removeListener("SIGTERM",onSignal);
    await cleanup();
  }
}
async function main(){
  const mode=process.argv[2]||"isolated";
  if(mode==="local")await localCheck();
  else if(mode==="isolated")await isolatedCheck();
  else throw Error("Use isolated (padrao) ou local");
}
main().catch(e=>{console.error("STOP | "+e.message);process.exitCode=1;});
