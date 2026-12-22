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
const privileges=`SELECT current_user,has_table_privilege(current_user,'bank.customer_settings','INSERT'),has_table_privilege(current_user,'bank.settings_event','SELECT'),has_table_privilege(current_user,'bank.registered_identity','UPDATE'),has_function_privilege(current_user,'bank.settings_snapshot(uuid)','EXECUTE'),has_function_privilege(current_user,'bank.rotate_customer_credentials(uuid,bigint,text,text,text)','EXECUTE'),has_table_privilege(current_user,'bank.registered_identity','SELECT');`;
async function localCheck(){
 const res=await fetch("http://127.0.0.1:8088/actuator/health",{signal:AbortSignal.timeout(5000)});
 assert.equal(res.status,200);assert.equal((await res.json()).status,"UP");
 assert.equal(psql("migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE version='17' AND success;"),"1");
 assert.equal(psql("app",privileges),"wjbank_app|f|f|f|t|t|f");
 log("Flyway V17 e privilegios das definicoes verificados sem alterar dados");
}
async function isolatedCheck(){
  const jar=buildJar();
  const name="wjbank-settings-test-"+crypto.randomBytes(8).toString("hex");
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
    container=docker(["run","--pull=never","--rm","--detach","--name",name,"--label","org.wjbank.test=settings",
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
      "--wjbank.exchange.enabled=false","--server.address=127.0.0.1","--server.port=0","--logging.level.root=INFO"],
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
    console.log("INFO | Aguardando Spring Boot isolado aplicar V1-V17...");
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
    assert.equal(sql("migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE version IN ('1','2','3','4','5','6','7','8','9','10','11','12','13','14','15','16','17') AND success;"),"17");
    assert.equal(sql("migrator","SELECT count(*) FROM bank.banking_scope;"),"0");
    log("Spring Boot real aplicou Flyway V1-V17 em banco vazio");
    assert.equal(sql("app",privileges),"wjbank_app|f|f|f|t|t|f");log("Runtime sem acesso direto a preferencias, eventos ou credenciais");
    const endpoint="/api/v1/settings",a=new Client(),otherSession=new Client(),b=new Client(),demo=new Client(),anon=new Client();
    const call=async(c,action,body)=>c.request("POST",endpoint+"/"+action,await c.csrf(),body);
    const profile=async c=>{const r=await call(c,"profile");await status(r,200);assert.match(r.headers.get("cache-control")||"",/no-store/i);const p=await r.json();assert(p.simulated&&!Object.hasOwn(p,"password_hash")&&!Object.hasOwn(p,"credentialEpoch"));return p;};
    const na=username(1),nb=username(2),pa=password(),pb=password(),next=password();
    for(const act of ["profile","save","password","revoke"])await status(await call(anon,act),401);
    await a.register(na,pa);await b.register(nb,pb);const ia=await a.login(na,pa),ib=await b.login(nb,pb);await otherSession.login(na,pa);
    const di=await demo.post("demo");await status(di,201);const demoIdentity=await di.json();
    const open=async c=>{const r=await c.request("POST",route,await c.csrf());await status(r,200);};
    await open(a);await open(b);await open(demo);
    const counts=()=>sql("migrator","SELECT (SELECT count(*) FROM bank.journal_entry),(SELECT count(*) FROM bank.journal_posting),(SELECT coalesce(sum(amount_minor),0) FROM bank.journal_posting);");
    const before=counts();
    await status(await a.request("POST",endpoint+"/profile"),403);
    let p=await profile(a);assert.equal(p.scopeId,ia.scopeId);assert.equal(p.version,0);assert.equal(p.updatedAt,null);assert.equal(p.theme,null);assert.equal(p.locale,null);assert.equal(p.hideBalances,false);
    const change={version:0,displayName:"Nova Demo",locale:"pt-PT",theme:"light",hideBalances:true};
    await status(await call(a,"save",{...change,scopeId:ib.scopeId}),400,"INVALID_SETTINGS");
    await status(await call(a,"save",{...change,version:0.25}),400,"INVALID_SETTINGS");
    await status(await call(a,"save",{...change,locale:"invalid"}),400,"INVALID_SETTINGS");
    await status(await call(a,"save",{...change,displayName:"a\u202eb"}),400,"INVALID_SETTINGS");
    const hdr=await a.csrf();
    const race=await Promise.all(Array.from({length:4},()=>a.request("POST",endpoint+"/save",hdr,change)));
    assert.deepEqual(race.map(x=>x.status).sort(),[200,409,409,409]);
    for(const r of race.filter(x=>x.status===409))await status(r,409,"SETTINGS_VERSION_CONFLICT");
    const saved=await race.find(x=>x.status===200).json();assert.equal(saved.version,1);assert.equal(saved.displayName,change.displayName);assert.equal(saved.locale,"pt-PT");assert.equal(saved.theme,"light");assert.equal(saved.hideBalances,true);assert.equal(saved.events.length,1);
    p=await profile(a);assert.equal(p.version,1);assert.equal(p.events[0].kind,"PREFERENCES_UPDATED");
    const noop=await call(a,"save",{...change,version:1});await status(noop,200);assert.equal((await noop.json()).version,1);
    assert.equal((await profile(b)).scopeId,ib.scopeId);assert.equal((await profile(b)).version,0);
    const d=await call(demo,"save",{...change,displayName:"Only demo"});await status(d,200);assert.equal((await d.json()).scopeId,demoIdentity.scopeId);
    await status(await call(demo,"password",{currentPassword:pa,newPassword:next}),403);
    await status(await call(demo,"revoke",{currentPassword:pa}),403);
    assert.equal((await profile(a)).displayName,"Nova Demo");
    log("Anonimos, CSRF, validacao estrita, quatro escritas concorrentes, no-op e isolamento demo/cliente");
    const wrong=await call(a,"password",{currentPassword:password(),newPassword:next});await status(wrong,400,"CURRENT_PASSWORD_INVALID");
    await status(await call(a,"password",{currentPassword:pa,newPassword:"short"}),400,"INVALID_SETTINGS");
    const staleCookie=a.cookie,stale=new Client();stale.cookie=staleCookie;
    const changed=await call(a,"password",{currentPassword:pa,newPassword:next});await status(changed,204);
    await status(await stale.request("GET","/api/v1/auth/session"),401);
    // Other previously logged-in session is revoked on its next protected request.
    await status(await otherSession.request("GET","/api/v1/dashboard"),401,"SESSION_REVOKED");
    const failed=await a.post("login",{username:na,password:pa});await status(failed,401,"INVALID_CREDENTIALS");
    assert.equal((await a.login(na,next)).scopeId,ia.scopeId);
    p=await profile(a);assert.equal(p.version,1);assert(p.events.some(e=>e.kind==="PASSWORD_CHANGED"));
    assert.equal(sql("migrator",`SELECT credential_epoch,password_hash ~ '^[$]2[aby][$]12[$]' FROM bank.registered_identity WHERE scope_id=${q(ia.scopeId)};`),"1|t");
    log("Senha atual obrigatoria, bcrypt custo 12, senha antiga rejeitada, sessoes anteriores revogadas e preferencias persistentes");
    const revoked=await call(a,"revoke",{currentPassword:next});await status(revoked,204);
    assert.equal((await a.request("GET","/api/v1/dashboard")).status,401);
    assert.equal((await a.login(na,next)).scopeId,ia.scopeId);
    p=await profile(a);assert(p.events.some(e=>e.kind==="SESSIONS_REVOKED"));assert.equal(p.events.length,3);
    assert.equal((await profile(b)).version,0);
    assert.equal(sql("migrator",`SELECT credential_epoch FROM bank.registered_identity WHERE scope_id=${q(ia.scopeId)};`),"2");
    failSql("migrator",`UPDATE bank.settings_event SET kind=kind WHERE scope_id=${q(ia.scopeId)};`,"WJBANK_LEDGER_IMMUTABLE");
    assert.equal(counts(),before);
    sql("migrator",`UPDATE bank.registered_identity SET enabled=false WHERE scope_id=${q(ia.scopeId)};`);
    await status(await call(a,"profile"),401,"SCOPE_INACTIVE");
    assert.equal((await profile(b)).scopeId,ib.scopeId);
    log("Revogacao global por titular, eventos imutaveis, identidade desabilitada e ledger intocado; somente base descartavel");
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
