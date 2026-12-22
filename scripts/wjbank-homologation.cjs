"use strict";
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),crypto=require("node:crypto"),net=require("node:net"),assert=require("node:assert/strict");
const {spawn,spawnSync}=require("node:child_process");
const target=require("./wjbank-homologation-target.cjs");
const root=path.resolve(__dirname,".."),core=path.join(root,"services","banking-core"),web=path.join(root,"apps","web");
const wait=ms=>new Promise(r=>setTimeout(r,ms)),win=process.platform==="win32";
const modules=["account","debit","credit","transfer","recipient","statement","pockets","goals","spending","exchange","investments","benefits","settings"];
const backend=["funding","recipients","statement","pockets","goals","spending","exchange","investments","benefits","settings"];
const models=["web","navigation",...modules.map(x=>x+"-ui"),"security","performance"];
let cancelled=false,mainBefore=null,container=null,spring=null,next=null,tmp=null,env=null,token=null,dbPort=null;
const mode=process.argv[2]||"full";
const steps=[];const started=new Date().toISOString();
const stamp=started.replace(/[-:.]/g,"").replace("T","-").replace("Z","");
function plan(id,label){const row={id,label,status:"NOT_RUN",durationMs:0};steps.push(row);return row;}
const pre=plan("preflight","Preflight and verified phase 04.07");
const modelSteps=models.map(x=>plan("model-"+x,"Model / "+x));
const monitoringModel=plan("model-monitoring","Model / monitoring privacy and cardinality");
const mavenTest=plan("maven-test","Java unit tests");
const webCheck=plan("web-typecheck","TypeScript typecheck");
const webBuild=plan("web-build","Next.js production build");
const jarBuild=plan("jar","Spring Boot JAR");
const before=plan("main-before","Main database read-only fingerprint and migrations");
const start=plan("start-isolated","Disposable PostgreSQL + real Spring Boot + Next.js");
const ledger=plan("ledger","Ledger accounting invariants");
const legacy=["identity","registered","accounts","transfers","web"].map(x=>plan("legacy-"+x,"Isolated "+x+" check"));
const landing=plan("landing","Landing and institutional assets");
const nav=plan("navigation","14 dashboard routes and private HTTP gate");
const uiSteps=modules.map(x=>plan("http-"+x,"HTTP / "+x));
const restart=plan("restart","Restart isolated Spring Boot for fresh auth limiter");
const flow=plan("integrated","Cross-module banking flow through production BFF");
const securityPrepare=plan("security-boundary","Security: database, CSP, BFF, backend admission and audit");
const securityRestart=plan("security-restart","Restart owned Spring Boot to verify persistent rate state");
const securityPersist=plan("security-persistence","Security: persistent limiter and audit after JVM restart");
const clean=plan("cleanup","Stop only owned disposable stack");
const backendSteps=backend.map(x=>plan("backend-"+x,"Isolated backend / "+x));
const mainAfter=plan("main-after","Main DB fingerprint unchanged");
const devopsModel=plan("model-devops","Model / infrastructure and CI policy");
const devopsStep=mode==="devops"?plan("devops-live","Container builds, migration, boundary, smoke and security scans"):null;
const recoveryModel=plan("model-recovery","Model / authenticated backup archive and failure paths");
const cloudModel=plan("model-cloud","Model / cloud boundary and role-separated migration");
const recoveryStep=mode==="recovery"?plan("recovery-live","Encrypted backup and isolated PostgreSQL recovery, ledger fencing and rollback"):null;
const loadStep=["performance","devops","recovery"].includes(mode)?plan("performance-load","Bounded local performance and concurrent ledger invariants"):null;
const obsStep=mode==="observability"?plan("observability-live","Prometheus/Grafana + protected metrics + original live performance gate"):null;
const monitoringToken=mode==="observability"?crypto.randomBytes(32).toString("hex"):null;
function errorText(e){return String(e?.message||e).replace(/[\r\n]+/g," ").slice(0,240);}
async function step(row,fn,{always=false}={}){
 if(cancelled&&!always)throw Error("Homologacao interrompida");
 const begin=Date.now();console.log("\n== "+row.label+" ==");
 try{await fn();row.status="PASS";console.log("PASS | "+row.label);}
 catch(e){row.status="FAIL";row.note=errorText(e);console.error("STOP | "+row.label+": "+row.note);throw e;}
 finally{row.durationMs=Date.now()-begin;}
}
function sync(cmd,args,opts={}){
 const r=spawnSync(cmd,args,{cwd:root,encoding:"utf8",windowsHide:true,timeout:60000,maxBuffer:8*1024*1024,...opts});
 if(r.error||r.status!==0)throw Error(cmd+" "+args[0]+" falhou (codigo "+(r.status??"indisponivel")+")");
 return r.stdout.trim();
}
const docker=(args,opts={})=>sync("docker",args,opts);
function run(cmd,args,opts={}){
 return new Promise((resolve,reject)=>{
  const child=spawn(cmd,args,{cwd:root,stdio:"inherit",windowsHide:true,...opts});
  child.once("error",()=>reject(Error("Falha ao iniciar "+cmd)));
  child.once("exit",(code,signal)=>code===0&&!cancelled?resolve():reject(Error(cmd+" encerrou (codigo "+(code??signal)+")")));
 });
}
const script=(name,args=[],extra={})=>run(process.execPath,[path.join(__dirname,"wjbank-"+name+"-check.cjs"),...args],{env:{...process.env,...extra}});
function command(name,args,cwd,childEnv=process.env){
 if(win)return run("cmd.exe",["/d","/s","/c",name+".cmd "+args.join(" ")],{cwd,env:childEnv});
 return run(name,args,{cwd,env:childEnv});
}
function locateMaven(){
 if(!win){sync("mvn",["-version"],{timeout:15000});return;}
 const found=spawnSync("where.exe",["mvn.cmd"],{encoding:"utf8",timeout:10000,windowsHide:true});
 if(found.status!==0){
  const dir=path.join(os.homedir(),".m2","wrapper","dists"),candidates=[];
  function walk(p,depth){if(depth>6||!fs.existsSync(p))return;for(const item of fs.readdirSync(p,{withFileTypes:true})){const q=path.join(p,item.name);if(item.isFile()&&item.name.toLowerCase()==="mvn.cmd")candidates.push(q);else if(item.isDirectory()&&!item.isSymbolicLink())walk(q,depth+1);}}
  walk(dir,0);candidates.sort((a,b)=>b.localeCompare(a,undefined,{numeric:true}));
  if(!candidates.length)throw Error("Maven nao encontrado. Adicione mvn.cmd ao PATH da sessao");
  const key=Object.keys(process.env).find(k=>k.toLowerCase()==="path")||"Path";
  process.env[key]=path.dirname(candidates[0])+path.delimiter+(process.env[key]||"");
  console.log("PASS | Maven Wrapper em cache localizado; PATH somente deste processo");
 }
 sync("cmd.exe",["/d","/s","/c","mvn.cmd -version"],{timeout:30000});
}
function cleanEnv(){
 const e={...process.env};for(const k of Object.keys(e))if(/^(SPRING_|SERVER_|MANAGEMENT_|WJBANK_|LOGGING_|JAVA_TOOL_OPTIONS$|JDK_JAVA_OPTIONS$|_JAVA_OPTIONS$|CLASSPATH$)/i.test(k))delete e[k];return e;
}
function free(port){return new Promise((resolve,reject)=>{const s=net.createServer();s.once("error",()=>reject(Error("Porta "+port+" ocupada. Encerre o servidor local com Ctrl+C.")));s.listen({port,host:"127.0.0.1",exclusive:true},()=>s.close(resolve));});}
function normalizedNextTsconfig(text){
 const config=JSON.parse(text.replace(/^\uFEFF/,""));
 if(!config||typeof config!=="object"||Array.isArray(config))throw Error("tsconfig invalido");
 if(config.compilerOptions?.jsx==="react-jsx")config.compilerOptions.jsx="preserve";
 if(Array.isArray(config.include))config.include=config.include.filter(x=>x!==".next/dev/types/**/*.ts").sort();
 const sort=value=>Array.isArray(value)?value.map(sort):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(k=>[k,sort(value[k])])):value;
 return JSON.stringify(sort(config));
}
function verifyManifest(){
 const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,"wjbank-homologation-manifest.json"),"utf8"));
 assert.equal(manifest.phase,"04.07");assert(manifest.files.length>30);
 for(const item of manifest.files){
  assert(/^[a-f0-9]{64}$/.test(item.sha256)&&!path.isAbsolute(item.path)&&!item.path.split("/").includes(".."));
  const dest=path.join(root,item.path);assert(fs.statSync(dest).isFile(),"Arquivo ausente: "+item.path);
  const raw=fs.readFileSync(dest,"utf8");
  if(item.nextManaged)assert.equal(item.path,"apps/web/tsconfig.json","Normalizacao restrita ao tsconfig");
  const h=crypto.createHash("sha256").update(item.nextManaged?normalizedNextTsconfig(raw):raw.replace(/\r\n/g,"\n"),"utf8").digest("hex");
  assert.equal(h,item.sha256,"Arquivo diferente do checkpoint: "+item.path);
 }
 assert.equal(fs.readdirSync(path.join(core,"src","main","resources","db","migration")).filter(f=>/^V\d+__.*\.sql$/.test(f)).length,18);
 console.log("PASS | "+manifest.files.length+" arquivos de codigo/testes conferidos; V1-V18");
}
function mainConfig(){
 const file=path.join(root,"infra",".env"),values={};
 for(const line of fs.readFileSync(file,"utf8").split(/\r?\n/).filter(x=>x.trim()&&!x.startsWith("#"))){
  const m=line.match(/^(WJBANK_(?:ADMIN|MIGRATOR|APP)_PASSWORD)=([0-9a-f]{64})$/);assert(m&&!Object.hasOwn(values,m[1]),"Configuracao local inesperada");values[m[1]]=m[2];
 }
 assert.equal(Object.keys(values).length,3);assert.equal(new Set(Object.values(values)).size,3);return {file,values};
}
function mainRead(sql,role="migrator"){
 const {file,values}=mainConfig(),cmd=role==="app"?'export PGPASSWORD="$WJBANK_APP_PASSWORD"; exec psql -X -w -h 127.0.0.1 -U wjbank_app -d wjbank -qAt -v ON_ERROR_STOP=1':'export PGPASSWORD="$WJBANK_MIGRATOR_PASSWORD"; exec psql -X -w -h 127.0.0.1 -U wjbank_migrator -d wjbank -qAt -v ON_ERROR_STOP=1';
 return docker(["compose","--project-name","wjbank-local","--env-file",file,"-f",path.join(root,"infra","compose.yml"),"exec","-T","postgres","sh","-c",cmd],{input:sql,env:{...process.env,...values},timeout:120000});
}
function fingerprint(){
 // Only aggregate row counts and digests leave PostgreSQL; do not log or report the digests.
 const q=`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT format($q$SELECT %L,count(*),md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' ORDER BY md5(to_jsonb(t)::text)),'')) FROM %I.%I t;$q$,tablename,schemaname,tablename)
FROM pg_tables WHERE schemaname='bank' ORDER BY tablename
\\gexec
COMMIT;
`;
 const result=mainRead(q);assert(result.split(/\r?\n/).length>=24,"Inventario de tabelas incompleto");
 return crypto.createHash("sha256").update(result).digest("hex");
}
function boot(command,args,cwd,childEnv,label){
 const child=spawn(command,args,{cwd,env:childEnv,stdio:["ignore","pipe","pipe"],windowsHide:true});
 const state={child,label,output:"",exited:false,error:false};
 child.on("error",()=>{state.error=true;state.exited=true;});
 child.on("exit",()=>{state.exited=true;});
 const onChunk=c=>{state.output=(state.output+c).slice(-25000);};
 child.stdout.setEncoding("utf8").on("data",onChunk);child.stderr.setEncoding("utf8").on("data",onChunk);
 return state;
}
async function ready(state,url,marker){
 for(let i=0;i<120;i++){
  if(cancelled||state.exited)throw Error(state.label+" encerrou ou foi interrompido");
  if(marker.test(state.output))try{const r=await fetch(url,{signal:AbortSignal.timeout(1500)});if(r.status===200)return;}catch{}
  await wait(1000);
 }
 throw Error("Timeout de inicializacao: "+state.label);
}
async function stop(state){
 if(!state||state.exited)return;
 state.child.kill();for(let i=0;i<40&&!state.exited;i++)await wait(100);
 if(!state.exited){state.child.kill("SIGKILL");for(let i=0;i<20&&!state.exited;i++)await wait(100);}
 assert(state.exited,"Processo descartavel nao encerrou: "+state.label);
}
function isolationEnv(){return {[target.ID]:container,[target.TOKEN]:token};}
function targetCheck(){
 const prior=Object.fromEntries(Object.keys(isolationEnv()).map(k=>[k,process.env[k]]));Object.assign(process.env,isolationEnv());
 try{target.verify();assert(spring&&!spring.exited,"Backend descartavel nao esta em execucao");}
 finally{for(const [k,v] of Object.entries(prior))if(v===undefined)delete process.env[k];else process.env[k]=v;}
}
function resetTestAuthAdmission(){
 const prior=Object.fromEntries(Object.keys(isolationEnv()).map(k=>[k,process.env[k]]));Object.assign(process.env,isolationEnv());
 try{target.verify();assert(spring&&!spring.exited,"Backend descartavel nao esta ativo");target.text("migrator","DELETE FROM bank.auth_rate_window;");console.log("PASS | Contadores de admissao zerados somente no container descartavel");}
 finally{for(const [k,v] of Object.entries(prior))if(v===undefined)delete process.env[k];else process.env[k]=v;}
}
async function startSpring(){
 await free(8088);
 const url="jdbc:postgresql://127.0.0.1:"+dbPort+"/wjbank";
 spring=boot("java",["-jar",path.join(core,"target","banking-core-0.1.0-SNAPSHOT.jar"),"--spring.config.location=classpath:/","--spring.config.name=application","--spring.profiles.active="+(mode==="observability"?"local,monitoring":"local"),"--spring.datasource.url="+url,"--spring.datasource.username=wjbank_app","--spring.flyway.url="+url,"--spring.flyway.user=wjbank_migrator","--spring.flyway.enabled=true","--spring.flyway.clean-disabled=true","--wjbank.exchange.enabled=false","--server.address=127.0.0.1","--server.port=8088","--logging.level.root=INFO"],tmp,mode==="observability"?{...env,WJBANK_MONITORING_TOKEN:monitoringToken}:env,"Spring Boot");
 await ready(spring,"http://127.0.0.1:8088/actuator/health",/Tomcat started on port 8088\b/);
 const r=await fetch("http://127.0.0.1:8088/actuator/health",{signal:AbortSignal.timeout(5000)});assert.equal((await r.json()).status,"UP");
}
async function startStack(){
 token=crypto.randomBytes(16).toString("hex");tmp=fs.mkdtempSync(path.join(os.tmpdir(),"wjbank-hml-"));
 const values={POSTGRES_DB:"wjbank",POSTGRES_USER:"wjbank_admin",POSTGRES_PASSWORD:crypto.randomBytes(32).toString("hex"),WJBANK_MIGRATOR_PASSWORD:crypto.randomBytes(32).toString("hex"),WJBANK_APP_PASSWORD:crypto.randomBytes(32).toString("hex"),POSTGRES_INITDB_ARGS:"--auth-host=scram-sha-256"};
 env={...cleanEnv(),WJBANK_APP_PASSWORD:values.WJBANK_APP_PASSWORD,WJBANK_MIGRATOR_PASSWORD:values.WJBANK_MIGRATOR_PASSWORD};
 container=docker(["run","--pull=never","--rm","--detach","--name","wjbank-hml-"+token,"--label","org.wjbank.homologation="+token,"--publish","127.0.0.1::5432",...Object.keys(values).flatMap(k=>["-e",k]),"postgres:17"],{env:{...cleanEnv(),...values}});
 assert.match(container,/^[a-f0-9]{64}$/);
 const binding=docker(["port",container,"5432/tcp"]).match(/^127\.0\.0\.1:(\d+)$/);assert(binding,"Postgres de teste deve usar loopback");
 dbPort=Number(binding[1]);assert(dbPort>0&&dbPort<=65535&&dbPort!==5548,"Porta de teste invalida");
 let readyDb=false;for(let i=0;i<60;i++){if(cancelled)throw Error("Interrompido");const r=spawnSync("docker",["exec",container,"pg_isready","-h","127.0.0.1","-U","wjbank_admin","-d","wjbank"],{encoding:"utf8",timeout:5000,windowsHide:true});if(r.status===0){readyDb=true;break;}await wait(1000);}assert(readyDb,"Postgres de teste nao iniciou");
 docker(["exec","-i",container,"bash","-s"],{input:fs.readFileSync(path.join(root,"infra","postgres","init","01-roles.sh"),"utf8").replace(/\r\n/g,"\n")});
 await startSpring();
 const prior=Object.fromEntries(Object.keys(isolationEnv()).map(k=>[k,process.env[k]]));Object.assign(process.env,isolationEnv());
 try{assert.equal(target.text("migrator","SELECT count(*) FROM bank.banking_scope;"),"0");assert.equal(target.text("migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE version ~ '^[0-9]+$' AND success;"),"18");}
 finally{for(const [k,v] of Object.entries(prior))if(v===undefined)delete process.env[k];else process.env[k]=v;}
 await free(3000);
 next=boot(process.execPath,[path.join(web,"node_modules","next","dist","bin","next"),"start","--hostname","127.0.0.1","--port","3000"],web,cleanEnv(),"Next.js");
 await ready(next,"http://127.0.0.1:3000/",/Ready in/i);
 console.log("PASS | V1-V18 no banco vazio e pilha de producao local isolada");
}
async function cleanup(){
 const errors=[];for(const s of [next,spring])try{await stop(s);}catch(e){errors.push(errorText(e));}
 if(container&&/^[a-f0-9]{64}$/.test(container)){
  try{
   const label=docker(["inspect","--format",'{{index .Config.Labels "org.wjbank.homologation"}}',container]);
   assert.equal(label,token,"Identidade do container mudou; limpeza recusada");
   docker(["stop","-t","3",container],{timeout:15000});container=null;
  }catch(e){errors.push(errorText(e));}
 }
 if(tmp)try{fs.rmSync(tmp,{recursive:true,force:true});tmp=null;}catch(e){errors.push(errorText(e));}
 if(errors.length)throw Error(errors.join("; "));
}
function report(){
 const perfIds=new Set([pre.id,...modelSteps.map(x=>x.id),monitoringModel.id,devopsModel.id,recoveryModel.id,cloudModel.id,recoveryStep?.id,devopsStep?.id,mavenTest.id,webCheck.id,webBuild.id,jarBuild.id,before.id,start.id,clean.id,mainAfter.id,loadStep?.id,obsStep?.id]);
 const selected=["performance","observability","devops","recovery"].includes(mode)?steps.filter(x=>perfIds.has(x.id)):steps;
 const passed=selected.filter(x=>x.status==="PASS").length,failed=selected.filter(x=>x.status==="FAIL").length,notRun=selected.length-passed-failed;
 const result=mode==="model"?failed||cancelled||modelSteps.some(x=>x.status!=="PASS")||monitoringModel.status!=="PASS"||devopsModel.status!=="PASS"||recoveryModel.status!=="PASS"||cloudModel.status!=="PASS"?"FAIL":"MODEL_PASS":failed||cancelled||notRun?"FAIL":mode==="performance"?"PERFORMANCE_PASS":mode==="observability"?"OBSERVABILITY_PASS":mode==="devops"?"DEVOPS_PASS":mode==="recovery"?"RECOVERY_PASS":"PASS";
 const folder=path.join(root,"reports");fs.mkdirSync(folder,{recursive:true});
 const name="WJ-BANK-HOMOLOGACAO-"+stamp+"-"+crypto.randomBytes(3).toString("hex");
 const data={project:"WJ BANK",phase:"04.07",mode,startedAt:started,finishedAt:new Date().toISOString(),result,passed,failed,notRun,steps:selected,limitations:["HTTP/model/API validation, not visual browser QA.","Live ECB connectivity is not certified; deterministic exchange fixtures and unavailable state are tested.","Debit and credit cards use the current simulated frontend model, not card-network integration.","Local HTTP; cloud configuration models tested only. Live TLS, provider privileges, MFA, public deployment, external penetration test are separate acceptance gates. Image scanning is executed only in devops mode; CI audit and remote run are separate.","Simulation only; not production readiness or regulatory certification.","Performance, devops and recovery modes are bounded local HTTP/SQL; it does not certify production throughput, long-duration endurance or browser rendering.","Recovery drill is logical/isolated; no production promotion, WAL/PITR or offsite backup is certified."]};
 const jsonPath=path.join(folder,name+".json"),mdPath=path.join(folder,name+".md");fs.writeFileSync(jsonPath,JSON.stringify(data,null,2)+"\n",{flag:"wx"});
 const md=["# WJ BANK — Homologacao 04.07","","Resultado: **"+result+"** | PASS: "+passed+" | FAIL: "+failed+" | NAO EXECUTADO: "+notRun,"","| Teste | Estado | Duracao (s) |","|---|---|---:|",...selected.map(x=>"| "+x.label+" | "+x.status+" | "+(x.durationMs/1000).toFixed(1)+" |"),"","Somente simulacao. A revisao visual em navegador e a certificacao de producao nao fazem parte deste resultado."].join("\n");
 fs.writeFileSync(mdPath,md+"\n",{flag:"wx"});console.log("\nRESULT | "+result+" | PASS "+passed+" | FAIL "+failed+" | NOT_RUN "+notRun+"\nREPORT | "+jsonPath+"\nREPORT | "+mdPath);
 if(result==="FAIL")process.exitCode=1;
}
async function main(){
 if(!["full","model","performance","observability","devops","recovery"].includes(mode)||process.argv.length>3)throw Error("Use full (padrao), model, performance, observability, devops ou recovery");
 if(target.active())throw Error("Nao execute a homologacao dentro de outro destino de teste");
 process.on("SIGINT",()=>{cancelled=true;console.error("INFO | Interrupcao solicitada; aguardando o teste atual e limpeza.");});process.on("SIGTERM",()=>{cancelled=true;});
 try{
  await step(pre,async()=>{assert(Number(process.versions.node.split(".")[0])>=24,"Node.js 24+ requerido para os testes TypeScript");verifyManifest();if(mode!=="model"){await free(8088);await free(3000);locateMaven();const java=spawnSync("java",["-version"],{encoding:"utf8",timeout:15000,windowsHide:true});assert(java.status===0&&/version "25(?:[."])/.test((java.stdout||"")+(java.stderr||"")),"Java 25 requerido");docker(["version"]);docker(["image","inspect","postgres:17"]);assert(fs.existsSync(path.join(web,"node_modules","next","dist","bin","next")),"Execute npm.cmd install em apps/web");mainConfig();}});
  for(let i=0;i<models.length;i++)await step(modelSteps[i],()=>script(models[i],["model"]));
  await step(monitoringModel,()=>run(process.execPath,[path.join(__dirname,"wjbank-monitoring.cjs"),"model"]));
  await step(devopsModel,()=>run(process.execPath,[path.join(__dirname,"wjbank-devops.cjs"),"model"]));
  await step(recoveryModel,()=>run(process.execPath,[path.join(__dirname,"wjbank-recovery.cjs"),"model"]));
  await step(cloudModel,()=>run(process.execPath,[path.join(__dirname,"wjbank-cloud-check.cjs")]));
  if(mode==="model")return;
  await step(before,async()=>{assert.equal(mainRead("BEGIN READ ONLY; SELECT string_agg(version,',' ORDER BY installed_rank) FROM bank.flyway_schema_history WHERE success AND version IS NOT NULL; COMMIT;"),Array.from({length:18},(_,i)=>i+1).join(","),"Aplique V18 iniciando o backend local e encerre-o antes da homologacao");assert.equal(mainRead("BEGIN READ ONLY; SELECT current_user,has_table_privilege(current_user,'bank.journal_entry','INSERT'),has_table_privilege(current_user,'bank.registered_identity','SELECT'); COMMIT;","app"),"wjbank_app|f|f");mainBefore=fingerprint();});
  await step(mavenTest,()=>command("mvn",["test"],core,cleanEnv()));
  await step(webCheck,()=>command("npm",["run","typecheck"],web,cleanEnv()));
  await step(webBuild,async()=>{await command("npm",["run","build"],web,cleanEnv());verifyManifest();});
  await step(jarBuild,()=>command("mvn",["-q","-DskipTests","package"],core,cleanEnv()));
  if(mode==="devops")await step(devopsStep,()=>run(process.execPath,[path.join(__dirname,"wjbank-devops.cjs"),"verify"],{env:cleanEnv()}));
  await step(start,startStack);
  if(mode==="observability"){
   await step(obsStep,async()=>{targetCheck();assert(next&&!next.exited,"Next.js descartavel nao esta ativo");await run(process.execPath,[path.join(__dirname,"wjbank-monitoring.cjs"),"isolated"],{stdio:["inherit","inherit","inherit","ipc"],env:{...process.env,...isolationEnv(),WJBANK_MONITORING_TOKEN:monitoringToken,WJBANK_PERF_SPRING_PID:String(spring.child.pid),WJBANK_PERF_NEXT_PID:String(next.child.pid)}});});
   await step(clean,cleanup,{always:true});return;
  }
  if(["performance","devops","recovery"].includes(mode)){
   await step(loadStep,async()=>{targetCheck();assert(next&&!next.exited,"Next.js descartavel nao esta ativo");await run(process.execPath,[path.join(__dirname,"wjbank-performance-check.cjs"),"run"],{stdio:["inherit","inherit","inherit","ipc"],env:{...process.env,...isolationEnv(),WJBANK_PERF_SPRING_PID:String(spring.child.pid),WJBANK_PERF_NEXT_PID:String(next.child.pid)}});});
   if(mode==="recovery")await step(recoveryStep,async()=>{targetCheck();await stop(next);await stop(spring);await run(process.execPath,[path.join(__dirname,"wjbank-recovery.cjs"),"drill"],{env:{...cleanEnv(),...isolationEnv()}});});
   await step(clean,cleanup,{always:true});return;
  }
  await step(ledger,()=>run(process.execPath,[path.join(__dirname,"wjbank-db.cjs"),"verify"],{env:{...process.env,...isolationEnv()}}));
  for(let i=0;i<legacy.length;i++)await step(legacy[i],async()=>{if(i>0){await stop(spring);await startSpring();resetTestAuthAdmission();}targetCheck();await script(["identity","registered","accounts","transfers","web"][i],[],isolationEnv());});
  await step(landing,()=>script("landing"));
  await step(nav,()=>script("navigation"));
  for(let i=0;i<modules.length;i++)await step(uiSteps[i],()=>script(modules[i]+"-ui"));
  await step(restart,async()=>{await stop(spring);await startSpring();resetTestAuthAdmission();});
  await step(flow,()=>run(process.execPath,[path.join(__dirname,"wjbank-homologation-flow.cjs")],{env:{...process.env,...isolationEnv()}}));
  await step(securityPrepare,async()=>{resetTestAuthAdmission();targetCheck();await script("security",["prepare"],isolationEnv());});
  await step(securityRestart,async()=>{await stop(spring);await startSpring();});
  await step(securityPersist,async()=>{targetCheck();await script("security",["restart"],isolationEnv());});
  await step(clean,cleanup,{always:true});
  for(let i=0;i<backend.length;i++)await step(backendSteps[i],()=>script(backend[i],["isolated"]));
 }catch(e){console.error("INFO | Bateria interrompida; as etapas restantes nao sao consideradas homologadas.");}
 finally{
  if(mode!=="model"){
   if(container||spring&&!spring.exited||next&&!next.exited||tmp)try{if(clean.status==="FAIL")await cleanup();else await step(clean,cleanup,{always:true});}catch{}
   if(mainBefore!==null)try{await step(mainAfter,async()=>{assert(fingerprint()===mainBefore,"O banco principal mudou; investigar antes de prosseguir");console.log("PASS | Inventario e digests iguais; nenhum valor de credencial ou dado de cliente exibido");},{always:true});}catch{}
  }
  report();
 }
}
main().catch(e=>{console.error("STOP | "+errorText(e));process.exitCode=1;});
