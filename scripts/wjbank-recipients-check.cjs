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
 assert.equal(psql("migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE version='9' AND success;"),"1");
 assert.equal(psql("app",`SELECT current_user,has_table_privilege(current_user,'bank.saved_recipient','SELECT'),has_table_privilege(current_user,'bank.saved_recipient','INSERT'),has_function_privilege(current_user,'bank.list_recipients(uuid)','EXECUTE'),has_function_privilege(current_user,'bank.lock_recipient_owner(uuid)','EXECUTE');`),"wjbank_app|f|f|t|f");
 log("Flyway V9 e privilegios do runtime verificados sem alterar dados");
}
async function isolatedCheck(){
  const jar=buildJar();
  const name="wjbank-recipient-test-"+crypto.randomBytes(8).toString("hex");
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
    console.log("INFO | Aguardando Spring Boot isolado aplicar V1-V9...");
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
    assert.equal(sql("migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE version IN ('1','2','3','4','5','6','7','8','9') AND success;"),"9");
    assert.equal(sql("migrator","SELECT count(*) FROM bank.banking_scope;"),"0");
    log("Spring Boot isolado aplicou Flyway V1-V9 em banco vazio");
    assert.equal(sql("app",`SELECT current_user,has_table_privilege(current_user,'bank.saved_recipient','SELECT'),has_table_privilege(current_user,'bank.saved_recipient','INSERT'),has_table_privilege(current_user,'bank.saved_recipient','UPDATE'),has_table_privilege(current_user,'bank.saved_recipient','DELETE'),has_function_privilege(current_user,'bank.list_recipients(uuid)','EXECUTE'),has_function_privilege(current_user,'bank.lock_recipient_owner(uuid)','EXECUTE');`),"wjbank_app|f|f|f|f|t|f");
    log("Runtime sem acesso direto a agenda; somente funcoes autorizadas");
    const rec="/api/v1/recipients",a=new Client(),b=new Client(),c=new Client(),anon=new Client(),demo=new Client();
    const call=async(client,action,data)=>client.request("POST",rec+"/"+action,await client.csrf(),data);
    const list=async client=>{const res=await client.request("GET",rec);await status(res,200);assert.match(res.headers.get("cache-control")||"",/no-store/i);const body=await res.json();assert.equal(body.simulated,true);return body;};
    const open=async client=>{const res=await client.request("POST",route,await client.csrf());await status(res,200);return res.json();};
    const bal=async client=>{const res=await client.request("GET",route);await status(res,200);return (await res.json()).balanceMinor;};
    await status(await anon.request("GET",rec),401);
    for(const action of ["lookup","create","update","delete","history"])await status(await call(anon,action,{}),401);
    await status(await demo.post("demo"),201);await status(await demo.request("GET",rec),403);
    await status(await call(demo,"lookup",{query:username(2)}),403);
    log("Anonimos e demo nao consultam nem alteram destinatarios");
    const na=username(1),nb=username(2),nc=username(3),pa=password(),pb=password(),pc=password();
    await a.register(na,pa);await b.register(nb,pb);await c.register(nc,pc);
    const ia=await a.login(na,pa),ib=await b.login(nb,pb),ic=await c.login(nc,pc);
    const av=await open(a),bv=await open(b),cv=await open(c);
    await status(await a.request("POST",rec+"/lookup",{}, {query:nb}),403);
    await status(await call(a,"lookup",{query:"wj-1234"}),400,"INVALID_RECIPIENT");
    await status(await call(a,"lookup",{query:na}),404,"RECIPIENT_UNAVAILABLE");
    await status(await call(a,"lookup",{query:username(4)}),404,"RECIPIENT_UNAVAILABLE");
    for(const query of [nb.toUpperCase(),bv.publicRef]){
      const res=await call(a,"lookup",{query});await status(res,200);
      const body=await res.json();assert.deepEqual(body,{scopeId:ia.scopeId,recipientRef:bv.publicRef,available:true,simulated:true});
    }
    log("Pesquisa exata WJ ID ou referencia, sem dados privados e sem autoprocura");
    const payload={recipientRef:bv.publicRef,label:"Family",favorite:false};
    await status(await call(a,"create",{...payload,label:"x".repeat(65)}),400,"INVALID_RECIPIENT");
    const headers=await a.csrf();
    for(const response of await Promise.all(Array.from({length:4},()=>a.request("POST",rec+"/create",headers,payload))))await status(response,204);
    await status(await call(a,"create",{...payload,label:"Different"}),409,"RECIPIENT_EXISTS");
    const dir=await list(a);assert.equal(dir.scopeId,ia.scopeId);assert.equal(dir.contacts.length,1);
    const contact=dir.contacts[0];assert(idPattern.test(contact.id));assert.deepEqual(contact,{id:contact.id,recipientRef:bv.publicRef,label:"Family",favorite:false,available:true,version:1});
    assert.deepEqual((await list(b)).contacts,[]);assert.deepEqual((await list(c)).contacts,[]);
    log("Quatro criacoes concorrentes persistem um unico contacto; duplicata divergente bloqueada");
    for(const outsider of [b,c]){
       await status(await call(outsider,"history",{id:contact.id}),404,"RECIPIENT_NOT_FOUND");
       await status(await call(outsider,"update",{id:contact.id,version:1,label:"Hijack",favorite:true}),404,"RECIPIENT_NOT_FOUND");
       await status(await call(outsider,"delete",{id:contact.id,version:1}),404,"RECIPIENT_NOT_FOUND");
    }
    await status(await call(a,"update",{id:contact.id,version:1,label:"Family revised",favorite:true}),204);
    await status(await call(a,"update",{id:contact.id,version:1,label:"Stale",favorite:false}),409,"RECIPIENT_VERSION_CONFLICT");
    await status(await call(a,"delete",{id:contact.id,version:1}),409,"RECIPIENT_VERSION_CONFLICT");
    assert.equal((await list(a)).contacts[0].version,2);
    log("Isolamento de proprietario, nome/favorito persistentes e versao otimista");
    const history=async()=>{const r=await call(a,"history",{id:contact.id});await status(r,200);return r.json();};
    assert.deepEqual(await history(),{scopeId:ia.scopeId,contactId:contact.id,sentMinor:"0",receivedMinor:"0",totalCount:0,movements:[],simulated:true});
    await status(await a.request("POST",fundingRoute,await a.csrf()),200);
    const send=async(client,recipient,amountMinor)=>{const res=await client.request("POST",transferRoute,{...await client.csrf(),"Idempotency-Key":uuid()},{recipientRef:recipient,amountMinor});await status(res,200);return res.json();};
    const sent=await send(a,bv.publicRef,"2501"),received=await send(b,av.publicRef,"501");await send(b,cv.publicRef,"100");
    const activity=await history();assert.equal(activity.sentMinor,"2501");assert.equal(activity.receivedMinor,"501");assert.equal(activity.totalCount,2);
    assert.deepEqual(new Set(activity.movements.map(m=>m.transferId)),new Set([sent.transferId,received.transferId]));
    assert.equal(await bal(a),"998000");assert.equal(await bal(b),"1900");assert.equal(await bal(c),"100");
    log("Historico individual derivado do ledger, centavos exatos e transferencia de terceiro excluida");
    await a.logout();const after=await a.login(na,pa);assert.equal(after.scopeId,ia.scopeId);
    assert.deepEqual((await list(a)).contacts,[{...contact,label:"Family revised",favorite:true,version:2}]);
    sql("migrator",`UPDATE bank.bank_account SET status='FROZEN' WHERE scope_id=${q(ib.scopeId)};`);
    assert.equal((await list(a)).contacts[0].available,false);await status(await call(a,"lookup",{query:nb}),404,"RECIPIENT_UNAVAILABLE");
    sql("migrator",`UPDATE bank.bank_account SET status='ACTIVE' WHERE scope_id=${q(ib.scopeId)};`);
    sql("migrator",`UPDATE bank.registered_identity SET enabled=false WHERE scope_id=${q(ib.scopeId)};`);
    assert.equal((await list(a)).contacts[0].available,false);await status(await b.request("GET",rec),401,"SCOPE_INACTIVE");
    assert.equal((await history()).totalCount,2);
    log("Disponibilidade reage a conta congelada e identidade desabilitada; historico preservado");
    const counts=sql("migrator","SELECT (SELECT count(*) FROM bank.internal_transfer),(SELECT count(*) FROM bank.journal_entry),(SELECT count(*) FROM bank.journal_posting);");
    await status(await call(a,"delete",{id:contact.id,version:2}),204);assert.deepEqual((await list(a)).contacts,[]);
    await status(await call(a,"history",{id:contact.id}),404,"RECIPIENT_NOT_FOUND");
    assert.equal(sql("migrator","SELECT (SELECT count(*) FROM bank.internal_transfer),(SELECT count(*) FROM bank.journal_entry),(SELECT count(*) FROM bank.journal_posting);"),counts);
    log("Remocao nao altera transferencias, journals, postings ou saldos");
    let limited=false;
    for(let i=0;i<21;i++){const r=await call(a,"lookup",{query:nc});if(r.status===429){assert.equal(r.headers.get("retry-after"),"60");limited=true;break;}await status(r,200);}
    assert(limited,"Limite de consulta nao aplicado");
    log("Rate limit de pesquisa bloqueia abuso; homologacao exclusivamente na base descartavel");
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
