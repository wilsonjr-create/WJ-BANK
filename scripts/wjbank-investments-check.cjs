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
const privileges=`SELECT current_user,has_table_privilege(current_user,'bank.investment_asset','SELECT'),has_table_privilege(current_user,'bank.investment_trade','INSERT'),has_table_privilege(current_user,'bank.journal_posting','SELECT'),has_function_privilege(current_user,'bank.investment_snapshot(uuid)','EXECUTE'),has_function_privilege(current_user,'bank.execute_investment(uuid,uuid,text,text,integer,date,bigint)','EXECUTE'),has_function_privilege(current_user,'bank.investment_price(text,date)','EXECUTE');`;
async function localCheck(){
 const res=await fetch("http://127.0.0.1:8088/actuator/health",{signal:AbortSignal.timeout(5000)});
 assert.equal(res.status,200);assert.equal((await res.json()).status,"UP");
 assert.equal(psql("migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE version='15' AND success;"),"1");
 assert.equal(psql("app",privileges),"wjbank_app|f|f|f|t|t|f");
 log("Flyway V15 e privilegios dos investimentos verificados sem alterar dados");
}
async function isolatedCheck(){
  const jar=buildJar();
  const name="wjbank-investment-test-"+crypto.randomBytes(8).toString("hex");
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
    console.log("INFO | Aguardando Spring Boot isolado aplicar V1-V15...");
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
    assert.equal(sql("migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE version IN ('1','2','3','4','5','6','7','8','9','10','11','12','13','14','15') AND success;"),"15");
    assert.equal(sql("migrator","SELECT count(*) FROM bank.banking_scope;"),"0");
    log("Spring Boot real aplicou Flyway V1-V15 em banco vazio");
    assert.equal(sql("app",privileges),"wjbank_app|f|f|f|t|t|f");log("Runtime sem acesso direto a ativos, ordens ou lancamentos");
    const endpoint="/api/v1/investments",a=new Client(),b=new Client(),demo=new Client(),anon=new Client();
    const call=async(c,action,body)=>c.request("POST",endpoint+"/"+action,await c.csrf(),body);
    const portfolio=async c=>{const r=await call(c,"portfolio");await status(r,200);assert.match(r.headers.get("cache-control")||"",/no-store/i);return r.json();};
    const open=async c=>{const r=await c.request("POST",route,await c.csrf());await status(r,200);return r.json();};
    const na=username(1),nb=username(2),pa=password(),pb=password();
    for(const act of ["portfolio","order"])await status(await call(anon,act),401);
    await a.register(na,pa);await b.register(nb,pb);const ia=await a.login(na,pa),ib=await b.login(nb,pb);
    await status(await a.request("POST",endpoint+"/portfolio"),403);
    let p=await portfolio(a);assert.equal(p.accountStatus,"NOT_OPEN");assert.equal(p.scopeId,ia.scopeId);assert.equal(p.simulated,true);
    assert.equal(p.assets.length,6);assert(p.assets.every(x=>x.history.length===90));assert.deepEqual(p.history,[]);assert.deepEqual(p.trades,[]);
    const asset=p.assets.find(x=>x.code==="SIM-GLB"),price=BigInt(asset.priceMinor);
    const draft={key:uuid(),code:asset.code,side:"BUY",units:"1",quoteDay:p.quoteDay,priceMinor:asset.priceMinor};
    await status(await call(a,"order",draft),409,"ACCOUNT_UNAVAILABLE");
    await status(await call(a,"order",{...draft,units:"1.5"}),400,"INVALID_INVESTMENT");
    await open(a);await open(b);await status(await a.request("POST",fundingRoute,await a.csrf()),200);
    const initial=BigInt((await portfolio(a)).availableMinor);assert.equal(initial,1000000n);
    await status(await call(a,"order",{...draft,priceMinor:String(price+1n)}),409,"INVESTMENT_QUOTE_CHANGED");
    await status(await call(b,"order",draft),409,"INVESTMENT_INSUFFICIENT_CASH");
    log("Anonimos, CSRF, conta inexistente, mercado ficticio, quote adulterada e saldo insuficiente rejeitados");
    const buy={...draft,key:uuid(),units:"4"},hdr=await a.csrf();
    const receipts=await Promise.all(Array.from({length:4},()=>a.request("POST",endpoint+"/order",hdr,buy)));
    const results=[];for(const r of receipts){await status(r,200);results.push(await r.json());}
    assert.equal(new Set(results.map(x=>x.id)).size,1);assert.equal(results.filter(x=>!x.replayed).length,1);
    await status(await call(a,"order",{...buy,units:"3"}),409,"IDEMPOTENCY_CONFLICT");
    p=await portfolio(a);assert.equal(p.totalTrades,1);assert.equal(p.valueMinor,String(price*4n));assert.equal(p.basisMinor,p.valueMinor);assert.equal(p.availableMinor,String(initial-price*4n));assert.equal(p.unrealizedMinor,"0");
    assert.equal((await portfolio(b)).scopeId,ib.scopeId);assert.equal((await portfolio(b)).valueMinor,"0");
    await status(await call(a,"order",{...draft,key:uuid(),side:"SELL",units:"5"}),409,"INVESTMENT_INSUFFICIENT_UNITS");
    log("Quatro compras concorrentes com a mesma chave debitam uma vez; carteira e escopos conciliados");
    const sell={...draft,key:uuid(),side:"SELL",units:"2"};
    const sold=await call(a,"order",sell);await status(sold,200);const sr=await sold.json();assert.equal(sr.basisDeltaMinor,String(-price*2n));assert.equal(sr.realizedMinor,"0");
    const sell2={...draft,key:uuid(),side:"SELL",units:"2"};
    const sell3={...draft,key:uuid(),side:"SELL",units:"2"};
    const race=await Promise.all([a.request("POST",endpoint+"/order",hdr,sell2),a.request("POST",endpoint+"/order",hdr,sell3)]);
    assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);p=await portfolio(a);assert.equal(p.totalTrades,3);assert.equal(p.basisMinor,"0");assert.equal(p.valueMinor,"0");assert.equal(p.availableMinor,String(initial));assert.equal(p.history.at(-1).minor,"0");
    const counts=sql("migrator","SELECT (SELECT count(*) FROM bank.investment_trade),(SELECT count(*) FROM bank.journal_entry WHERE operation_type LIKE 'INVESTMENT_%'),(SELECT count(*) FROM bank.journal_posting p JOIN bank.journal_entry j ON j.id=p.journal_entry_id WHERE j.operation_type LIKE 'INVESTMENT_%');");
    assert.equal(counts,"3|3|6");log("Venda parcial, base de custo exata, concorrencia sem posicao negativa, liquidacao total e seis partidas");
    const req={from:"",to:"",direction:"ALL",operation:"INVESTMENT_BUY",minMinor:"",maxMinor:"",query:"",offset:0,limit:25,asOf:null};
    const statement=await a.request("POST",route+"/statement/query",await a.csrf(),req);await status(statement,200);const st=await statement.json();assert.equal(st.totalCount,1);assert.equal(st.outgoingMinor,String(price*4n));assert.equal(st.movements[0].operationType,"INVESTMENT_BUY");
    const spending=await a.request("POST","/api/v1/spending/query",await a.csrf(),{month:p.quoteDay.slice(0,7)+"-01",filter:"ALL",search:"",offset:0,limit:25});await status(spending,200);assert.equal((await spending.json()).totalCount,0);
    log("Extrato identifica investimento; compra de ativo nao entra em despesas");
    // Competing purchases with different keys cannot spend the same available funds twice.
    const unitCount=String(Math.floor(Number(initial/price)*.7));assert(Number(unitCount)>0);
    const debits=await Promise.all([1,2].map(()=>a.request("POST",endpoint+"/order",hdr,{...draft,key:uuid(),units:unitCount})));
    assert.deepEqual(debits.map(r=>r.status).sort(),[200,409]);
    const after=await portfolio(a);assert(BigInt(after.availableMinor)>=0n);
    const journal=uuid();
    failSql("migrator",`BEGIN; INSERT INTO bank.journal_entry(id,scope_id,operation_key,operation_type) VALUES(${q(journal)},${q(ia.scopeId)},'investment:orphan','INVESTMENT_BUY'); SET CONSTRAINTS bank.investment_journal_link IMMEDIATE; ROLLBACK;`,"WJBANK_INVESTMENT_UNLINKED");
    // Constraint trigger names are schema-local in SET CONSTRAINTS.
    failSql("migrator",`UPDATE bank.investment_trade SET units=units WHERE scope_id=${q(ia.scopeId)};`,"WJBANK_LEDGER_IMMUTABLE");
    await a.logout();assert.equal((await a.login(na,pa)).scopeId,ia.scopeId);assert.equal((await portfolio(a)).totalTrades,4);
    await status(await demo.post("demo"),201);await open(demo);assert.equal((await portfolio(demo)).totalTrades,0);
    const dp=await portfolio(demo),da=dp.assets.find(x=>x.code==="SIM-GLB");
    await status(await call(demo,"order",{key:uuid(),code:da.code,side:"BUY",units:"1",quoteDay:dp.quoteDay,priceMinor:da.priceMinor}),200);
    assert.equal((await portfolio(demo)).totalTrades,1);assert.equal((await portfolio(b)).totalTrades,0);
    sql("migrator",`UPDATE bank.registered_identity SET enabled=false WHERE scope_id=${q(ia.scopeId)};`);
    await status(await call(a,"portfolio"),401,"SCOPE_INACTIVE");
    log("Concorrencia por saldo, journal orfao rejeitado, registro imutavel, persistencia e demo isolada");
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
