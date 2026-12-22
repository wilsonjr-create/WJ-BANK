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
const privileges=`SELECT current_user,has_table_privilege(current_user,'bank.spending_category','SELECT'),has_table_privilege(current_user,'bank.spending_budget','UPDATE'),has_table_privilege(current_user,'bank.journal_posting','SELECT'),has_function_privilege(current_user,'bank.query_spending(uuid,date,text,text,integer,integer)','EXECUTE'),has_function_privilege(current_user,'bank.save_spending_category(uuid,uuid,text,integer)','EXECUTE'),has_function_privilege(current_user,'bank.save_spending_budget(uuid,date,text,bigint,integer)','EXECUTE');`;
async function localCheck(){
 const res=await fetch("http://127.0.0.1:8088/actuator/health",{signal:AbortSignal.timeout(5000)});
 assert.equal(res.status,200);assert.equal((await res.json()).status,"UP");
 assert.equal(psql("migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE version='13' AND success;"),"1");
 assert.equal(psql("app",privileges),"wjbank_app|f|f|f|t|t|t");
 log("Flyway V13 e privilegios de despesas verificados sem alterar dados");
}
async function isolatedCheck(){
  const jar=buildJar();
  const name="wjbank-spending-test-"+crypto.randomBytes(8).toString("hex");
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
    console.log("INFO | Aguardando Spring Boot isolado aplicar V1-V13...");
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
    assert.equal(sql("migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE version IN ('1','2','3','4','5','6','7','8','9','10','11','12','13') AND success;"),"13");
    assert.equal(sql("migrator","SELECT count(*) FROM bank.banking_scope;"),"0");
    log("Spring Boot real aplicou Flyway V1-V13 em banco vazio");
    assert.equal(sql("app",privileges),"wjbank_app|f|f|f|t|t|t");log("Runtime sem acesso direto a classificacoes, orcamentos e journal");
    const endpoint="/api/v1/spending",pockets="/api/v1/pockets",a=new Client(),b=new Client(),demo=new Client(),anon=new Client();
    const call=async(c,action,body)=>c.request("POST",endpoint+"/"+action,await c.csrf(),body);
    const month=new Date().toISOString().slice(0,7)+"-01",request={month,filter:"ALL",search:"",offset:0,limit:25};
    const query=async(c,extra={})=>{const r=await call(c,"query",{...request,...extra});await status(r,200);assert.match(r.headers.get("cache-control")||"",/no-store/i);return r.json();};
    const open=async c=>{const r=await c.request("POST",route,await c.csrf());await status(r,200);return r.json();};
    const na=username(1),nb=username(2),pa=password(),pb=password();
    for(const action of ["query","classify","budget"])await status(await call(anon,action,{}),401);
    await a.register(na,pa);await b.register(nb,pb);const ia=await a.login(na,pa),ib=await b.login(nb,pb);
    assert.equal((await query(a)).accountOpen,false);await status(await a.request("POST",endpoint+"/query",{},request),403);
    await status(await call(a,"query",{...request,month:"2026-02-30"}),400,"INVALID_SPENDING");
    await status(await call(a,"query",{...request,limit:1000,offset:25}),400,"INVALID_SPENDING");
    const av=await open(a),bv=await open(b);assert.equal((await query(a)).accountOpen,true);
    await status(await a.request("POST",fundingRoute,await a.csrf()),200);
    const send=async amount=>{const r=await a.request("POST",transferRoute,{...await a.csrf(),"Idempotency-Key":uuid()},{recipientRef:bv.publicRef,amountMinor:amount});await status(r,200);};
    await send("8001");await send("5000");await send("1000");
    const pocket=uuid();await status(await a.request("POST",pockets+"/create",await a.csrf(),{id:pocket,name:"Reserve",icon:"RESERVE",targetMinor:"50000"}),204);
    await status(await a.request("POST",pockets+"/move",await a.csrf(),{id:pocket,key:uuid(),direction:"DEPOSIT",amountMinor:"2000"}),200);
    let d=await query(a);assert.equal(d.scopeId,ia.scopeId);assert.equal(d.simulated,true);assert.equal(d.spentMinor,"0");assert.equal(d.unclassifiedMinor,"14001");assert.equal(d.totalCount,3);
    assert.equal(d.trend.length,6);assert.equal(d.recurring.length,0);assert.deepEqual((await query(b)).rows,[]);
    log("Apenas transferencias de saida reais; deposito em cofrinho e financiamento excluidos");
    const first=d.rows.find(r=>r.amountMinor==="8001"),second=d.rows.find(r=>r.amountMinor==="5000"),third=d.rows.find(r=>r.amountMinor==="1000");
    const financial=()=>sql("migrator","SELECT (SELECT count(*) FROM bank.journal_entry),(SELECT count(*) FROM bank.journal_posting),(SELECT count(*) FROM bank.internal_transfer);");
    const before=financial();
    await status(await call(b,"classify",{journalId:first.journalId,category:"FOOD",version:0}),404,"SPENDING_UNAVAILABLE");
    const incoming=sql("migrator",`SELECT recipient_journal_id FROM bank.internal_transfer WHERE sender_journal_id=${q(first.journalId)};`);
    await status(await call(b,"classify",{journalId:incoming,category:"FOOD",version:0}),404,"SPENDING_UNAVAILABLE");
    await status(await call(a,"classify",{journalId:first.journalId,category:"FAKE",version:0}),400,"INVALID_SPENDING");
    const hdr=await a.csrf(),payload={journalId:first.journalId,category:"FOOD",version:0};
    for(const r of await Promise.all(Array.from({length:4},()=>a.request("POST",endpoint+"/classify",hdr,payload))))await status(r,204);
    await status(await call(a,"classify",{journalId:first.journalId,category:"SHOPPING",version:0}),409,"SPENDING_VERSION_CONFLICT");
    await status(await call(a,"classify",{journalId:second.journalId,category:"FOOD",version:0}),204);
    await status(await call(a,"classify",{journalId:third.journalId,category:"EXCLUDED",version:0}),204);
    d=await query(a);assert.equal(d.spentMinor,"13001");assert.equal(d.unclassifiedMinor,"0");assert.equal(d.excludedMinor,"1000");assert.equal(d.classifiedCount,2);assert.equal(d.categories.find(c=>c.category==="FOOD").spentMinor,"13001");assert.equal(d.top[0].amountMinor,"8001");assert.equal(d.trend.at(-1).spentMinor,"13001");assert.equal(d.recurring.length,0);
    log("Classificacao idempotente, escopo, versao otimista e totais reconciliados; mesmo mes nao simula recorrencia");
    const budget={month,category:"FOOD",limitMinor:"15000",version:0};
    for(const r of await Promise.all(Array.from({length:4},()=>a.request("POST",endpoint+"/budget",hdr,budget))))await status(r,204);
    await status(await call(a,"budget",{...budget,limitMinor:"16000"}),409,"SPENDING_VERSION_CONFLICT");
    await status(await call(a,"budget",{...budget,category:"UNCLASSIFIED"}),400,"INVALID_SPENDING");
    await status(await call(a,"budget",{...budget,limitMinor:"1.50"}),400,"INVALID_SPENDING");
    await status(await call(a,"budget",{...budget,version:1,limitMinor:"12000"}),204);
    d=await query(a);assert.equal(d.categories.find(c=>c.category==="FOOD").budgetMinor,"12000");assert.equal((await query(b)).categories.find(c=>c.category==="FOOD").budgetMinor,"0");
    const filtered=await query(a,{filter:"FOOD",limit:1000});assert.equal(filtered.totalCount,2);assert.equal(filtered.filteredMinor,"13001");assert.equal(filtered.rows.length,2);
    assert.equal((await query(a,{search:"not-a-counterpart"})).totalCount,0);
    assert.equal((await query(a,{filter:"EXCLUDED"})).filteredMinor,"1000");
    assert.equal((await query(a,{offset:25})).rows.length,0);
    const earlier=new Date(month+"T00:00:00Z");earlier.setUTCMonth(earlier.getUTCMonth()-1);const prev=await query(a,{month:earlier.toISOString().slice(0,10)});assert.equal(prev.spentMinor,"0");assert.equal(prev.categories.find(c=>c.category==="FOOD").budgetMinor,"0");
    assert.equal(financial(),before);
    log("Orcamentos mensais privados, filtros, exportacao de ate 1000 registros e nenhuma mutacao financeira");
    await a.logout();assert.equal((await a.login(na,pa)).scopeId,ia.scopeId);assert.equal((await query(a)).spentMinor,"13001");
    await status(await demo.post("demo"),201);await open(demo);assert.equal((await query(demo)).spentMinor,"0");
    sql("migrator",`UPDATE bank.registered_identity SET enabled=false WHERE scope_id=${q(ia.scopeId)};`);
    await status(await call(a,"query",request),401,"SCOPE_INACTIVE");assert.equal((await query(b)).spentMinor,"0");
    log("Persistencia apos login, demo e identidade desabilitada isoladas; somente banco descartavel");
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
