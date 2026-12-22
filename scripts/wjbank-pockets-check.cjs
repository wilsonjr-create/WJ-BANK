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
 assert.equal(psql("migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE version='11' AND success;"),"1");
 assert.equal(psql("app",`SELECT current_user,has_table_privilege(current_user,'bank.pocket','SELECT'),has_table_privilege(current_user,'bank.pocket_movement','INSERT'),has_function_privilege(current_user,'bank.move_pocket(uuid,uuid,text,bigint,uuid)','EXECUTE'),has_function_privilege(current_user,'bank.move_pocket_internal(uuid,uuid,text,bigint,uuid,text)','EXECUTE');`),"wjbank_app|f|f|t|f");
 log("Flyway V11 e privilegios dos cofrinhos verificados sem alterar dados");
}
async function isolatedCheck(){
  const jar=buildJar();
  const name="wjbank-pocket-test-"+crypto.randomBytes(8).toString("hex");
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
    assert.equal(sql("migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE version IN ('1','2','3','4','5','6','7','8','9','10','11') AND success;"),"11");
    assert.equal(sql("migrator","SELECT count(*) FROM bank.banking_scope;"),"0");
    log("Spring Boot real aplicou Flyway V1-V11 em banco vazio");
    assert.equal(sql("app",`SELECT current_user,has_table_privilege(current_user,'bank.pocket','SELECT'),has_table_privilege(current_user,'bank.pocket','UPDATE'),has_table_privilege(current_user,'bank.pocket_movement','INSERT'),has_function_privilege(current_user,'bank.move_pocket(uuid,uuid,text,bigint,uuid)','EXECUTE'),has_function_privilege(current_user,'bank.move_pocket_internal(uuid,uuid,text,bigint,uuid,text)','EXECUTE');`),"wjbank_app|f|f|f|t|f");
    log("Runtime sem acesso direto a reservas ou lancamentos");
    const endpoint="/api/v1/pockets",a=new Client(),b=new Client(),demo=new Client(),anon=new Client();
    const call=async(client,action,data)=>client.request("POST",endpoint+"/"+action,await client.csrf(),data);
    const list=async client=>{const res=await client.request("GET",endpoint);await status(res,200);assert.match(res.headers.get("cache-control")||"",/no-store/i);const body=await res.json();assert.equal(body.simulated,true);assert.equal(body.currency,"EUR");return body;};
    const open=async client=>{const res=await client.request("POST",route,await client.csrf());await status(res,200);return res.json();};
    const history=async(client,id)=>{const r=await call(client,"history",{id});await status(r,200);return r.json();};
    const statement=async client=>{const res=await client.request("POST",route+"/statement/query",await client.csrf(),{from:"",to:"",direction:"ALL",operation:"ALL",minMinor:"",maxMinor:"",query:"",offset:0,limit:25,asOf:null});await status(res,200);return res.json();};
    const na=username(1),nb=username(2),pa=password(),pb=password();const id=uuid(),otherId=uuid(),demoId=uuid();
    const create=(id,name)=>({id,name,icon:"TRAVEL",targetMinor:"100000"});
    await status(await anon.request("GET",endpoint),401);for(const action of ["create","configure","move","history"])await status(await call(anon,action,{}),401);
    await a.register(na,pa);await b.register(nb,pb);const ia=await a.login(na,pa),ib=await b.login(nb,pb);
    await status(await a.request("GET",endpoint),404,"ACCOUNT_NOT_OPEN");await status(await a.request("POST",endpoint+"/create",{},create(id,"Family")),403);
    const av=await open(a),bv=await open(b);
    assert.deepEqual((await list(a)).pockets,[]);await status(await call(a,"create",{...create(id,"Family"),targetMinor:"1.5"}),400,"INVALID_POCKET");
    await status(await call(a,"create",{...create(id,"Family"),name:"x".repeat(65)}),400,"INVALID_POCKET");
    await status(await a.request("POST",fundingRoute,await a.csrf()),200);
    log("Anonimos, CSRF, validacao, contas vazias e abertura independente");
    const hdr=await a.csrf();for(const r of await Promise.all(Array.from({length:4},()=>a.request("POST",endpoint+"/create",hdr,create(id,"Family")))))await status(r,204);
    await status(await call(a,"create",create(id,"Other")),409,"IDEMPOTENCY_CONFLICT");
    await status(await call(a,"create",create(otherId,"Second")),204);
    assert.equal((await list(a)).pockets.length,2);assert.deepEqual((await list(b)).pockets,[]);
    await status(await call(b,"history",{id}),404,"POCKET_UNAVAILABLE");
    await status(await call(b,"move",{id,key:uuid(),direction:"DEPOSIT",amountMinor:"1"}),404,"POCKET_UNAVAILABLE");
    await status(await call(b,"configure",{...create(id,"Lost"),version:1,archive:false,autoFrequency:null,autoMinor:null,nextDue:null}),404,"POCKET_UNAVAILABLE");
    log("Criacao idempotente, multiplos cofrinhos e isolamento por proprietario");
    const move={id,key:uuid(),direction:"DEPOSIT",amountMinor:"2500"};
    const hs=await a.csrf(),replies=await Promise.all(Array.from({length:4},()=>a.request("POST",endpoint+"/move",hs,move)));
    const receipts=[];for(const r of replies){await status(r,200);receipts.push(await r.json());}
    assert.equal(new Set(receipts.map(r=>r.movementId)).size,1);assert.equal(receipts.filter(r=>!r.replayed).length,1);
    await status(await call(a,"move",{...move,amountMinor:"2501"}),409,"IDEMPOTENCY_CONFLICT");
    await status(await call(a,"move",{id,key:uuid(),direction:"WITHDRAW",amountMinor:"2501"}),409,"POCKET_INSUFFICIENT_FUNDS");
    await status(await call(a,"move",{id,key:uuid(),direction:"WITHDRAW",amountMinor:"500"}),200);
    const dir=await list(a);assert.equal(dir.availableMinor,"998000");assert.equal(dir.reservedMinor,"2000");assert.equal(dir.pockets.find(p=>p.id===id).savedMinor,"2000");
    const st=await statement(a);assert.equal(st.balanceMinor,"998000");assert(st.movements.some(m=>m.operationType==="POCKET_DEPOSIT"&&m.amountMinor==="-2500"));assert(st.movements.some(m=>m.operationType==="POCKET_WITHDRAWAL"&&m.amountMinor==="500"));
    assert.equal((await history(a,id)).totalCount,2);
    log("Quatro debitos concorrentes uma vez, resgate limitado, saldo reservado e extrato conciliados");
    const tomorrow=new Date(Date.now()+86400000).toISOString().slice(0,10);
    const config={...create(id,"Family updated"),version:1,archive:false,autoFrequency:"DAILY",autoMinor:"100",nextDue:tomorrow};
    await status(await call(a,"configure",config),204);await status(await call(a,"configure",config),409,"POCKET_VERSION_CONFLICT");
    assert.equal(sql("app",`SELECT bank.run_due_pocket(${q(id)}::uuid);`),"NOT_DUE");
    sql("migrator",`UPDATE bank.pocket SET next_due=(statement_timestamp() AT TIME ZONE 'UTC')::date WHERE id=${q(id)};`);
    // Exercise actual Spring scheduled worker, not a fake browser timer.
    let completed=false;for(let i=0;i<35;i++){const p=(await list(a)).pockets.find(p=>p.id===id);if(p.lastResult==="COMPLETED"){assert.equal(p.savedMinor,"2100");assert.equal(p.nextDue,tomorrow);completed=true;break;}await wait(1000);}
    assert(completed,"Scheduler nao executou o aporte devido");
    const persisted=(await list(a)).pockets.find(p=>p.id===id);
    assert.equal(persisted.name,"Family updated");assert.equal((await history(a,id)).movements.filter(m=>m.source==="AUTO").length,1);
    assert.equal(sql("app",`SELECT bank.run_due_pocket(${q(id)}::uuid);`),"NOT_DUE");
    const second=(await list(a)).pockets.find(p=>p.id===otherId);
    await status(await call(a,"configure",{...create(otherId,"Second"),version:second.version,archive:false,autoFrequency:"WEEKLY",autoMinor:"100000000",nextDue:tomorrow}),204);
    sql("migrator",`UPDATE bank.pocket SET next_due=(statement_timestamp() AT TIME ZONE 'UTC')::date WHERE id=${q(otherId)};`);
    const skipped=sql("app",`SELECT bank.run_due_pocket(${q(otherId)}::uuid);`);assert(["INSUFFICIENT_FUNDS","NOT_DUE"].includes(skipped));
    assert.equal((await list(a)).pockets.find(p=>p.id===otherId).lastResult,"INSUFFICIENT_FUNDS");
    assert.equal((await history(a,otherId)).totalCount,0);
    log("Scheduler Spring real, aportes idempotentes, versao otimista e saldo insuficiente sem recarga retroativa");
    const d=await list(a),full=d.availableMinor;const raceMove={id,key:uuid(),direction:"DEPOSIT",amountMinor:full};
    const raceHdr=await a.csrf();
    const race=await Promise.all([a.request("POST",endpoint+"/move",raceHdr,raceMove),a.request("POST",transferRoute,{...raceHdr,"Idempotency-Key":uuid()},{recipientRef:bv.publicRef,amountMinor:full})]);
    assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
    const da=await list(a),db=await list(b);assert.equal(da.availableMinor,"0");assert.equal(BigInt(da.reservedMinor)+BigInt(db.availableMinor),1000000n);
    log("Deposito e transferencia concorrentes nao gastam o mesmo saldo duas vezes");
    await status(await call(a,"configure",{...create(id,persisted.name),version:persisted.version,archive:true,autoFrequency:null,autoMinor:null,nextDue:null}),409,"POCKET_NOT_EMPTY");
    const emptyPocket=da.pockets.find(p=>p.id===otherId);
    await status(await call(a,"configure",{...create(otherId,"Second"),version:emptyPocket.version,archive:true,autoFrequency:null,autoMinor:null,nextDue:null}),204);
    assert.equal((await list(a)).pockets.find(p=>p.id===otherId).archived,true);
    await status(await call(a,"move",{id:otherId,key:uuid(),direction:"DEPOSIT",amountMinor:"1"}),404,"POCKET_UNAVAILABLE");
    await a.logout();assert.equal((await a.login(na,pa)).scopeId,ia.scopeId);assert.equal((await list(a)).reservedMinor,da.reservedMinor);
    log("Arquivamento sem apagar historico e persistencia apos novo login");
    await status(await demo.post("demo"),201);await open(demo);
    await status(await call(demo,"create",create(demoId,"Demo")),204);
    await status(await call(demo,"move",{id:demoId,key:uuid(),direction:"DEPOSIT",amountMinor:"100"}),200);
    assert.equal((await list(demo)).reservedMinor,"100");assert.equal((await list(demo)).availableMinor,"2484990");
    await status(await call(demo,"configure",{...create(demoId,"Demo"),version:1,archive:false,autoFrequency:"DAILY",autoMinor:"100",nextDue:tomorrow}),403,"POCKET_REGISTERED_ONLY");
    log("Demo isolada com saldo sintetico, sem agendamento persistente");
    const journal=uuid(),key=uuid();
    failSql("migrator",`BEGIN; INSERT INTO bank.journal_entry(id,scope_id,operation_key,operation_type) VALUES(${q(journal)},${q(ia.scopeId)},'pocket:${key}','POCKET_DEPOSIT'); SET CONSTRAINTS bank.pocket_journal_must_link IMMEDIATE; ROLLBACK;`,"WJBANK_POCKET_JOURNAL_UNLINKED");
    failSql("migrator",`UPDATE bank.pocket_movement SET amount_minor=1;`,"WJBANK_LEDGER_IMMUTABLE");
    const reconciliation=sql("migrator",`SELECT count(*) FROM bank.pocket_movement m WHERE (SELECT count(*) FROM bank.journal_posting p WHERE p.journal_entry_id=m.journal_id)<>2;`);
    assert.equal(reconciliation,"0");
    log("Journal orfao e mutacao de movimento rejeitados; exatamente duas partidas por operacao");
    sql("migrator",`UPDATE bank.registered_identity SET enabled=false WHERE scope_id=${q(ia.scopeId)};`);
    await status(await a.request("GET",endpoint),401,"SCOPE_INACTIVE");
    log("Identidade desabilitada bloqueada; homologacao exclusivamente na base descartavel");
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
