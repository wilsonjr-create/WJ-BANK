"use strict";
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),crypto=require("node:crypto"),assert=require("node:assert/strict");
const {spawnSync}=require("node:child_process");
const root=path.resolve(__dirname,".."),web=path.join(root,"apps","web"),core=path.join(root,"services","banking-core");
const mode=process.argv[2]||"verify",sha=x=>crypto.createHash("sha256").update(x).digest("hex");
const scanner="aquasec/trivy:0.77.0",wait=ms=>new Promise(r=>setTimeout(r,ms));
function scannerIdentity(platform,uid,gid){
 // Bind-mounted output/cache are owned by the process creating them.
 // A capability-dropped root in the scanner cannot write a runner-owned 0755 directory.
 // Docker Desktop on Windows has different mount ownership; retain its existing identity.
 if(platform==="win32")return [];
 assert(Number.isInteger(uid)&&uid>=0&&Number.isInteger(gid)&&gid>=0,"Scanner host identity unavailable");
 return ["--user",uid+":"+gid];
}
function scannerCommand(mount,scans,out,cache,name,identity){
 return ["run","--rm","--cap-drop=ALL","--security-opt=no-new-privileges:true",...identity,
  "--env","HOME=/tmp","--mount",mount(scans,"/scan",true),"--mount",mount(out,"/out"),"--mount",mount(cache,"/cache"),
  scanner,"--cache-dir","/cache","image","--input","/scan/"+name+".tar","--scanners","vuln,secret","--list-all-pkgs",
  "--format","json","--output","/out/"+name+".json","--timeout","10m","--no-progress"];
}
function source(p){return fs.readFileSync(path.join(root,p),"utf8");}
function model(){
 const compose=source("infra/devops/compose.yml"),workflow=source(".github/workflows/wjbank-ci.yml"),entry=source("services/banking-core/container-entrypoint.sh");
 assert(compose.includes("network_mode: service:banking-core")&&compose.includes("internal: true")&&compose.includes('host_ip: "127.0.0.1"'));
 assert.equal((compose.match(/^    ports:/gm)||[]).length,1);
 assert(compose.includes("service_completed_successfully")&&compose.includes("secrets: [app_password]")&&compose.includes("secrets: [migrator_password]"));
 assert.equal((compose.match(/read_only: true/g)||[]).length,3);assert.equal((compose.match(/cap_drop: \[ALL\]/g)||[]).length,3);
 assert(entry.includes("--spring.flyway.enabled=false")&&entry.includes("--server.address=127.0.0.1"));
 for(const d of ["services/banking-core","apps/web"]){assert(/^USER \d+:\d+$/m.test(source(d+"/Dockerfile")));assert(source(d+"/.dockerignore").startsWith("**\n"));}
 assert(source("apps/web/Dockerfile").includes("npm ci")&&source("services/banking-core/Dockerfile").includes("mvn -B -ntp verify"));
 assert(workflow.includes("contents: read")&&workflow.includes("persist-credentials: false")&&workflow.includes("audit --audit-level=high"));
 assert(!/pull_request_target|write-all|contents: write|packages: write/.test(workflow));
 for(const line of workflow.match(/^\s*uses: .*$/gm)||[])assert(/@[a-f0-9]{40}\s*(?:#.*)?$/.test(line));
 assert.equal(scanPolicy({Results:[{Vulnerabilities:[{VulnerabilityID:"CVE-2026-1",Severity:"HIGH",FixedVersion:"1.2"}]}]}).blockingVulnerabilities,1);
 assert.equal(scanPolicy({Results:[{Secrets:[{}]}]}).secrets,1);
 const synthetic=scanPolicy({Results:[{Target:"usr/local/bin/helper",Secrets:[{RuleID:"test-key",Match:"DO_NOT_LEAK",Code:{Lines:[{Content:"DO_NOT_LEAK"}]}}],Vulnerabilities:[{VulnerabilityID:"CVE-2026-2",Severity:"CRITICAL",PkgName:"example",InstalledVersion:"1.0",FixedVersion:""}]}]});
 assert.deepEqual(synthetic.secretIndicators,[{rule:"test-key",target:"usr/local/bin/helper"}]);assert(!JSON.stringify(synthetic).includes("DO_NOT_LEAK"));assert.equal(synthetic.blockingVulnerabilities,1);
 assert(source("apps/web/Dockerfile").includes("gcr.io/distroless/nodejs24-debian13:nonroot")&&compose.includes("uid=65532,gid=65532"));
 const pgDocker=source("infra/devops/postgres-image/Dockerfile");
 assert(pgDocker.includes("apk upgrade --no-cache")&&pgDocker.includes("su-exec postgres id -u"));
 assert(pgDocker.includes("FROM scratch AS runtime")&&pgDocker.includes("COPY --from=prepared / /")&&pgDocker.includes("apk info -e musl")&&pgDocker.includes("test ! -L /usr/local/bin/gosu"));

 assert(compose.includes("WJBANK_POSTGRES_IMAGE")&&!/^    image: postgres:17$/m.test(compose));
 assert.deepEqual(scannerIdentity("linux",1001,1001),["--user","1001:1001"]);
 assert.deepEqual(scannerIdentity("win32",undefined,undefined),[]);
 assert.throws(()=>scannerIdentity("linux",undefined,1001));
 const scanArgs=scannerCommand((p,t,ro=false)=>p+":"+t+(ro?":ro":""),"scan","out","cache","core",scannerIdentity("linux",1001,1001));
 assert(scanArgs.includes("scan:/scan:ro")&&scanArgs.includes("cache:/cache")&&scanArgs.includes("out:/out"));
 assert.equal(scanArgs[scanArgs.indexOf("--cache-dir")+1],"/cache");
 assert.equal(scanArgs[scanArgs.indexOf("--user")+1],"1001:1001");
 assert.equal(scanArgs[scanArgs.indexOf("--scanners")+1],"vuln,secret");
 assert(scanArgs.includes("--cap-drop=ALL")&&scanArgs.includes("--security-opt=no-new-privileges:true")&&!scanArgs.some(a=>a.includes("docker.sock")));
 console.log("PASS | Infra isolada, migracao separada, imagens sem root, CI least privilege e politica de scan");
}
function scanPolicy(report){
 assert(report&&Array.isArray(report.Results)&&report.Results.length>0,"Relatorio de scan ausente/invalido");
 const high=[],secretIndicators=[],counts={UNKNOWN:0,LOW:0,MEDIUM:0,HIGH:0,CRITICAL:0};let secrets=0,blockingVulnerabilities=0;
 for(const result of report.Results){
  assert(result&&typeof result==="object");
  secrets+=(result.Secrets||[]).length;
  // Only scanner rule identifiers and path-like metadata. Never serialize Match,
  // Code, Line, Title or the raw result, which can contain credential material.
  for(const found of result.Secrets||[]){
   const rule=typeof found.RuleID==="string"&&/^[a-zA-Z0-9_-]{1,100}$/.test(found.RuleID)?found.RuleID:"unknown";
   const target=typeof result.Target==="string"&&/^[a-zA-Z0-9_./@+:-]{1,240}$/.test(result.Target)?result.Target:"[redacted]";
   secretIndicators.push({rule,target});
  }
  for(const v of result.Vulnerabilities||[]){
   const severity=Object.hasOwn(counts,v.Severity)?v.Severity:"UNKNOWN";counts[severity]++;
   if(severity==="CRITICAL"||severity==="HIGH"){
    const fix=!!v.FixedVersion; if(fix||severity==="CRITICAL")blockingVulnerabilities++;
    const safe=(x,n=150)=>typeof x==="string"&&/^[a-zA-Z0-9._/+@~:,=<>! -]{1,250}$/.test(x)?x.slice(0,n):"[unavailable]";
    high.push({id:safe(v.VulnerabilityID,100),severity,package:safe(v.PkgName),installedVersion:safe(v.InstalledVersion),fixedVersion:fix?safe(v.FixedVersion):null,fixAvailable:fix,type:safe(result.Type,80),target:safe(result.Target,180)});
   }
  }
 }
 return {counts,secrets,blockingVulnerabilities,high,secretIndicators};
}
function command(cmd,args,opts={}){
 const {live=false,...rest}=opts;
 const r=spawnSync(cmd,args,{cwd:root,encoding:"utf8",windowsHide:true,timeout:60000,maxBuffer:16*1024*1024,...(live?{stdio:"inherit"}:{}),...rest});
 if(r.error||r.status!==0)throw Error(cmd+" "+args[0]+" falhou (codigo "+(r.status??"indisponivel")+")");
 return (r.stdout||"").trim();
}
const docker=(args,opts)=>command("docker",args,opts);
function lock(){
 const p=path.join(web,"package-lock.json");
 assert(fs.existsSync(p),"package-lock.json ausente em apps/web; gere com npm install --package-lock-only --ignore-scripts e revise");
 const raw=fs.readFileSync(p),j=JSON.parse(raw),pkg=JSON.parse(source("apps/web/package.json"));
 assert([2,3].includes(j.lockfileVersion)&&j.packages&&j.packages[""],"Lockfile npm invalido");
 assert.equal(j.packages[""].name,pkg.name);
 for(const category of ["dependencies","devDependencies"])assert.deepEqual(j.packages[""][category],pkg[category],"Lockfile diverge de package.json");
 for(const [name,value] of Object.entries(j.packages))if(name&&value.resolved)assert(/^https:\/\/registry\.npmjs\.org\//.test(value.resolved)&&/^sha(512|256|1)-/.test(value.integrity||""),"Dependencia sem origem/integridade admitida: "+name);
 return sha(raw);
}
function inspect(id){const j=JSON.parse(docker(["inspect",id]));assert.equal(j.length,1);return j[0];}
function fileHash(p){const fd=fs.openSync(p,"r"),h=crypto.createHash("sha256"),b=Buffer.alloc(1024*1024);try{for(let n;(n=fs.readSync(fd,b,0,b.length,null))>0;)h.update(b.subarray(0,n));}finally{fs.closeSync(fd);}return h.digest("hex");}
async function verify(){
 model();
 const result={phase:"04.06-R4",mode,startedAt:new Date().toISOString(),status:"FAIL",checks:[],images:{},scans:{},limitations:["Loopback HTTP simulation only; no TLS/public deployment.","Bounded container smoke, not production capacity.","Base image tags are versioned but not digest-pinned; record exact built image IDs.","All CRITICAL, fixable HIGH, and all detected secrets block release; unfixed findings remain visible.","No remote publication or deployment." ]};
 const pass=(message)=>{result.checks.push(message);console.log("PASS | "+message);};
 const token=crypto.randomBytes(8).toString("hex"),project="wjbank-cicd-"+token;
 let tmp,compose,owned=false,failed=false;
 const tags={core:"wjbank-ci-core:"+token,web:"wjbank-ci-web:"+token,postgres:"wjbank-ci-postgres:"+token};
 const folder=path.join(root,"reports");fs.mkdirSync(folder,{recursive:true});
 try{
  result.lockfileSha256=lock();pass("Lockfile existente, manifesto e integridade conferidos");
  docker(["version"]);docker(["compose","version"]);tmp=fs.mkdtempSync(path.join(os.tmpdir(),"wjbank-cicd-"));
  const secrets=path.join(tmp,"secrets");fs.mkdirSync(secrets,{mode:0o700});
  for(const name of ["admin","migrator","app"])fs.writeFileSync(path.join(secrets,name+"_password"),crypto.randomBytes(32).toString("hex"),{mode:0o444,flag:"wx"});
  const env={...process.env,WJBANK_CORE_IMAGE:tags.core,WJBANK_WEB_IMAGE:tags.web,WJBANK_POSTGRES_IMAGE:tags.postgres,WJBANK_DEVOPS_DIR:secrets.replace(/\\/g,"/"),WJBANK_WEB_PORT:"3400-3499"};
  // Never inherit a main compose project or env-file pointer.
  for(const k of ["COMPOSE_PROJECT_NAME","COMPOSE_FILE","COMPOSE_ENV_FILES","COMPOSE_PROFILES"])delete env[k];
  compose=(a,options={})=>docker(["compose","--project-name",project,"--env-file",path.join(tmp,"empty.env"),"-f",path.join(root,"infra/devops/compose.yml"),...a],{env,...options});
  fs.writeFileSync(path.join(tmp,"empty.env"),"");
  for(const [name,dir] of [["core",core],["web",web],["postgres",path.join(root,"infra/devops/postgres-image")]]){
   docker(["build","--pull",...(name==="web"?[]:["--build-arg","WJBANK_PATCH_EPOCH="+token]),"--label","org.wjbank.candidate="+token,"-t",tags[name],dir],{live:true,timeout:1200000});
   const image=inspect(tags[name]);assert.equal(image.Config.Labels["org.wjbank.candidate"],token);result.images[name]={id:image.Id,tag:tags[name],size:image.Size};
  }
  const dbArtifact=inspect(tags.postgres);
  assert.equal(dbArtifact.Config.Labels["org.wjbank.postgres.layout"],"repacked-alpine-rootfs-v1");
  assert.equal(dbArtifact.Config.Labels["org.opencontainers.image.base.name"],"docker.io/library/postgres:17-alpine");
  // The final stage has one full rootfs COPY and at most one validation RUN.
  // Verify old base layers are not distributed; keep the package inventory intact.
  assert(Array.isArray(dbArtifact.RootFS?.Layers)&&dbArtifact.RootFS.Layers.length>=1&&dbArtifact.RootFS.Layers.length<=2,"PostgreSQL final ainda inclui camadas anteriores");
  assert(dbArtifact.Config.Env.includes("PGDATA=/var/lib/postgresql/data")&&dbArtifact.Config.Env.includes("PG_MAJOR=17")&&dbArtifact.Config.Env.includes("LANG=en_US.utf8"));
  assert.deepEqual(dbArtifact.Config.Entrypoint,["docker-entrypoint.sh"]);assert.deepEqual(dbArtifact.Config.Cmd,["postgres"]);
  assert.equal(dbArtifact.Config.StopSignal,"SIGINT");assert(dbArtifact.Config.Volumes["/var/lib/postgresql/data"]);
  result.images.postgres.filesystemLayers=dbArtifact.RootFS.Layers.length;
  pass("PostgreSQL repacotado com rootfs completo; sem camadas antigas e com inventario de pacotes");
  pass("Build multi-stage e testes Java/TypeScript executados, tres imagens identificadas");
  // Scan exact built images without giving scanner Docker socket access.
  const scans=path.join(tmp,"scan"),out=path.join(tmp,"out"),cache=path.join(tmp,"cache");
  for(const dir of [scans,out,cache])fs.mkdirSync(dir);
  const mount=(p,t,ro=false)=>"type=bind,source="+p.replace(/\\/g,"/")+",target="+t+(ro?",readonly":"");
  for(const name of ["core","web","postgres"]){
   assert.equal(inspect(tags[name]).Id,result.images[name].id,"Imagem mudou antes do scan");
   docker(["save","--output",path.join(scans,name+".tar"),tags[name]],{timeout:300000});
   const identity=scannerIdentity(process.platform,process.getuid?.(),process.getgid?.());
   docker(scannerCommand(mount,scans,out,cache,name,identity),{timeout:900000,live:true});
   const rawReport=JSON.parse(fs.readFileSync(path.join(out,name+".json"),"utf8"));
   assert.equal(rawReport.ArtifactType,"container_image","Tipo de artefato inesperado no scan");
   assert(rawReport.Metadata?.OS?.Family&&Array.isArray(rawReport.Results)&&rawReport.Results.length>0,"Scan sem inventario de sistema");
   if(name==="postgres"){
    assert.equal(rawReport.Metadata.OS.Family,"alpine","SO do candidato PostgreSQL inesperado");
    const osInventory=rawReport.Results.find(r=>r.Class==="os-pkgs"&&r.Type==="alpine");
    assert(osInventory&&Array.isArray(osInventory.Packages),"Inventario Alpine nao analisado");
    const names=new Set(osInventory.Packages.map(p=>p.Name));
    assert(names.has("musl")&&names.has("su-exec"),"Inventario Alpine incompleto");
    result.images.postgres.scannedOsPackages=names.size;
   }
   result.scans[name]=scanPolicy(rawReport);
   const s=result.scans[name];console.log("INFO | Scan "+name+" | HIGH "+s.counts.HIGH+" | CRITICAL "+s.counts.CRITICAL+" | bloqueantes "+s.blockingVulnerabilities+" | secrets "+s.secrets);
   for(const f of s.secretIndicators)console.log("INFO | Secret indicator (sem valor) | "+f.rule+" | "+f.target);
  }
  assert(Object.values(result.scans).every(s=>s.secrets===0&&s.blockingVulnerabilities===0),"Scan bloqueou release: credenciais detectadas ou CRITICAL ou HIGH com correcao disponivel");
  pass("Scans de vulnerabilidade e secrets nas tres imagens");
  // Project is random; no main project services, network or volume names are referenced.
  owned=true;
  compose(["up","-d"],{live:true,timeout:240000});
  const service=name=>{
   const id=compose(["ps","-a","-q",name]);assert(/^[a-f0-9]{12,64}$/.test(id),"Servico ausente: "+name);
   const c=inspect(id);assert.equal(c.Config.Labels["com.docker.compose.project"],project);assert.equal(c.Config.Labels["com.docker.compose.service"],name);return c;
  };
  const db=service("postgres"),migration=service("migrate"),app=service("banking-core"),front=service("web");
  assert.equal(db.Image,result.images.postgres.id);assert.equal(db.Config.Image,tags.postgres);
  const dbUid=docker(["exec",db.Id,"sh","-ec","awk '/^Uid:/ {print $2}' /proc/1/status"]);assert(/^\d+$/.test(dbUid)&&Number(dbUid)>0,"PostgreSQL nao abandonou root");
  assert.equal(migration.State.Status,"exited");assert.equal(migration.State.ExitCode,0);
  for(const [c,image] of [[migration,result.images.core],[app,result.images.core],[front,result.images.web]]){
   assert.equal(c.Image,image.id);assert.match(c.Config.User,/^[1-9]\d*:[1-9]\d*$/);
   assert.equal(c.HostConfig.ReadonlyRootfs,true);assert(c.HostConfig.CapDrop.includes("ALL"));assert(c.HostConfig.SecurityOpt.some(x=>x.startsWith("no-new-privileges")));
   assert(c.HostConfig.Memory>0&&c.HostConfig.NanoCpus>0);assert(!c.HostConfig.Privileged);
   assert(!c.Mounts.some(m=>m.Destination.includes("docker.sock")));
  }
  assert.deepEqual(app.Mounts.filter(m=>m.Destination.startsWith("/run/secrets/")).map(m=>m.Destination),["/run/secrets/app_password"]);
  assert.deepEqual(migration.Mounts.filter(m=>m.Destination.startsWith("/run/secrets/")).map(m=>m.Destination),["/run/secrets/migrator_password"]);
  assert(!front.Mounts.some(m=>m.Destination.startsWith("/run/secrets/")));
  assert(front.HostConfig.NetworkMode.startsWith("container:"));
  assert.equal(inspect(front.HostConfig.NetworkMode.slice(10)).Id,app.Id);
  const bindings=app.NetworkSettings.Ports;assert.deepEqual(Object.keys(bindings).filter(k=>bindings[k]),["3000/tcp"]);
  const [bound]=bindings["3000/tcp"];assert.equal(bindings["3000/tcp"].length,1);assert.equal(bound.HostIp,"127.0.0.1");assert(Number(bound.HostPort)>=3400&&Number(bound.HostPort)<=3499);
  for(const c of [db,migration,front])assert(!Object.values(c.NetworkSettings.Ports||{}).some(Boolean));
  assert.equal(inspect(project+"_data").Internal,true);
  assert(db.Mounts.some(m=>m.Type==="volume"&&m.Name===project+"_pg_data"));
  pass("Migracao one-shot, roles separadas, limites, volumes exclusivos, rede interna e somente HTTP loopback publicados");
  function sql(q,role="migrator"){
   assert(["app","migrator"].includes(role));
   return docker(["exec","-i",db.Id,"sh","-c",'export PGPASSWORD="$(cat /run/secrets/'+role+'_password)"; exec psql -X -w -h 127.0.0.1 -U wjbank_'+role+' -d wjbank -qAt -v ON_ERROR_STOP=1'],{input:"BEGIN READ ONLY;\n"+q+"\nCOMMIT;"});
  }
  assert.equal(sql("SELECT string_agg(version,',' ORDER BY installed_rank) FROM bank.flyway_schema_history WHERE success AND version IS NOT NULL;"),Array.from({length:18},(_,i)=>i+1).join(","));
  assert.equal(sql("SELECT current_user,has_table_privilege(current_user,'bank.journal_entry','INSERT'),has_table_privilege(current_user,'bank.registered_identity','SELECT');","app"),"wjbank_app|f|f");
  assert.equal(sql("SELECT count(*) FROM bank.banking_scope;"),"0");
  const base="http://127.0.0.1:"+bound.HostPort;
  let ready=false;for(let i=0;i<90;i++){try{const r=await fetch(base,{signal:AbortSignal.timeout(2500)});if(r.ok){await r.arrayBuffer();ready=true;break;}}catch{}await wait(1000);}
  assert(ready,"Next.js container nao respondeu");
  async function req(c,method,route,{body,headers={},status=200,track=false}={}){
   const h={...(method==="POST"?{Origin:base}:{}),...(c?.cookie?{Cookie:c.cookie}:{}),...(c?.scope?{"X-WJ-Expected-Scope":c.scope}:{}),...(body!==undefined?{"Content-Type":"application/json"}:{}),...headers};
   const r=await fetch(base+"/api/banking/"+route,{method,headers:h,...(body!==undefined?{body:JSON.stringify(body)}:{}),redirect:"manual",signal:AbortSignal.timeout(10000)});
   assert.equal(r.status,status,method+" "+route+" HTTP inesperado");assert(/no-store/i.test(r.headers.get("cache-control")||""));
   if(track&&c)for(const line of r.headers.getSetCookie())if(line.startsWith("WJBANK_SESSION=")){assert(/HttpOnly/i.test(line)&&/SameSite=Strict/i.test(line));c.cookie=line.split(";")[0];}
   const raw=await r.text();return raw?JSON.parse(raw):null;
  }
  const csrf=async c=>{const j=await req(c,"GET","auth/csrf",{track:true});assert(j.headerName&&j.token&&c.cookie);c.csrf={[j.headerName]:j.token};};
  const post=(c,route,body,status=200,headers={})=>req(c,"POST",route,{body,status,track:true,headers:{...c.csrf,...headers}});
  await req(null,"GET","dashboard",{status:401});
  const clients=[];
  for(let i=0;i<2;i++){
   const c={cookie:"",scope:null,csrf:null};const username="wjci-"+token+"-"+i,password=crypto.randomBytes(24).toString("base64url");
   await csrf(c);if(i===0)await req(c,"POST","auth/register",{body:{username,password},status:403});
   await post(c,"auth/register",{username,password},201);await csrf(c);const logged=await post(c,"auth/login",{username,password});
   c.scope=logged.scopeId;assert.match(c.scope,/^[a-f0-9-]{36}$/);
   assert.equal(sql("SELECT count(*) FROM bank.banking_scope WHERE id='"+c.scope+"'::uuid;"),"1");await csrf(c);
   const account=await post(c,"accounts/primary");assert.equal(account.balanceMinor,"0");c.ref=account.publicRef;
   clients.push(c);
  }
  const [a,b]=clients;assert.notEqual(a.scope,b.scope);
  await req(a,"POST","accounts/primary",{status:409,headers:{...a.csrf,"X-WJ-Expected-Scope":b.scope}});
  await req(null,"GET","actuator/prometheus",{status:404});
  const f=await post(a,"accounts/primary/simulation-funding");assert.equal(f.amountMinor,"1000000");
  const key=crypto.randomUUID(),body={recipientRef:b.ref,amountMinor:"100"};
  const transfers=await Promise.all([post(a,"transfers",body,200,{"Idempotency-Key":key}),post(a,"transfers",body,200,{"Idempotency-Key":key})]);
  assert.equal(transfers[0].transferId,transfers[1].transferId);assert.equal(transfers.filter(v=>v.replayed).length,1);
  assert.equal(sql("SELECT (SELECT count(*) FROM bank.internal_transfer),(SELECT count(*) FROM bank.journal_entry WHERE operation_type='INTERNAL_TRANSFER'),(SELECT count(*) FROM bank.journal_posting p JOIN bank.journal_entry j ON p.journal_entry_id=j.id WHERE j.operation_type='INTERNAL_TRANSFER');"),"1|2|4");
  async function dashboard(i){const c=clients[i%2],t=performance.now(),j=await req(c,"GET","dashboard");assert.equal(j.identity.scopeId,c.scope);assert.equal(j.account.publicRef,c.ref);assert.equal(j.account.balanceMinor,i%2?"100":"999900");return performance.now()-t;}
  await dashboard(0);await dashboard(1);
  let n=0;const samples=[];
  await Promise.all(Array.from({length:8},async()=>{while(n<32){const i=n++;samples.push(await dashboard(i));}}));
  samples.sort((a,b)=>a-b);result.containerLatency={requests:32,concurrency:8,p95Ms:Math.round(samples[Math.ceil(samples.length*0.95)-1]),budgetMs:2500,errors:0};
  assert(result.containerLatency.p95Ms<=2500,"BFF container p95 acima de 2500 ms");
  pass("BFF real, cookies, CSRF, escopos, idempotencia e ledger; p95 "+result.containerLatency.p95Ms+" ms (32/8)");
  // Freeze only our synthetic CI fixture before exact snapshot comparison.
  compose(["stop","web","banking-core"],{live:true,timeout:90000});
  assert(!service("web").State.Running&&!service("banking-core").State.Running,"Fixture CI ainda recebe escrita");
  command(process.execPath,[path.join(__dirname,"wjbank-recovery.cjs"),"drill-ci",db.Id,project],{live:true,timeout:600000});
  pass("Backup cifrado e recovery isolado homologados antes do candidato");
  if(mode==="candidate"){
   const commit=process.env.GITHUB_SHA||"";assert(/^[a-f0-9]{40}$/.test(commit),"Candidate requer GITHUB_SHA do checkout CI");
   result.commit=commit;
   const dest=path.join(folder,"devops-candidate-"+commit+"-"+token);fs.mkdirSync(dest);
   result.artifacts={};
   for(const name of ["core","web","postgres"]){const file=path.join(dest,name+".tar");fs.copyFileSync(path.join(scans,name+".tar"),file);result.artifacts[name]={filename:name+".tar",sha256:fileHash(file)};}
   result.candidateDirectory=path.basename(dest);
  }
 }catch(e){failed=true;result.failure=String(e.message||e).replace(/[\r\n]+/g," ").slice(0,280);console.error("STOP | "+result.failure);}
 finally{
  if(owned)try{compose(["down","-v","--remove-orphans"],{live:true,timeout:180000});pass("Somente stack descartavel removida");}catch{failed=true;console.error("STOP | Limpeza do projeto "+project+" falhou");result.cleanupProject=project;}
  for(const [name,tag] of Object.entries(tags))if(result.images[name])try{const i=inspect(tag);assert.equal(i.Config.Labels["org.wjbank.candidate"],token);docker(["image","rm",tag],{timeout:120000});}catch{failed=true;console.error("STOP | Limpeza da imagem "+name+" falhou");}
  if(tmp&&!result.cleanupProject)try{fs.rmSync(tmp,{recursive:true,force:true});}catch{failed=true;}
  if(!failed){result.status="PASS";if(result.candidateDirectory)fs.writeFileSync(path.join(folder,result.candidateDirectory,"manifest.json"),JSON.stringify(result,null,2)+"\n");}
  else if(result.candidateDirectory)fs.rmSync(path.join(folder,result.candidateDirectory),{recursive:true,force:true});
  result.finishedAt=new Date().toISOString();const file=path.join(folder,"WJ-BANK-DEVOPS-"+token+".json");fs.writeFileSync(file,JSON.stringify(result,null,2)+"\n",{flag:"wx"});
  console.log("REPORT | "+file);
  if(failed)process.exitCode=1;
 }
}
(async()=>{if(mode==="model")model();else if(["verify","candidate"].includes(mode))await verify();else throw Error("Use model, verify ou candidate");})().catch(e=>{console.error("STOP | "+e.message);process.exitCode=1;});
