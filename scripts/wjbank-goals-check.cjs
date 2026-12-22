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
const privileges=`SELECT current_user,has_table_privilege(current_user,'bank.savings_goal','SELECT'),has_table_privilege(current_user,'bank.savings_goal','UPDATE'),has_table_privilege(current_user,'bank.journal_posting','SELECT'),has_function_privilege(current_user,'bank.read_goals(uuid)','EXECUTE'),has_function_privilege(current_user,'bank.save_goal(uuid,uuid,integer,integer,bigint,date,text,bigint,boolean)','EXECUTE'),has_function_privilege(current_user,'bank.goal_history(uuid,uuid)','EXECUTE');`;
async function localCheck(){
 const res=await fetch("http://127.0.0.1:8088/actuator/health",{signal:AbortSignal.timeout(5000)});
 assert.equal(res.status,200);assert.equal((await res.json()).status,"UP");
 assert.equal(psql("migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE version='12' AND success;"),"1");
 assert.equal(psql("app",privileges),"wjbank_app|f|f|f|t|t|t");
 log("Flyway V12 e privilegios dos objetivos verificados sem alterar dados");
}
async function isolatedCheck(){
  const jar=buildJar();
  const name="wjbank-goal-test-"+crypto.randomBytes(8).toString("hex");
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
    console.log("INFO | Aguardando Spring Boot isolado aplicar V1-V11...");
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
    assert.equal(sql("migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE version IN ('1','2','3','4','5','6','7','8','9','10','11','12') AND success;"),"12");
    assert.equal(sql("migrator","SELECT count(*) FROM bank.banking_scope;"),"0");
    log("Spring Boot real aplicou Flyway V1-V12 em banco vazio");
    assert.equal(sql("app",privileges),"wjbank_app|f|f|f|t|t|t");
    log("Runtime sem leitura ou escrita direta de metas, reservas e journal");
    const endpoint="/api/v1/goals",pockets="/api/v1/pockets",a=new Client(),b=new Client(),demo=new Client(),anon=new Client();
    const call=async(client,endpoint,action,data)=>client.request("POST",endpoint+"/"+action,await client.csrf(),data);
    const list=async(client,endpoint)=>{const res=await client.request("GET",endpoint);await status(res,200);assert.match(res.headers.get("cache-control")||"",/no-store/i);return res.json();};
    const open=async client=>{const res=await client.request("POST",route,await client.csrf());await status(res,200);return res.json();};
    const na=username(1),nb=username(2),pa=password(),pb=password(),id=uuid(),id2=uuid(),demoId=uuid();
    const goalDate=new Date(Date.now()+90*86400000).toISOString().slice(0,10),tomorrow=new Date(Date.now()+86400000).toISOString().slice(0,10);
    const create=(id,name)=>({id,name,icon:"TRAVEL",targetMinor:"100000"});
    const goal=(pocketId)=>({pocketId,version:0,pocketVersion:1,targetMinor:"120000",deadline:goalDate,priority:"HIGH",monthlyMinor:"25000",archive:false});
    await status(await anon.request("GET",endpoint),401);for(const action of ["save","history"])await status(await call(anon,endpoint,action,{}),401);
    await a.register(na,pa);await b.register(nb,pb);const ia=await a.login(na,pa),ib=await b.login(nb,pb);
    assert.deepEqual((await list(a,endpoint)).goals,[]);
    await status(await a.request("POST",endpoint+"/save",{},goal(id)),403);
    await status(await call(a,endpoint,"save",goal(id)),404,"GOAL_UNAVAILABLE");
    await open(a);await open(b);await status(await a.request("POST",fundingRoute,await a.csrf()),200);
    await status(await call(a,pockets,"create",create(id,"Travel")),204);
    await status(await call(a,pockets,"create",create(id2,"Study")),204);
    await status(await call(a,endpoint,"save",{...goal(id),deadline:"2020-01-01"}),400,"INVALID_GOAL");
    await status(await call(a,endpoint,"save",{...goal(id),targetMinor:"1.5"}),400,"INVALID_GOAL");
    await status(await call(a,endpoint,"save",{...goal(id),priority:"URGENT"}),400,"INVALID_GOAL");
    log("Anonimos, CSRF, datas, valores e prioridade validados; sem conta ou cofrinho inventado");
    await status(await call(a,pockets,"move",{id,key:uuid(),direction:"DEPOSIT",amountMinor:"25000"}),200);
    const financial=()=>sql("migrator","SELECT (SELECT count(*) FROM bank.journal_entry),(SELECT count(*) FROM bank.journal_posting),(SELECT count(*) FROM bank.pocket_movement);");
    const before=financial(),header=await a.csrf();
    const results=await Promise.all(Array.from({length:4},()=>a.request("POST",endpoint+"/save",header,goal(id))));
    for(const r of results)await status(r,204);
    await status(await call(a,endpoint,"save",{...goal(id),priority:"LOW"}),409,"GOAL_VERSION_CONFLICT");
    await status(await call(a,endpoint,"save",goal(id2)),204);
    let dir=await list(a,endpoint);assert.equal(dir.simulated,true);assert.equal(dir.currency,"EUR");assert.equal(dir.scopeId,ia.scopeId);
    assert.equal(dir.goals.length,2);
    let g=dir.goals.find(x=>x.pocketId===id);assert.equal(g.baselineMinor,"25000");assert.equal(g.savedMinor,"25000");assert.equal(g.targetMinor,"120000");assert.equal(g.version,1);assert.equal(g.pocketVersion,2);
    assert.equal(financial(),before);assert.deepEqual((await list(b,endpoint)).goals,[]);
    await status(await call(b,endpoint,"save",goal(id)),404,"GOAL_UNAVAILABLE");await status(await call(b,endpoint,"history",{pocketId:id}),404,"GOAL_UNAVAILABLE");
    log("Quatro criacoes concorrentes, um objetivo por cofrinho, meta compartilhada e isolamento");
    const update={...goal(id),version:1,pocketVersion:2,targetMinor:"130000",priority:"LOW"};
    const changed=await Promise.all([a.request("POST",endpoint+"/save",header,update),a.request("POST",endpoint+"/save",header,{...update,priority:"MEDIUM"})]);
    assert.deepEqual(changed.map(r=>r.status).sort(),[204,409]);
    g=(await list(a,endpoint)).goals.find(x=>x.pocketId===id);assert.equal(g.version,2);assert.equal(g.pocketVersion,3);
    let pocket=(await list(a,pockets)).pockets.find(x=>x.id===id);assert.equal(pocket.targetMinor,"130000");
    const configure={id,name:"Travel",icon:"TRAVEL",targetMinor:"140000",version:pocket.version,archive:false,autoFrequency:"WEEKLY",autoMinor:"500",nextDue:tomorrow};
    await status(await call(a,pockets,"configure",configure),204);
    await status(await call(a,endpoint,"save",{...update,version:g.version,pocketVersion:g.pocketVersion}),409,"GOAL_VERSION_CONFLICT");
    g=(await list(a,endpoint)).goals.find(x=>x.pocketId===id);assert.equal(g.targetMinor,"140000");assert.equal(g.autoFrequency,"WEEKLY");assert.equal(g.autoMinor,"500");
    await status(await call(a,endpoint,"save",{...update,version:g.version,pocketVersion:g.pocketVersion,targetMinor:"150000"}),204);
    pocket=(await list(a,pockets)).pockets.find(x=>x.id===id);assert.equal(pocket.targetMinor,"150000");assert.equal(pocket.autoFrequency,"WEEKLY");assert.equal(pocket.nextDue,tomorrow);assert.equal(financial(),before);
    log("Versao otimista nas duas entidades e configuracao de aportes preservada; nenhuma mutacao financeira");
    await status(await call(a,pockets,"move",{id,key:uuid(),direction:"DEPOSIT",amountMinor:"5001"}),200);
    await status(await call(a,pockets,"move",{id,key:uuid(),direction:"WITHDRAW",amountMinor:"1000"}),200);
    g=(await list(a,endpoint)).goals.find(x=>x.pocketId===id);assert.equal(g.savedMinor,"29001");
    const hres=await call(a,endpoint,"history",{pocketId:id});await status(hres,200);const h=await hres.json();assert.equal(h.scopeId,ia.scopeId);assert.equal(h.pocketId,id);assert.equal(h.points.at(-1).savedMinor,"29001");
    const empty=await call(a,endpoint,"history",{pocketId:id2});await status(empty,200);assert.deepEqual((await empty.json()).points,[]);
    const reserved=(await list(a,pockets)).reservedMinor;assert.equal(reserved,"29001");
    log("Historico real em centavos, deposito e resgate conciliados, sem pontos inventados");
    const financialAfter=financial();
    await status(await call(a,endpoint,"save",{...update,version:g.version,pocketVersion:g.pocketVersion,targetMinor:g.targetMinor,archive:true}),204);
    g=(await list(a,endpoint)).goals.find(x=>x.pocketId===id);assert.equal(g.archived,true);
    await status(await call(a,endpoint,"save",{...update,version:g.version,pocketVersion:g.pocketVersion,targetMinor:g.targetMinor,archive:false}),204);
    assert.equal(financial(),financialAfter);
    let second=(await list(a,pockets)).pockets.find(x=>x.id===id2);
    await status(await call(a,pockets,"configure",{id:id2,name:"Study",icon:"TRAVEL",targetMinor:second.targetMinor,version:second.version,archive:true,autoFrequency:null,autoMinor:null,nextDue:null}),204);
    const archived=(await list(a,endpoint)).goals.find(x=>x.pocketId===id2);assert.equal(archived.pocketArchived,true);
    await a.logout();assert.equal((await a.login(na,pa)).scopeId,ia.scopeId);assert.equal((await list(a,endpoint)).goals.find(x=>x.pocketId===id).savedMinor,"29001");
    log("Arquivar e restaurar somente o plano, cofrinho arquivado refletido e persistencia apos login");
    await status(await demo.post("demo"),201);await open(demo);await status(await call(demo,pockets,"create",create(demoId,"Demo")),204);
    await status(await call(demo,endpoint,"save",goal(demoId)),204);assert.equal((await list(demo,endpoint)).goals.length,1);
    assert.equal((await list(a,endpoint)).goals.length,2);
    sql("migrator",`UPDATE bank.registered_identity SET enabled=false WHERE scope_id=${q(ia.scopeId)};`);
    await status(await a.request("GET",endpoint),401,"SCOPE_INACTIVE");
    assert.deepEqual((await list(b,endpoint)).goals,[]);
    log("Demo isolada, identidade desabilitada bloqueada e homologacao somente na base descartavel");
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
