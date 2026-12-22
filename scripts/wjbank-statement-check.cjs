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
const prefix=String(crypto.randomInt(0,10000000000)).padStart(10,"0");
const username=label=>{const digits=prefix+String(label).padStart(2,"0");return "wj-"+digits.slice(0,4)+"-"+digits.slice(4,8)+"-"+digits.slice(8);};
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
 assert.equal(psql("migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE version='10' AND success;"),"1");
 assert.equal(psql("app",`SELECT current_user,has_table_privilege(current_user,'bank.journal_entry','SELECT'),has_table_privilege(current_user,'bank.journal_posting','SELECT'),has_table_privilege(current_user,'bank.saved_recipient','SELECT'),has_function_privilege(current_user,'bank.query_primary_statement(uuid,date,date,text,text,bigint,bigint,text,integer,integer,timestamptz)','EXECUTE');`),"wjbank_app|f|f|f|t");
 log("Flyway V10 e privilegios do extrato verificados sem alterar dados");
}
async function isolatedCheck(){
  const jar=buildJar();
  const name="wjbank-statement-test-"+crypto.randomBytes(8).toString("hex");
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
    console.log("INFO | Aguardando Spring Boot isolado aplicar V1-V10...");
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
    assert.equal(sql("migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE version IN ('1','2','3','4','5','6','7','8','9','10') AND success;"),"10");
    assert.equal(sql("migrator","SELECT count(*) FROM bank.banking_scope;"),"0");
    log("Spring Boot real aplicou Flyway V1-V10 em banco vazio");
    assert.equal(sql("app",`SELECT current_user,has_table_privilege(current_user,'bank.journal_entry','SELECT'),has_table_privilege(current_user,'bank.journal_posting','SELECT'),has_table_privilege(current_user,'bank.saved_recipient','SELECT'),has_function_privilege(current_user,'bank.query_primary_statement(uuid,date,date,text,text,bigint,bigint,text,integer,integer,timestamptz)','EXECUTE');`),"wjbank_app|f|f|f|t");
    log("Runtime sem leitura direta de ledger e agenda; funcao autorizada");
    const endpoint=route+"/statement/query",a=new Client(),b=new Client(),c=new Client(),anon=new Client(),demo=new Client();
    const payload={from:"",to:"",direction:"ALL",operation:"ALL",minMinor:"",maxMinor:"",query:"",offset:0,limit:25,asOf:null};
    const query=async(client,filters={})=>client.request("POST",endpoint,await client.csrf(),{...payload,...filters});
    const read=async(client,filters={})=>{const res=await query(client,filters);await status(res,200);assert.match(res.headers.get("cache-control")||"",/no-store/i);const body=await res.json();assert.equal(body.simulated,true);assert.equal(body.currency,"EUR");return body;};
    const open=async client=>{const res=await client.request("POST",route,await client.csrf());await status(res,200);return res.json();};
    const send=async(client,recipient,amountMinor)=>{const res=await client.request("POST",transferRoute,{...await client.csrf(),"Idempotency-Key":uuid()},{recipientRef:recipient,amountMinor});await status(res,200);return res.json();};
    await status(await query(anon),401);
    const na=username(1),nb=username(2),nc=username(3),pa=password(),pb=password(),pc=password();
    await a.register(na,pa);await b.register(nb,pb);await c.register(nc,pc);
    const ia=await a.login(na,pa),ib=await b.login(nb,pb),ic=await c.login(nc,pc);
    await status(await query(a),404,"PRIMARY_ACCOUNT_NOT_OPEN");await status(await a.request("POST",endpoint,{},payload),403);
    const av=await open(a),bv=await open(b),cv=await open(c);
    for(const filters of [{direction:"INJECT"},{operation:"BAD"},{minMinor:"1.2"},{minMinor:"10",maxMinor:"1"},{from:"2026-02-30"},{from:"2026-12-31",to:"2026-01-01"},{offset:-1},{limit:1001},{limit:1000,offset:25},{query:"x".repeat(101)}])
      await status(await query(a,filters),400,"INVALID_STATEMENT_FILTER");
    log("Protecao anonima, CSRF, conta inexistente e validacao rigorosa de filtros");
    const empty=await read(a);assert.equal(empty.totalCount,0);assert.equal(empty.balanceMinor,"0");assert.deepEqual(empty.movements,[]);
    await status(await demo.post("demo"),201);const dv=await open(demo),d=await read(demo);
    assert.equal(d.accountRef,dv.publicRef);assert.equal(d.totalCount,1);assert.equal(d.incomingMinor,"2485090");assert.equal(d.balanceMinor,"2485090");assert.equal(d.movements[0].operationType,"OPENING_FUNDING");
    log("Extrato vazio e demo isolada sem movimentos inventados");
    await status(await a.request("POST",fundingRoute,await a.csrf()),200);
    await status(await a.request("POST","/api/v1/recipients/create",await a.csrf(),{recipientRef:bv.publicRef,label:"Family statement",favorite:true}),204);
    const ids=new Set();
    for(let i=0;i<52;i++){const r=await send(a,bv.publicRef,String(i+1));ids.add(r.transferId);}
    const incoming=await send(b,av.publicRef,"101");await send(b,cv.publicRef,"20");
    const all=await read(a);assert.equal(all.scopeId,ia.scopeId);assert.equal(all.accountRef,av.publicRef);assert.equal(all.totalCount,54);
    assert.equal(all.incomingMinor,"1000101");assert.equal(all.outgoingMinor,"1378");assert.equal(all.netMinor,"998723");assert.equal(all.balanceMinor,"998723");assert.equal(all.movements.length,25);
    const second=await read(a,{offset:25,asOf:all.asOf}),third=await read(a,{offset:50,asOf:all.asOf});
    assert.equal(second.movements.length,25);assert.equal(third.movements.length,4);
    const joined=[...all.movements,...second.movements,...third.movements];assert.equal(new Set(joined.map(m=>m.journalId)).size,54);
    assert.equal(joined.reduce((sum,m)=>sum+BigInt(m.amountMinor),0n),998723n);assert.equal(joined.filter(m=>m.transferId&&ids.has(m.transferId)).length,52);
    log("Tres paginas, 54 movimentos, sem duplicatas e reconciliacao integral em centavos");
    const out=await read(a,{direction:"OUT",operation:"INTERNAL_TRANSFER",minMinor:"10",maxMinor:"20",limit:50,query:"family statement"});
    assert.equal(out.totalCount,11);assert.equal(out.outgoingMinor,"165");assert.equal(out.incomingMinor,"0");assert.equal(out.balanceMinor,"998723");assert(out.movements.every(m=>m.contactLabel==="Family statement"&&m.counterpartRef===bv.publicRef));
    const byId=await read(a,{query:incoming.transferId});assert.equal(byId.totalCount,1);assert.equal(byId.incomingMinor,"101");
    const byRef=await read(a,{query:bv.publicRef});assert.equal(byRef.totalCount,53);
    const startDay=new Date(joined.at(-1).recordedAt).toISOString().slice(0,10),endDay=new Date(all.asOf).toISOString().slice(0,10);const day=await read(a,{from:startDay,to:endDay});assert.equal(day.totalCount,54);
    const old=await read(a,{from:"2000-01-01",to:"2000-01-01"});assert.equal(old.totalCount,0);assert.equal(old.balanceMinor,"998723");
    const literal=await read(a,{query:"%'_"});assert.equal(literal.totalCount,0);
    log("Intervalo UTC, direcao, categoria, montante, nomes da agenda, pesquisa literal e IDs");
    const snapshot=await read(a,{limit:1000,asOf:all.asOf});assert.equal(snapshot.movements.length,54);assert.equal(snapshot.netMinor,all.netMinor);
    const attempt=await query(c,{query:incoming.transferId,scopeId:ia.scopeId});if(attempt.status!==400){await status(attempt,200);assert.equal((await attempt.json()).scopeId,ic.scopeId);}
    const foreign=await read(c,{query:incoming.transferId});assert.equal(foreign.scopeId,ic.scopeId);assert.equal(foreign.totalCount,0);assert.equal(foreign.balanceMinor,"20");
    const own=await read(b);assert.equal(own.scopeId,ib.scopeId);assert.equal(own.totalCount,54);assert.equal(own.balanceMinor,"1257");
    assert(!own.movements.some(m=>m.contactLabel==="Family statement"));
    log("Exportacao integral e escopos independentes; nome privado nao atravessa contas");
    const captured=await read(a);await send(a,bv.publicRef,"1");
    const anchored=await read(a,{asOf:captured.asOf,limit:50});assert.equal(anchored.totalCount,captured.totalCount);
    const refreshed=await read(a);assert.equal(refreshed.totalCount,55);assert.equal(refreshed.balanceMinor,"998722");
    await a.logout();assert.equal((await a.login(na,pa)).scopeId,ia.scopeId);assert.equal((await read(a)).totalCount,55);
    sql("migrator",`UPDATE bank.registered_identity SET enabled=false WHERE scope_id=${q(ib.scopeId)};`);
    await status(await query(b),401,"SCOPE_INACTIVE");
    assert.equal((await read(a)).totalCount,55);
    log("Corte temporal, atualizacao, persistencia apos login e revogacao de identidade");
    const counts=sql("migrator","SELECT (SELECT count(*) FROM bank.internal_transfer),(SELECT count(*) FROM bank.journal_entry),(SELECT count(*) FROM bank.journal_posting);");
    let limited=false;for(let i=0;i<6;i++){const r=await query(a,{limit:1000});if(r.status===429){assert.equal(r.headers.get("retry-after"),"60");limited=true;break;}await status(r,200);}
    assert(limited);assert.equal(sql("migrator","SELECT (SELECT count(*) FROM bank.internal_transfer),(SELECT count(*) FROM bank.journal_entry),(SELECT count(*) FROM bank.journal_posting);"),counts);
    log("Limite de exportacao e leitura sem mutacao financeira; somente base descartavel");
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
