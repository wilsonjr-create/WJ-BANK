"use strict";
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto"),os=require("node:os"),assert=require("node:assert/strict");
const {spawn,spawnSync}=require("node:child_process");
const target=require("./wjbank-homologation-target.cjs");
const root=path.resolve(__dirname,".."),infra=path.join(root,"infra"),monitor=path.join(infra,"monitoring"),local=path.join(monitor,".local");
const INTERVAL=30000,MAX_BYTES=1024*1024,MAX_SAMPLES=12000;
const SQL="BEGIN READ ONLY; SET LOCAL statement_timeout='2s'; SELECT numbackends,xact_commit,xact_rollback,blks_read,blks_hit,deadlocks,temp_bytes FROM pg_stat_database WHERE datname=current_database(); COMMIT;";
const dbNames=["connections","commits_total","rollbacks_total","blocks_read_total","blocks_hit_total","deadlocks_total","temp_bytes_total"];
const families=/^(?:wjbank_http_duration_seconds(?:_bucket|_count|_sum|_max)?|jvm_memory_(?:used|max|committed)_bytes|jvm_threads_(?:live|daemon|peak)_threads|jvm_gc_pause_seconds(?:_bucket|_count|_sum|_max)?|process_(?:cpu_usage|uptime_seconds)|system_cpu_usage|hikaricp_connections(?:_active|_idle|_pending|_max|_min|_timeout_total)?|jdbc_connections_(?:active|idle|max|min))$/;
const group=new Set(["auth","accounts","dashboard","transfers","recipients","pockets","goals","spending","exchange","investments","benefits","settings","other"]);
const status=new Set(["200","201","204","400","401","403","404","409","413","415","429","500","503","5XX_OTHER","OTHER"]);
const log=(event,fields={})=>console.log(JSON.stringify({time:new Date().toISOString(),event,...fields}));
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function exactToken(p){const s=fs.readFileSync(p,"utf8").trim();assert(/^[a-f0-9]{64}$/.test(s),"Invalid monitoring secret");return s;}
function prepare(dir){
 fs.mkdirSync(dir,{recursive:true,mode:0o700});fs.mkdirSync(path.join(dir,"snapshots"),{recursive:true,mode:0o755});
 for(const [n,mode] of [["metrics-token",0o600],["grafana-password",0o444]]){
  const file=path.join(dir,n);if(!fs.existsSync(file))fs.writeFileSync(file,crypto.randomBytes(32).toString("hex")+"\n",{mode,flag:"wx"});
  exactToken(file);
 }
 assert.notEqual(exactToken(path.join(dir,"metrics-token")),exactToken(path.join(dir,"grafana-password")));
}
function sync(cmd,args,options={}){
 const r=spawnSync(cmd,args,{cwd:root,encoding:"utf8",windowsHide:true,timeout:30000,maxBuffer:2*MAX_BYTES,...options});
 if(r.error||r.status!==0)throw Error(cmd+" "+args[0]+" failed (exit "+(r.status??"unavailable")+")");
 return r.stdout.trim();
}
function dc(dir,project,args,{isolated=false,timeout=30000,stdio}={}){
 assert(project==="wjbank-monitoring"||/^wjbank-mon-[a-f0-9]{16}$/.test(project));
 assert.equal(project!=="wjbank-monitoring",isolated);
 const env={...process.env,WJBANK_MON_DIR:dir.replace(/\\/g,"/"),WJBANK_GRAFANA_PORT:isolated?"3310-3399":"3300"};
 return sync("docker",["compose","-p",project,"-f",path.join(monitor,"compose.yml"),...args],{env,timeout,...(stdio?{stdio}:{})});
}
// Validate actual engine bindings, not the human-readable output of compose port.
function validatePorts(ports,service,isolated){
 assert(ports===null||ports&&typeof ports==="object"&&!Array.isArray(ports),"Invalid Docker port mapping");
 const live=Object.entries(ports||{}).filter(([,bindings])=>bindings!==null&&!(Array.isArray(bindings)&&bindings.length===0));
 if(service!=="grafana"){assert.equal(live.length,0,service+" must not publish any host ports");return null;}
 assert(live.length===1&&live[0][0]==="3000/tcp","Grafana must publish exactly its HTTP port");
 const bindings=live[0][1];
 assert(Array.isArray(bindings)&&bindings.length===1&&bindings[0].HostIp==="127.0.0.1","Grafana must bind exclusively to IPv4 loopback");
 const port=bindings[0].HostPort;assert(typeof port==="string"&&/^\d{1,5}$/.test(port),"Grafana host port missing");
 const n=Number(port);assert(isolated?n>=3310&&n<=3399:n===3300,"Grafana host port outside allowed range");return n;
}
function validateNetworks(networks,service,project){
 assert(networks&&typeof networks==="object"&&!Array.isArray(networks),"Invalid Docker network mapping");
 const expected=service==="grafana"?[project+"_grafana_ingress",project+"_telemetry"]:[project+"_telemetry"];
 assert(Object.keys(networks).sort().join("|")===expected.sort().join("|"),service+" unexpected network attachment");
}
function verifyBindings(dir,project,isolated){
 let port;
 for(const service of ["exporter","prometheus","grafana"]){
  const id=dc(dir,project,["ps","-q",service],{isolated});
  assert(/^[a-f0-9]{12,64}$/.test(id),"Expected exactly one running monitoring container: "+service);
  const inspect=fmt=>sync("docker",["inspect","--type","container","--format",fmt,id]);
  const labels=JSON.parse(inspect("{{json .Config.Labels}}"));
  assert(labels&&labels["com.docker.compose.project"]===project&&labels["com.docker.compose.service"]===service,"Container ownership mismatch");
  assert.equal(inspect("{{.State.Running}}"),"true","Monitoring container is not running");
  const exposed=validatePorts(JSON.parse(inspect("{{json .NetworkSettings.Ports}}")),service,isolated);
  validateNetworks(JSON.parse(inspect("{{json .NetworkSettings.Networks}}")),service,project);
  if(service==="grafana")port=exposed;
 }
 const network=JSON.parse(sync("docker",["network","inspect","--format","{{json .Internal}}",project+"_telemetry"]));
 assert.equal(network,true,"Telemetry network must remain internal");
 assert(Number.isInteger(port),"Grafana host port missing");
 console.log("PASS | Docker bindings verified: Grafana loopback "+port+"; Prometheus/exporter unpublished; telemetry network internal");
 return port;
}
function parseLabels(s){
 if(!s)return {};
 const labels={};let rest=s.slice(1,-1).trim();
 while(rest){
  const m=rest.match(/^([A-Za-z_][A-Za-z0-9_]*)="([A-Za-z0-9 +._():/'-]{0,80})"(?:,|$)/);
  assert(m&&!Object.hasOwn(labels,m[1]),"Unexpected metric label");
  labels[m[1]]=m[2];rest=rest.slice(m[0].length).trim();
 }
 return labels;
}
function validLabels(name,l){
 const keys=Object.keys(l);
 if(name.startsWith("wjbank_http_duration_seconds"))
  return group.has(l.route)&&["GET","POST","OTHER"].includes(l.method)&&status.has(l.status)&&keys.every(k=>["route","method","status","le"].includes(k))&&(!Object.hasOwn(l,"le")||/^(?:\+Inf|\d+(?:\.\d+)?)$/.test(l.le))&&(name.endsWith("_bucket")===Object.hasOwn(l,"le"));
 if(name.startsWith("jvm_memory_"))return keys.length===2&&["heap","nonheap"].includes(l.area)&&typeof l.id==="string"&&l.id.length>0;
 if(name.startsWith("jvm_gc_pause_seconds"))return keys.every(k=>["action","cause","gc","le"].includes(k));
 if(name.startsWith("hikaricp_"))return keys.every(k=>k==="pool")&&(!l.pool||/^HikariPool-\d+$/.test(l.pool));
 if(name.startsWith("jdbc_connections_"))return keys.every(k=>k==="name")&&(!l.name||l.name==="dataSource");
 return keys.length===0;
}
function sanitize(raw){
 assert(Buffer.byteLength(raw)<=MAX_BYTES,"Metric payload too large");
 const out=[],seen=new Set();let samples=0;
 for(const line of raw.split(/\r?\n/)){
  const type=line.match(/^# TYPE ([A-Za-z_][A-Za-z0-9_]*) (counter|gauge|histogram|summary|untyped)$/);
  if(type){if(families.test(type[1])&&!seen.has(type[1])){out.push(line);seen.add(type[1]);}continue;}
  if(!line||line.startsWith("#"))continue;
  const m=line.match(/^([A-Za-z_:][A-Za-z0-9_:]*)(\{[^{}\r\n]*\})?\s+([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|NaN|[+-]Inf)$/);
  if(!m||!families.test(m[1]))continue;
  const labels=parseLabels(m[2]);assert(validLabels(m[1],labels),"Unexpected label in approved metric family");
  // Rebuild labels instead of forwarding arbitrary text, no timestamps or exemplars.
  const tag=Object.keys(labels).length?"{"+Object.entries(labels).map(([k,v])=>k+'="'+v+'"').join(",")+"}":"";
  out.push(m[1]+tag+" "+m[3]);assert(++samples<=MAX_SAMPLES,"Too many metrics");
 }
 assert(samples>0&&out.some(x=>x.startsWith("jvm_memory_used_bytes{")),"Missing approved JVM metrics");
 return out.join("\n")+"\n";
}
async function limitedText(r){
 assert(r.ok,"HTTP probe failed");
 const reader=r.body.getReader();let bytes=0;const chunks=[];
 try{while(true){const x=await reader.read();if(x.done)break;bytes+=x.value.length;assert(bytes<=MAX_BYTES,"Response too large");chunks.push(x.value);}}
 finally{await reader.cancel().catch(()=>{});}
 return Buffer.concat(chunks).toString("utf8");
}
function dbRead(isolated){
 if(isolated){target.verify();return target.text("app",SQL);}
 const result=sync("docker",["compose","--project-name","wjbank-local","--env-file",path.join(infra,".env"),"-f",path.join(infra,"compose.yml"),"exec","-T","postgres","sh","-c",'export PGPASSWORD="$WJBANK_APP_PASSWORD"; exec psql -X -w -h 127.0.0.1 -U wjbank_app -d wjbank -qAt -v ON_ERROR_STOP=1'],{input:SQL,timeout:8000});
 return result;
}
function dbPayload(value){
 const a=value.trim().split("|");assert(a.length===dbNames.length&&a.every(v=>/^\d{1,20}$/.test(v)),"Unexpected PostgreSQL aggregates");
 return a.map((v,i)=>"# TYPE wjbank_postgres_"+dbNames[i]+" "+(dbNames[i].endsWith("_total")?"counter":"gauge")+"\nwjbank_postgres_"+dbNames[i]+" "+v+"\n").join("");
}
function atomic(dir,text){
 const file=path.join(dir,"snapshots","wjbank.prom"),tmp=file+"."+crypto.randomBytes(6).toString("hex")+".tmp";
 try{fs.writeFileSync(tmp,text,{flag:"wx",mode:0o644});fs.renameSync(tmp,file);}finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
}
async function snapshot(dir,token,isolated=false){
 let metrics="",backend=0,db="",postgres=0,web=0;
 try{
  const h=await fetch("http://127.0.0.1:8088/actuator/health",{redirect:"error",signal:AbortSignal.timeout(4000)});
  assert(h.ok&&JSON.parse(await limitedText(h)).status==="UP");
  const r=await fetch("http://127.0.0.1:8088/actuator/prometheus",{headers:{"X-WJ-Metrics-Key":token,Accept:"text/plain; version=0.0.4"},redirect:"error",signal:AbortSignal.timeout(5000)});
  metrics=sanitize(await limitedText(r));backend=1;
 }catch{/* Only report probe state; no headers, bodies or exceptions. */}
 try{db=dbPayload(dbRead(isolated));postgres=1;}catch{}
 try{const r=await fetch("http://127.0.0.1:3000/",{signal:AbortSignal.timeout(4000),redirect:"error"});web=r.ok?1:0;await r.body?.cancel();}catch{}
 const now=Math.floor(Date.now()/1000),state={backend,postgres,web};
 const header=Object.entries({backend_up:backend,postgres_up:postgres,web_up:web,snapshot_timestamp_seconds:now}).map(([k,v])=>"# TYPE wjbank_"+k+" gauge\nwjbank_"+k+" "+v+"\n").join("");
 atomic(dir,header+metrics+db);log("monitoring.snapshot",state);return {state,metrics};
}
function locateMaven(){
 if(process.platform!=="win32")return;
 if(spawnSync("where.exe",["mvn.cmd"],{stdio:"ignore"}).status===0)return;
 const candidates=[];function walk(p,d=0){if(d>7||!fs.existsSync(p))return;for(const x of fs.readdirSync(p,{withFileTypes:true})){const q=path.join(p,x.name);if(x.isFile()&&x.name.toLowerCase()==="mvn.cmd")candidates.push(q);else if(x.isDirectory()&&!x.isSymbolicLink())walk(q,d+1);}}
 walk(path.join(os.homedir(),".m2","wrapper","dists"));assert(candidates.length,"Maven nao encontrado");candidates.sort((a,b)=>b.localeCompare(a,undefined,{numeric:true}));const k=Object.keys(process.env).find(x=>x.toLowerCase()==="path")||"Path";process.env[k]=path.dirname(candidates[0])+path.delimiter+process.env[k];
}
async function probe(token){
 const url="http://127.0.0.1:8088/actuator/prometheus";
 const call=(headers={})=>fetch(url,{headers,redirect:"manual",signal:AbortSignal.timeout(5000)});
 for(const headers of [{},{"X-WJ-Metrics-Key":"0".repeat(64)},{"X-WJ-Metrics-Key":token,Cookie:"WJBANK_SESSION=fake"},{"X-WJ-Metrics-Key":token,Origin:"http://127.0.0.1:8088"}]){
  const r=await call(headers);assert([401,403].includes(r.status),"Private metric endpoint accepted invalid access");await r.body?.cancel();
 }
 for(const endpoint of ["/actuator/env","/actuator/beans","/actuator/heapdump","/actuator/configprops","/actuator/metrics"]){
  const r=await fetch("http://127.0.0.1:8088"+endpoint,{headers:{"X-WJ-Metrics-Key":token},signal:AbortSignal.timeout(5000)});assert([401,403,404].includes(r.status),"Sensitive actuator exposed");await r.body?.cancel();
 }
 const b=await fetch("http://127.0.0.1:3000/api/banking/actuator/prometheus",{headers:{"X-WJ-Metrics-Key":token},signal:AbortSignal.timeout(5000)});assert([400,401,403,404].includes(b.status));await b.body?.cancel();
 const denied=await fetch("http://127.0.0.1:8088/api/v1/dashboard",{signal:AbortSignal.timeout(5000)});assert.equal(denied.status,401);await denied.body?.cancel();
 const metrics=sanitize(await limitedText(await call({"X-WJ-Metrics-Key":token,Accept:"text/plain; version=0.0.4"})));
 assert(metrics.includes('route="dashboard"')&&metrics.includes('status="401"')&&metrics.includes("wjbank_http_duration_seconds_bucket"),"Missing bounded auth refusal or latency series");
 console.log("PASS | Metrics key, banking isolation, BFF denial, sensitive endpoints and bounded histogram");
}
async function checkGrafana(dir,port){
 const base="http://127.0.0.1:"+port,password=exactToken(path.join(dir,"grafana-password")),headers={Authorization:"Basic "+Buffer.from("wjbank-ops:"+password).toString("base64")};
 let stage="health";
 for(let i=0;i<60;i++){try{
  stage="health";const h=await fetch(base+"/api/health",{signal:AbortSignal.timeout(1500)});if(!h.ok)throw Error();
  stage="anonymous-denial";const no=await fetch(base+"/api/dashboards/uid/wjbank-operations",{signal:AbortSignal.timeout(2000),redirect:"manual"});assert([401,403,302].includes(no.status));await no.body?.cancel();
  stage="authenticated-dashboard";const r=await fetch(base+"/api/dashboards/uid/wjbank-operations",{headers,signal:AbortSignal.timeout(2500)});const j=JSON.parse(await limitedText(r));assert.equal(j.dashboard.uid,"wjbank-operations");assert.equal(j.dashboard.panels.length,16);
  stage="datasource";const ds=await fetch(base+"/api/datasources/uid/wjbank-prometheus",{headers,signal:AbortSignal.timeout(2500)});assert.equal(JSON.parse(await limitedText(ds)).url,"http://prometheus:9090");
  stage="datasource-query";const proxy=await fetch(base+"/api/datasources/proxy/uid/wjbank-prometheus/api/v1/query?query=wjbank_backend_up",{headers,signal:AbortSignal.timeout(3000)});const q=JSON.parse(await limitedText(proxy));assert.equal(q.status,"success");assert(q.data.result.some(x=>x.value[1]==="1"));return;
 }catch{await wait(1000);}}
 throw Error("Grafana verification failed at phase: "+stage);
}
async function verifyStack(dir,project,isolated){
 const opts={isolated},cmd=args=>dc(dir,project,args,opts);
 cmd(["exec","-T","prometheus","promtool","check","config","/etc/prometheus/prometheus.yml"]);
 cmd(["exec","-T","-w","/etc/prometheus","prometheus","promtool","test","rules","alerts.test.yml"]);
 let found=false;
 for(let i=0;i<45;i++){try{const q=cmd(["exec","-T","prometheus","promtool","query","instant","http://127.0.0.1:9090","wjbank_backend_up == 1 and on(instance,job) wjbank_postgres_up == 1 and on(instance,job) wjbank_web_up == 1 and on(instance,job) (time() - wjbank_snapshot_timestamp_seconds < 90)"]);if(/wjbank_backend_up/.test(q)&&/=>\s*1(?:\s|$)/.test(q)){found=true;break;}}catch{}await wait(1000);}
 assert(found,"Prometheus did not ingest a healthy snapshot");
 const port=verifyBindings(dir,project,isolated);await checkGrafana(dir,port);
 console.log("PASS | Prometheus scrape, alert rule test, Grafana authenticated and 16 panels provisioned");
}
function runPerformance(){
 return new Promise((resolve,reject)=>{
  const p=spawn(process.execPath,[path.join(__dirname,"wjbank-performance-check.cjs"),"run"],{cwd:root,env:process.env,stdio:["inherit","inherit","inherit","ipc"],windowsHide:true});
  p.once("error",()=>reject(Error("Performance child failed")));p.once("exit",code=>code===0?resolve():reject(Error("Performance regression failed")));
 });
}
async function isolatedRun(){
 assert(process.connected&&target.active(),"Use somente a homologacao observability");
 target.verify();const token=process.env.WJBANK_MONITORING_TOKEN;assert(/^[a-f0-9]{64}$/.test(token||""));
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"wjbank-mon-")),project="wjbank-mon-"+crypto.randomBytes(8).toString("hex");
 let interval=null,inFlight=null,started=false,stop=false;
 process.on("SIGINT",()=>{stop=true;});process.on("SIGTERM",()=>{stop=true;});
 try{
  prepare(dir);await probe(token);
  let s=await snapshot(dir,token,true);assert.deepEqual(s.state,{backend:1,postgres:1,web:1});
  started=true;dc(dir,project,["up","-d","--pull","missing"],{isolated:true,timeout:600000});
  verifyBindings(dir,project,true);
  s=await snapshot(dir,token,true);assert.deepEqual(s.state,{backend:1,postgres:1,web:1});
  // Keep the collector active throughout Prometheus/Grafana checks and the original load gate.
  interval=setInterval(()=>{if(!inFlight&&!stop){inFlight=snapshot(dir,token,true).catch(()=>{stop=true;}).finally(()=>{inFlight=null;});}},INTERVAL);
  await verifyStack(dir,project,true);assert(!stop,"Collector interrupted");
  await runPerformance();assert(!stop,"Collector interrupted");
  if(interval){clearInterval(interval);interval=null;}if(inFlight)await inFlight;const last=await snapshot(dir,token,true);assert.deepEqual(last.state,{backend:1,postgres:1,web:1});assert(last.metrics.includes('route="transfers"'),"Load metrics missing transfer series");
  let ingested=false;for(let i=0;i<40;i++){try{const q=dc(dir,project,["exec","-T","prometheus","promtool","query","instant","http://127.0.0.1:9090",'wjbank_http_duration_seconds_count{route="transfers"} > 0'],{isolated:true});if(q.includes("wjbank_http_duration_seconds_count")&&/=>\s*[1-9]/.test(q)){ingested=true;break;}}catch{}await wait(1000);}
  assert(ingested,"Prometheus did not ingest actual load metrics");
  console.log("PASS | Original performance battery with live collector and monitoring enabled; transfer metrics scraped");
 }finally{
  if(interval)clearInterval(interval);if(inFlight)await inFlight;
  if(started)dc(dir,project,["down","-v","--remove-orphans"],{isolated:true,timeout:120000});
  fs.rmSync(dir,{recursive:true,force:true});
 }
}
async function model(){
 const g=(ip,port)=>({"3000/tcp":[{HostIp:ip,HostPort:String(port)}]});
 assert.equal(validatePorts(g("127.0.0.1",3300),"grafana",false),3300);
 assert.equal(validatePorts(g("127.0.0.1",3317),"grafana",true),3317);
 assert.equal(validatePorts({"9090/tcp":null},"prometheus",true),null);
 for(const wrong of [null,{},g("0.0.0.0",3317),g("::",3317),g("127.0.0.1",3300),{"3000/tcp":[{HostIp:"127.0.0.1",HostPort:"3317"},{HostIp:"0.0.0.0",HostPort:"3317"}]}, {...g("127.0.0.1",3317),"22/tcp":[{HostIp:"127.0.0.1",HostPort:"3322"}]}])assert.throws(()=>validatePorts(wrong,"grafana",true));
 assert.throws(()=>validatePorts({"9090/tcp":[{HostIp:"127.0.0.1",HostPort:"9090"}]},"prometheus",true));
 assert.throws(()=>validatePorts({"9100/tcp":[{HostIp:"0.0.0.0",HostPort:"9100"}]},"exporter",true));
 const project="wjbank-mon-0123456789abcdef";
 validateNetworks({[project+"_telemetry"]:{}}, "prometheus",project);
 validateNetworks({[project+"_grafana_ingress"]:{},[project+"_telemetry"]:{}}, "grafana",project);
 assert.throws(()=>validateNetworks({[project+"_telemetry"]:{},[project+"_grafana_ingress"]:{}}, "prometheus",project));
 assert.throws(()=>validateNetworks({[project+"_telemetry"]:{}, "bank_default":{}}, "grafana",project));
 console.log("PASS | Engine binding invariants: empty, wildcard, duplicate, wrong port, unexpected network and exporter publication rejected");
 const raw='# TYPE jvm_memory_used_bytes gauge\njvm_memory_used_bytes{area="heap",id="G1 Old Gen",} 100\n# TYPE wjbank_http_duration_seconds histogram\nwjbank_http_duration_seconds_bucket{route="dashboard",method="GET",status="401",le="+Inf",} 1\nsecret_metric{secret="not allowed"} 1\n';
 const cleaned=sanitize(raw);assert(cleaned.includes('route="dashboard"'));assert(!cleaned.includes("secret_metric"));assert.throws(()=>sanitize(raw.replace('route="dashboard"','route="arbitrary-user-id"')));assert.throws(()=>sanitize(raw.replace('status="401"','status="401",account="abc"')));assert.throws(()=>sanitize("a".repeat(MAX_BYTES+1)));
 assert(dbPayload("1|2|3|4|5|6|7").includes("wjbank_postgres_deadlocks_total 6"));assert.throws(()=>dbPayload("1|2|password"));const dash=JSON.parse(fs.readFileSync(path.join(monitor,"grafana","dashboards","wjbank-operations.json")));assert.equal(dash.panels.length,16);assert.equal(new Set(dash.panels.map(p=>p.id)).size,16);console.log("PASS | Metric allowlist, cardinality, bounded data, PostgreSQL aggregate parser and 16 panels");
}
async function main(){
 const action=process.argv[2];assert.equal(process.argv.length,3);
 if(action==="model")return model();
 if(action==="isolated")return isolatedRun();
 assert(!target.active(),"Operational command cannot target a test stack");
 if(action==="configure"){prepare(local);log("monitoring.configured",{grafanaPasswordFile:path.join(local,"grafana-password")});return;}
 const token=exactToken(path.join(local,"metrics-token"));
 if(action==="up"){try{dc(local,"wjbank-monitoring",["up","-d","--pull","missing"],{timeout:600000});verifyBindings(local,"wjbank-monitoring",false);}catch(e){try{dc(local,"wjbank-monitoring",["down"],{timeout:120000});}catch{}throw e;}console.log("PASS | Grafana http://127.0.0.1:3300");return;}
 if(action==="down"){dc(local,"wjbank-monitoring",["down"],{timeout:120000});return;}
 if(action==="status"){console.log(dc(local,"wjbank-monitoring",["ps"]));return;}
 if(action==="backend"){locateMaven();const p=spawn(process.execPath,[path.join(__dirname,"wjbank-db.cjs"),"backend-monitoring"],{cwd:root,env:{...process.env,WJBANK_MONITORING_TOKEN:token},stdio:"inherit"});p.once("error",()=>{process.exitCode=1;});p.once("exit",code=>{process.exitCode=code??1;});return;}
 if(action==="collect"){
  let stop=false;process.on("SIGINT",()=>{stop=true;});process.on("SIGTERM",()=>{stop=true;});
  while(!stop){await snapshot(local,token);for(let i=0;i<30&&!stop;i++)await wait(1000);}return;
 }
 if(action==="verify"){await probe(token);const s=await snapshot(local,token);assert.deepEqual(s.state,{backend:1,postgres:1,web:1});await verifyStack(local,"wjbank-monitoring",false);return;}
 throw Error("Use configure | up | backend | collect | status | verify | down");
}
if(require.main===module)main().catch(e=>{console.error("STOP | "+String(e.message).slice(0,180));process.exitCode=1;});
