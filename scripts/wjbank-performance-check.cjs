"use strict";
// Bounded local benchmark: never accepts a URL or connects to a normal database.
const assert=require("node:assert/strict"),crypto=require("node:crypto"),fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {spawnSync}=require("node:child_process");
const {performance}=require("node:perf_hooks");
const target=require("./wjbank-homologation-target.cjs");
const WEB="http://127.0.0.1:3000",BACK="http://127.0.0.1:8088";
const USERS=8,MAX_CONCURRENCY=16,MAX_REQUESTS=1400,MAX_STAGE=192,REQUEST_TIMEOUT=25000;
const budgets={public:2000,backend:1500,bff:2500,write:5000};
const results=[];
let calls=0,stopping=false;
const uuid=()=>crypto.randomUUID();
const round=n=>Math.round(n*100)/100;
const quantile=(sorted,q)=>sorted[Math.max(0,Math.ceil(q*sorted.length)-1)];
function summarize(samples,elapsed,concurrency,budget){
 assert(samples.length>0&&elapsed>0&&samples.every(s=>Number.isFinite(s.ms)&&s.ms>=0));
 const all=samples.map(s=>s.ms).sort((a,b)=>a-b),statuses={};
 for(const s of samples)statuses[s.status]=(statuses[s.status]||0)+1;
 const errors=samples.filter(s=>!s.ok).length,p95=quantile(all,.95),p99=quantile(all,.99);
 return {requests:samples.length,concurrency,durationMs:round(elapsed),requestsPerSecond:round(samples.length*1000/elapsed),p50Ms:round(quantile(all,.5)),p95Ms:round(p95),p99Ms:round(p99),maxMs:round(all.at(-1)),errors,expectedRejections:samples.filter(s=>s.ok&&s.status>=400).length,bytes:samples.reduce((v,s)=>v+s.bytes,0),statuses,p95BudgetMs:budget??null,pass:errors===0&&(budget==null||p95<=budget&&p99<=budget*2)};
}
async function pool(count,concurrency,work){
 assert(Number.isInteger(count)&&count>0&&count<=MAX_STAGE&&Number.isInteger(concurrency)&&concurrency>0&&concurrency<=MAX_CONCURRENCY);
 let cursor=0;const output=new Array(count);
 await Promise.all(Array.from({length:Math.min(count,concurrency)},async()=>{
  while(!stopping&&cursor<count){const i=cursor++;try{output[i]=await work(i);}catch(e){output[i]={status:"ERROR",ok:false,ms:0,bytes:0};}}
 }));
 assert(!stopping&&output.filter(Boolean).length===count&&cursor===count,"Carga interrompida");
 return output;
}
async function request(client,method,route,{direct=false,publicPage=false,body,headers={},expected=200,validate,trackCookie=false}={}){
 assert(!stopping,"Carga interrompida");
 assert(++calls<=MAX_REQUESTS,"Orcamento de requisicoes excedido");
 const origin=direct?BACK:WEB,url=origin+(publicPage?route:(direct?"/api/v1/":"/api/banking/")+route);
 const t=performance.now();let status="ERROR",bytes=0,ok=false,data=null,retryAfter=null;
 try{
  const r=await fetch(url,{method,redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(REQUEST_TIMEOUT),headers:{...(method==="POST"?{Origin:origin}:{}),...(client?.cookie?{Cookie:client.cookie}:{}),...(client?.scope?{"X-WJ-Expected-Scope":client.scope}:{}),...(body===undefined?{}:{"Content-Type":"application/json"}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
  status=r.status;retryAfter=r.headers.get("retry-after");
  if(trackCookie&&client)for(const line of r.headers.getSetCookie())if(line.startsWith("WJBANK_SESSION="))client.cookie=/Max-Age=0/i.test(line)?"":line.split(";")[0];
  const raw=await r.text();bytes=Buffer.byteLength(raw);
  if(!publicPage&&raw)data=JSON.parse(raw);
  ok=(Array.isArray(expected)?expected.includes(status):status===expected)&&(!publicPage?/no-store/i.test(r.headers.get("cache-control")||""):bytes>0);
  if(ok&&validate)validate(data,status,retryAfter,raw);
 }catch{ok=false;}
 return {status,ok,ms:performance.now()-t,bytes,data,retryAfter};
}
async function required(client,method,route,options={}){
 const s=await request(client,method,route,options);
 assert(s.ok,"Falha em "+method+" "+route+" (HTTP "+s.status+")");return s.data;
}
async function csrf(client){
 const j=await required(client,"GET","auth/csrf",{trackCookie:true});assert(j&&j.headerName&&j.token&&client.cookie);
 return {[j.headerName]:j.token};
}
async function post(client,route,body,options={}){
 return required(client,"POST",route,{body,headers:client.csrf,...options,trackCookie:true});
}
async function stage(name,count,concurrency,budget,work){
 const t=performance.now(),samples=await pool(count,concurrency,work);
 const row={name,...summarize(samples,performance.now()-t,concurrency,budget)};
 results.push(row);
 console.log((row.pass?"PASS":"FAIL")+" | "+name+" | n="+count+" c="+concurrency+" | "+row.requestsPerSecond+" req/s | p50 "+row.p50Ms+" ms | p95 "+row.p95Ms+" ms | p99 "+row.p99Ms+" ms | erros "+row.errors+" | recusas esperadas "+row.expectedRejections);
 assert(row.pass,"SLO local ou contrato violado: "+name);
 return samples;
}
const sql=q=>target.text("migrator","BEGIN READ ONLY;\n"+q+"\nCOMMIT;");
function dbCounters(){
 const [deadlocks,commits,rollbacks,blocksRead,blocksHit]=sql("SELECT deadlocks,xact_commit,xact_rollback,blks_read,blks_hit FROM pg_stat_database WHERE datname=current_database();").split("|").map(Number);
 assert([deadlocks,commits,rollbacks,blocksRead,blocksHit].every(Number.isSafeInteger));
 return {deadlocks,commits,rollbacks,blocksRead,blocksHit};
}
function processSample(pid){
 if(!/^\d+$/.test(pid||"")||Number(pid)<1)return null;
 const win=process.platform==="win32";
 const cmd=win?"powershell.exe":"ps",args=win?["-NoProfile","-NonInteractive","-Command","$p=Get-Process -Id "+pid+" -ErrorAction Stop; [Console]::WriteLine(('{0}|{1}' -f $p.WorkingSet64,$p.CPU))"]:["-p",pid,"-o","rss=,time="];
 const r=spawnSync(cmd,args,{encoding:"utf8",timeout:8000,windowsHide:true});
 if(r.status!==0)return null;
 if(win){const [rss,cpu]=r.stdout.trim().split("|");const rssBytes=Number(rss),cpuSeconds=Number((cpu||"").replace(",","."));return Number.isFinite(rssBytes)&&rssBytes>0&&Number.isFinite(cpuSeconds)?{rssBytes,cpuSeconds}:null;}
 const m=r.stdout.trim().match(/^(\d+)\s+(?:(\d+)-)?(\d+):(\d+):(\d+)$/);
 return m?{rssBytes:Number(m[1])*1024,cpuSeconds:Number(m[2]||0)*86400+Number(m[3])*3600+Number(m[4])*60+Number(m[5])}:null;
}
function resources(){
 const r=spawnSync("docker",["stats","--no-stream","--format","{{.CPUPerc}}|{{.MemUsage}}",target.verify()],{encoding:"utf8",timeout:15000,windowsHide:true});
 return {at:new Date().toISOString(),spring:processSample(process.env.WJBANK_PERF_SPRING_PID),next:processSample(process.env.WJBANK_PERF_NEXT_PID),postgres:r.status===0?r.stdout.trim().slice(0,100):null,generatorRssBytes:process.memoryUsage.rss()};
}
function dashboardValidator(client){return j=>{assert.equal(j.identity.scopeId,client.scope);assert.equal(j.account.publicRef,client.ref);assert.equal(j.simulated,true);assert.equal(j.account.currency,"EUR");assert(/^\d+$/.test(j.account.balanceMinor));};}
async function createClient(prefix,i){
 const client={cookie:"",scope:null,csrf:null,ref:null,expected:i<4?1000000n:0n};
 const username=prefix+"-"+i,password=crypto.randomBytes(24).toString("base64url");
 client.csrf=await csrf(client);
 await post(client,"auth/register",{username,password},{expected:201});
 client.csrf=await csrf(client);
 const logged=await post(client,"auth/login",{username,password});assert.match(logged.scopeId,/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);client.scope=logged.scopeId;
 // HTTP must resolve to the exact new scope inside the owned container before any money mutation.
 assert.equal(sql("SELECT count(*) FROM bank.banking_scope WHERE id='"+client.scope+"'::uuid;"),"1");
 client.csrf=await csrf(client);
 const a=await post(client,"accounts/primary");assert.equal(a.balanceMinor,"0");assert.equal(a.currency,"EUR");client.ref=a.publicRef;
 if(i<4){const f=await post(client,"accounts/primary/simulation-funding");assert.equal(f.amountMinor,"1000000");}
 return client;
}
function transfer(client,recipient,key,amount,expected=200){
 return request(client,"POST","transfers",{body:{recipientRef:recipient.ref,amountMinor:amount},headers:{...client.csrf,"Idempotency-Key":key},expected,validate:(j,status)=>{if(status===200){assert.equal(j.recipientRef,recipient.ref);assert.equal(j.amountMinor,amount);assert.equal(j.currency,"EUR");assert.equal(j.simulated,true);assert.equal(typeof j.replayed,"boolean");assert.match(j.transferId,/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);}else assert.equal(j.code,"INSUFFICIENT_FUNDS");}});
}
function ledgerCounts(){
 const a=sql("SELECT (SELECT count(*) FROM bank.internal_transfer),(SELECT count(*) FROM bank.journal_entry WHERE operation_type='INTERNAL_TRANSFER'),(SELECT count(*) FROM bank.journal_posting p JOIN bank.journal_entry j ON p.journal_entry_id=j.id WHERE j.operation_type='INTERNAL_TRANSFER'),(SELECT count(*) FROM (SELECT j.id FROM bank.journal_entry j LEFT JOIN bank.journal_posting p ON p.journal_entry_id=j.id GROUP BY j.id HAVING count(p.id)<>2 OR coalesce(sum(CASE p.side WHEN 'DEBIT' THEN p.amount_minor WHEN 'CREDIT' THEN -p.amount_minor ELSE 0 END),0)<>0) invalid);").split("|").map(Number);
 assert.equal(a.length,4);return a;
}
function queryPlan(scope){
 assert.match(scope,/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);
 const j=JSON.parse(sql("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT id,recorded_at FROM bank.journal_entry WHERE scope_id='"+scope+"'::uuid ORDER BY recorded_at DESC,id DESC LIMIT 50;"))[0];
 const nodes=[];function walk(n){nodes.push({type:n["Node Type"],index:n["Index Name"]??null,rows:n["Actual Rows"],sharedHitBlocks:n["Shared Hit Blocks"]??0,sharedReadBlocks:n["Shared Read Blocks"]??0});for(const c of n.Plans||[])walk(c);}walk(j.Plan);
 return {query:"Recent journal index probe (synthetic fixture, not full API plan)",planningMs:j["Planning Time"],executionMs:j["Execution Time"],nodes};
}
async function run(){
 const details={startedAt:new Date().toISOString(),host:{platform:process.platform,logicalCpus:os.cpus().length,totalRamBytes:os.totalmem(),node:process.version},profile:"bounded-local-v1",limits:{users:USERS,concurrency:MAX_CONCURRENCY,maxRequests:MAX_REQUESTS,timeoutMs:REQUEST_TIMEOUT,budgets},stages:results};
 let verified=false;
 try{
  assert(process.connected&&typeof process.send==="function","Execute somente via wjbank-homologation.cjs performance");
  target.verify();assert.equal(sql("SELECT count(*) FROM bank.banking_scope;"),"0");verified=true;
  assert.equal(sql("SELECT count(*) FROM bank.flyway_schema_history WHERE version ~ '^[0-9]+$' AND success;"),"18");
  const prefix="wjperf-"+crypto.randomBytes(6).toString("hex"),clients=[];
  for(let i=0;i<USERS;i++)clients.push(await createClient(prefix,i));
  assert.equal(new Set(clients.map(c=>c.scope)).size,USERS);assert.equal(sql("SELECT count(*) FROM bank.banking_scope;"),String(USERS));
  details.resourcesBefore=resources();details.databaseBefore=dbCounters();
  const base=ledgerCounts();assert.deepEqual(base,[0,0,0,0]);
  console.log("PASS | Oito identidades isoladas, quatro concessoes sinteticas e seguranca ativa");
  await stage("warmup",16,4,null,i=>request(clients[i%USERS],"GET","dashboard",{validate:dashboardValidator(clients[i%USERS])}));
  await stage("landing HTML",32,8,budgets.public,()=>request(null,"GET","/",{publicPage:true,validate:(_j,_s,_r,raw)=>assert(raw.includes("WJ"))}));
  for(const [n,c] of [[48,1],[96,8],[128,16]]){
   for(const direct of [true,false])await stage((direct?"Spring dashboard":"BFF dashboard")+" c"+c,n,c,direct?budgets.backend:budgets.bff,i=>{const u=clients[i%USERS];return request(u,"GET","dashboard",{direct,validate:dashboardValidator(u)});});
  }
  assert.deepEqual(ledgerCounts(),base,"Leitura alterou ledger");
  // Two deliveries per key, 64 unique operations across four senders and receivers.
  const ops=Array.from({length:64},(_,i)=>({sender:clients[i%4],recipient:clients[4+i%4],key:uuid(),amount:"100"}));
  const duplicates=ops.flatMap(op=>[op,op]);
  const deliveries=await stage("BFF concurrent transfer and replay",duplicates.length,16,budgets.write,i=>{const o=duplicates[i];return transfer(o.sender,o.recipient,o.key,o.amount);});
  for(let i=0;i<ops.length;i++){const a=deliveries[2*i].data,b=deliveries[2*i+1].data;assert.equal(a.transferId,b.transferId);assert.notEqual(a.replayed,b.replayed);ops[i].sender.expected-=100n;ops[i].recipient.expected+=100n;}
  assert.equal(new Set(deliveries.map(s=>s.data.transferId)).size,64);
  // Exactly three debits of EUR 3000 fit; the fourth must be refused.
  const hot=clients[0],recipient=clients[4],race=await stage("BFF insufficient balance race",4,4,budgets.write,()=>transfer(hot,recipient,uuid(),"300000",[200,409]));
  assert.equal(race.filter(s=>s.status===200).length,3);assert.equal(race.filter(s=>s.status===409).length,1);hot.expected-=900000n;recipient.expected+=900000n;
  details.ledger={transfers:67,journals:134,postings:268};assert.deepEqual(ledgerCounts(),[67,134,268,0]);
  const filters={from:"",to:"",direction:"ALL",operation:"ALL",minMinor:"",maxMinor:"",query:"",offset:0,limit:25,asOf:null};
  await stage("BFF mixed dashboard and statement",192,16,budgets.bff,i=>{const u=clients[Math.floor(i/2)%USERS];return i%2?request(u,"POST","accounts/primary/statement/query",{body:filters,headers:u.csrf,validate:j=>{assert.equal(j.balanceMinor,String(u.expected));assert.equal(j.netMinor,String(u.expected));}}):request(u,"GET","dashboard",{validate:j=>{dashboardValidator(u)(j);assert.equal(j.account.balanceMinor,String(u.expected));}});});
  for(const u of clients){const j=await required(u,"GET","dashboard",{validate:dashboardValidator(u)});assert.equal(j.account.balanceMinor,String(u.expected));assert(u.expected>=0n);}
  assert.equal(clients.reduce((sum,c)=>sum+c.expected,0n),4000000n);assert.deepEqual(ledgerCounts(),[67,134,268,0]);
  console.log("PASS | 67 transferencias, 134 journals, 268 postings e saldos conservados");
  // Security probes only on synthetic local identities. No rate limiter reset.
  const a=clients[0],b=clients[1];
  await required(null,"GET","dashboard",{expected:401});
  await required(a,"POST","transfers",{body:{recipientRef:b.ref,amountMinor:"1"},headers:{"Idempotency-Key":uuid()},expected:403});
  await required(a,"POST","transfers",{body:{recipientRef:b.ref,amountMinor:"1"},headers:{...a.csrf,"Idempotency-Key":uuid(),"X-WJ-Expected-Scope":b.scope},expected:409});
  const unauth={cookie:"",scope:null};unauth.csrf=await csrf(unauth);const invalid={username:prefix+"-absent",password:crypto.randomBytes(24).toString("base64url")};
  for(let i=0;i<6;i++){unauth.csrf=await csrf(unauth);await post(unauth,"auth/login",invalid,{expected:i===5?429:401,validate:(_j,status,retry)=>{if(status===429)assert.equal(retry,"60");}});}
  assert.deepEqual(ledgerCounts(),[67,134,268,0]);details.security={anonymousDenied:true,csrfDenied:true,crossScopeDenied:true,loginThrottled:true};console.log("PASS | CSRF, sessao, escopo e rate limit preservados");
  details.queryPlan=queryPlan(hot.scope);details.databaseAfter=dbCounters();details.resourcesAfter=resources();
  assert.equal(details.databaseAfter.deadlocks-details.databaseBefore.deadlocks,0,"Deadlock PostgreSQL durante carga");
  details.result="PASS";
 }catch(e){details.result="FAIL";details.failure=String(e.message||"Falha").replace(/[\r\n]/g," ").slice(0,180);throw e;}
 finally{
  if(verified){details.completedAt=new Date().toISOString();details.httpRequests=calls;const folder=path.resolve(__dirname,"../reports");fs.mkdirSync(folder,{recursive:true});const name="WJ-BANK-PERFORMANCE-"+Date.now()+"-"+crypto.randomBytes(3).toString("hex");const json=path.join(folder,name+".json"),md=path.join(folder,name+".md");fs.writeFileSync(json,JSON.stringify(details,null,2)+"\n",{flag:"wx"});fs.writeFileSync(md,["# WJ BANK — Performance 04.03","","Resultado: "+details.result+" | "+calls+" HTTP requests","","| Cenario | N | C | req/s | p50 ms | p95 ms | p99 ms | Erros | Recusas esperadas |","|---|---:|---:|---:|---:|---:|---:|---:|---:|",...results.map(x=>"| "+[x.name,x.requests,x.concurrency,x.requestsPerSecond,x.p50Ms,x.p95Ms,x.p99Ms,x.errors,x.expectedRejections].join(" | ")+" |"),"","See JSON for process snapshots, counters and index probe. Local bounded test; not production capacity, browser metrics or endurance certification."].join("\n")+"\n",{flag:"wx"});console.log("PERF_REPORT | "+json+"\nPERF_REPORT | "+md);}
 }
}
async function model(){
 const a=Array.from({length:20},(_,i)=>({ms:i+1,status:i===0?409:200,ok:true,bytes:10})),m=summarize(a,1000,4,20);
 assert.deepEqual([m.p50Ms,m.p95Ms,m.p99Ms,m.requestsPerSecond,m.expectedRejections,m.errors,m.pass],[10,19,20,20,1,0,true]);
 assert.equal(summarize(a,1000,4,18).pass,false);assert.equal(summarize(a.map((x,i)=>i===1?{...x,ok:false}:x),1000,4,20).pass,false);
 let active=0,peak=0;const rows=await pool(30,4,async i=>{active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,1));active--;return i+1;});assert.equal(peak,4);assert.deepEqual(rows,Array.from({length:30},(_,i)=>i+1));
 await assert.rejects(()=>pool(193,4,()=>{}));await assert.rejects(()=>pool(1,17,()=>{}));
 assert.equal((await pool(1,1,()=>{throw Error("test");}))[0].ok,false);
 console.log("PASS | Percentis nearest-rank, vazao, recusas esperadas, falhas, SLO e concorrencia limitada");
}
const mode=process.argv[2];
if(mode==="model"&&process.argv.length===3)model().catch(e=>{console.error("STOP | "+e.message);process.exitCode=1;});
else if(mode==="run"&&process.argv.length===3){
 process.on("SIGINT",()=>{stopping=true;});process.on("SIGTERM",()=>{stopping=true;});
 run().catch(e=>{console.error("STOP | "+String(e.message).slice(0,180));process.exitCode=1;});
}else{console.error("STOP | Use o runner de homologacao no modo performance; model apenas para testes locais");process.exitCode=1;}
