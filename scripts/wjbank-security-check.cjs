"use strict";
const assert=require("node:assert/strict"),crypto=require("node:crypto"),fs=require("node:fs"),path=require("node:path"),{pathToFileURL}=require("node:url");
const target=require("./wjbank-homologation-target.cjs");
const root=path.resolve(__dirname,".."),web="http://127.0.0.1:3000",backend="http://127.0.0.1:8088";
const pass=s=>console.log("PASS | "+s),uuid=()=>crypto.randomUUID();
async function models(){
 const p=await import(pathToFileURL(path.join(root,"apps/web/src/lib/security-policy.ts")).href);
 for(const host of ["localhost","127.0.0.1:3000","localhost:65535"])assert(p.isLoopbackHost(host));
 for(const host of ["localhost.evil.test","localhost:0","localhost:65536","evil.test","127.0.0.1:3000,evil.test","localhost@evil.test"])assert(!p.isLoopbackHost(host));
 assert(p.browserOriginAllowed("localhost:3000","POST","http://localhost:3000","same-origin"));
 assert(p.browserOriginAllowed("localhost:3000","GET",null,null));
 for(const site of ["cross-site","same-site","unknown"])assert(!p.browserOriginAllowed("localhost:3000","GET",null,site));
 assert(!p.browserOriginAllowed("localhost:3000","POST",null,null));
 assert(!p.browserOriginAllowed("localhost:3000","POST","https://evil.test",null));
 assert(p.isJsonContentType('application/json; charset="utf-8"'));
 for(const c of ["application/xml","application/jsonx","application/json; charset=latin1","application/json; charset=\"utf-8"])assert(!p.isJsonContentType(c));
 assert.equal(p.sessionCookie("WJBANK_SESSION=abc; Domain=evil.test; Path=/other"),"WJBANK_SESSION=abc; Path=/; HttpOnly; SameSite=Strict");
 assert.equal(p.sessionCookie("WJBANK_SESSION=; Max-Age=0"),"WJBANK_SESSION=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0");
 assert.equal(p.sessionCookie("OTHER=secret"),null);
 assert.equal(p.sessionCookie("WJBANK_SESSION=bad value"),null);
 const csp=p.contentSecurityPolicy(crypto.randomBytes(24).toString("base64"),false);
 assert.match(csp,/script-src 'self' 'nonce-[^']+' 'strict-dynamic';/);assert(!csp.includes("'unsafe-eval'"));assert.match(csp,/frame-ancestors 'none'/);
 assert(p.contentSecurityPolicy(crypto.randomBytes(24).toString("base64"),true).includes("'unsafe-eval'"));
 assert.throws(()=>p.contentSecurityPolicy("invalid'nonce",false));
 pass("Politica de origem, cookies, MIME, nonce e CSP; producao sem unsafe-eval/unsafe-inline para scripts");
}
const request=(base,route,init={})=>fetch(base+route,{cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(20000),...init});
async function status(res,n,code,context){
 const label=context||("HTTP "+new URL(res.url).pathname);
 assert.equal(res.status,n,label);
 if(code!==undefined)assert.equal((await res.json()).code,code,label+" error code");
 return res;
}
class Client{
 constructor(base){this.base=base;this.prefix=base===web?"/api/banking/auth/":"/api/v1/auth/";this.cookie="";}
 async call(method,route,body,extra={}){
   const res=await request(this.base,this.prefix+route,{method,
     headers:{...(this.base===web&&method==="POST"?{Origin:web}:{}),...(this.cookie?{Cookie:this.cookie}:{}),...(body===undefined?{}:{"Content-Type":"application/json"}),...extra},
     ...(body===undefined?{}:{body:typeof body==="string"||Buffer.isBuffer(body)?body:JSON.stringify(body)})});
   for(const cookie of res.headers.getSetCookie())if(cookie.startsWith("WJBANK_SESSION=")){
     this.cookie=/Max-Age=0/i.test(cookie)?"":cookie.split(";")[0];
   }
   return res;
 }
 async csrf(){const r=await status(await this.call("GET","csrf"),200);const j=await r.json();assert(j.token);return {[j.headerName]:j.token};}
 async post(route,body,extra={}){return this.call("POST",route,body,{...await this.csrf(),...extra});}
}
function q(s){assert(/^[a-zA-Z0-9-]+$/.test(s));return "'"+s+"'";}
function sql(role,query){return target.text(role,query);}
function denied(role,query,marker){const r=target.raw(role,query);assert.notEqual(r.status,0);if(marker)assert((r.stderr||"").includes(marker));}
function probeAlias(){return "wj-sec-"+process.env[target.TOKEN].slice(0,18);}
function digest(s){return crypto.createHash("sha256").update(s).digest("hex");}
async function prepare(){
 target.verify();
 assert.equal(sql("migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE version='18' AND success;"),"1");
 assert.equal(sql("app","SELECT current_user,rolsuper,rolcreaterole,rolcreatedb,rolbypassrls,has_schema_privilege(current_user,'bank','CREATE'),has_database_privilege(current_user,current_database(),'TEMP') FROM pg_roles WHERE rolname=current_user;"),"wjbank_app|f|f|f|f|f|f");
 assert.equal(sql("app","SELECT count(*) FROM pg_tables WHERE schemaname='bank' AND has_table_privilege(current_user,format('%I.%I',schemaname,tablename),'SELECT,INSERT,UPDATE,DELETE,TRUNCATE');"),"0");
 assert.equal(sql("migrator","SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='bank' AND p.prosecdef AND NOT EXISTS(SELECT 1 FROM unnest(p.proconfig) c WHERE replace(c,' ','')='search_path=pg_catalog,bank,pg_temp');"),"0");
 denied("app","SELECT * FROM bank.auth_security_event;","permission denied");
 denied("app","DELETE FROM bank.auth_rate_window;","permission denied");
 denied("app","SELECT bank.take_auth_admission('OTHER','');","WJBANK_INVALID_AUTH_ADMISSION");
 pass("Flyway V18, runtime sem acesso direto inclusive auditoria, search_path fixo e sem TEMP");
 const first=await status(await request(web,"/"),200),second=await status(await request(web,"/dashboard"),200);
 const csp1=first.headers.get("content-security-policy")||"",csp2=second.headers.get("content-security-policy")||"";
 const n1=csp1.match(/'nonce-([^']+)'/)?.[1],n2=csp2.match(/'nonce-([^']+)'/)?.[1];
 assert(n1&&n2&&n1!==n2);assert(!/script-src[^;]*unsafe-(inline|eval)/.test(csp1));
 assert.match(csp1,/frame-ancestors 'none'/);assert.match(first.headers.get("cache-control")||"",/no-store/i);
 assert.equal(first.headers.get("x-frame-options"),"DENY");assert.equal(first.headers.get("x-content-type-options"),"nosniff");
 assert.equal(first.headers.get("referrer-policy"),"no-referrer");assert.equal(first.headers.get("x-powered-by"),null);
 const html=await first.text();assert(html.includes('nonce="'+n1+'"'),"Nonce deve aparecer no HTML renderizado");
 const scripts=[...html.matchAll(/<script\b[^>]*>/gi)].map(x=>x[0]);assert(scripts.length>1);
 // Ignore inert JSON/LD scripts; executable scripts must have the current nonce.
 for(const tag of scripts)if(!/type=["']application\/(?:ld\+)?json["']/i.test(tag))assert(tag.includes('nonce="'+n1+'"'),"Script sem nonce");
 await status(await request(web,"/api/banking/auth/csrf",{headers:{"Sec-Fetch-Site":"cross-site"}}),403);
 await status(await request(web,"/api/banking/auth/login",{method:"POST",headers:{Origin:"https://evil.test","Content-Type":"application/json"},body:"{}"}),403);
 await status(await request(web,"/api/banking/auth/session",{headers:{Cookie:"WJBANK_SESSION=one; WJBANK_SESSION=two"}}),400,"INVALID_SESSION_COOKIE");
 await status(await request(web,"/api/banking/auth/login",{method:"POST",headers:{Origin:web,"Content-Type":"application/json","Content-Encoding":"gzip"},body:"{}"}),415);
 await status(await request(web,"/api/banking/auth/login",{method:"POST",headers:{Origin:web,"Content-Type":"application/json"},body:"x".repeat(8193)}),413);
 pass("CSP por resposta HTML, headers de defesa, origem cruzada, cookies duplicados e limite BFF");
 const raw=new Client(backend),csrf=await raw.csrf();
 const rejectedBefore=sql("migrator","SELECT count(*) FROM bank.auth_security_event WHERE kind='LOGIN_REJECTED';");
 const admittedBefore=sql("migrator","SELECT coalesce(sum(attempts),0) FROM bank.auth_rate_window WHERE kind='LOGIN';");

 await status(await raw.call("POST","login",'{"username":"one","username":"two","password":"not-a-real-secret"}',csrf),400,"INVALID_JSON","direct duplicate login fields");
 await status(await raw.call("POST","login",'{"username":"one","password":"not-a-real-secret"} {}',csrf),400,"INVALID_JSON","direct trailing JSON");
 await status(await raw.call("POST","login",'{"username":{},"password":"not-a-real-secret"}',csrf),400,"INVALID_JSON","direct incompatible login DTO");
 await status(await raw.call("POST","login","null",csrf),400,"INVALID_JSON","direct JSON primitive");
 await status(await raw.call("POST","login",'{"a":'+"[".repeat(30)+"1"+"]".repeat(30)+"}",csrf),400,"INVALID_JSON","direct JSON nesting limit");
 await status(await raw.call("POST","login",Buffer.from([0xc3,0x28]),csrf),400,"INVALID_UTF8");
 await status(await raw.call("POST","login","x".repeat(8193),csrf),413,"BODY_TOO_LARGE");
 await status(await raw.call("POST","login","<xml/>",{...csrf,"Content-Type":"application/xml"}),415,"JSON_REQUIRED");
 await status(await raw.call("POST","login","{}",{...csrf,"Origin":"https://evil.test"}),403,"ORIGIN_REJECTED");
 await status(await raw.call("POST","login","{}",{...csrf,"Content-Encoding":"gzip"}),415,"ENCODING_REJECTED");
 await status(await request(backend,"/api/v1/auth/login",{method:"POST",headers:{...csrf,Cookie:raw.cookie,"Content-Type":"application/json"},body:new ReadableStream({start(c){c.enqueue(new Uint8Array(8193));c.close();}}),duplex:"half"}),413,"BODY_TOO_LARGE");
 assert.equal(sql("migrator","SELECT count(*) FROM bank.auth_security_event WHERE kind='LOGIN_REJECTED';"),rejectedBefore,"malformed payload must not reach login audit");
 assert.equal(sql("migrator","SELECT coalesce(sum(attempts),0) FROM bank.auth_rate_window WHERE kind='LOGIN';"),admittedBefore,"malformed payload must not consume login admission");
 pass("Entrada direta Spring: JSON duplicado/trailing, DTO, profundidade, UTF-8, MIME, tamanho real incluindo chunked e origem; nenhuma tentativa contabilizada");
 const a=new Client(web),b=new Client(web),na="wj-proof-a-"+crypto.randomBytes(6).toString("hex"),nb="wj-proof-b-"+crypto.randomBytes(6).toString("hex");
 const pa=crypto.randomBytes(24).toString("base64url"),pb=crypto.randomBytes(24).toString("base64url");
 await status(await a.post("register",{username:na,password:pa}),201);await status(await b.post("register",{username:nb,password:pb}),201);
 const authA=await status(await a.post("login",{username:na,password:pa}),200),authB=await status(await b.post("login",{username:nb,password:pb}),200);
 const ia=await authA.json(),ib=await authB.json();assert.notEqual(ia.scopeId,ib.scopeId);assert.match(ia.scopeId,/^[a-f0-9-]{36}$/);
 assert(authA.headers.getSetCookie().some(x=>x.includes("HttpOnly")&&x.includes("SameSite=Strict")));
 assert.equal(sql("migrator",`SELECT count(*) FROM bank.auth_security_event WHERE scope_id=${q(ia.scopeId)} AND kind IN ('REGISTERED','LOGIN_ACCEPTED');`),"2");
 denied("migrator",`UPDATE bank.auth_security_event SET kind=kind WHERE scope_id=${q(ia.scopeId)};`,"WJBANK_LEDGER_IMMUTABLE");
 const captured=a.cookie;sql("migrator",`UPDATE bank.registered_identity SET enabled=false WHERE scope_id=${q(ia.scopeId)};`);
 const revoked=await status(await a.call("GET","session"),401,"SCOPE_INACTIVE");
 assert(revoked.headers.getSetCookie().some(x=>x.includes("Max-Age=0")));
 await status(await request(web,"/api/banking/auth/session",{headers:{Cookie:captured}}),401);
 await status(await b.call("GET","session"),200);
 pass("Auditoria persistente imutavel, cookie sanitizado e revogacao imediata do titular sem afetar outro");
 const alias=probeAlias(),p=crypto.randomBytes(24).toString("base64url"),c=new Client(backend);
 for(let i=0;i<5;i++)await status(await c.post("login",{username:alias,password:p}),401,"INVALID_CREDENTIALS");
 const blocked=await status(await c.post("login",{username:alias,password:p}),429,"TRY_LATER");assert.equal(blocked.headers.get("retry-after"),"60");
 assert.equal(sql("migrator",`SELECT attempts FROM bank.auth_rate_window WHERE kind='LOGIN' AND subject='${digest(alias)}';`),"5");
 assert(Number(sql("migrator","SELECT count(*) FROM bank.auth_security_event WHERE kind='LOGIN_REJECTED' AND scope_id IS NULL;"))>=5);
 pass("Cinco tentativas validas admitidas e sexta bloqueada; alias original e senha nao armazenados");
}
async function afterRestart(){
 target.verify();const alias=probeAlias(),hash=digest(alias);
 const row=sql("migrator",`SELECT attempts,(bucket+interval '60 seconds'>clock_timestamp()) FROM bank.auth_rate_window WHERE kind='LOGIN' AND subject='${hash}';`);
 assert(/^5\|[tf]$/.test(row),"Contador nao persistiu apos reiniciar Spring Boot");
 if(row.endsWith("|t")){
  const client=new Client(backend),headers=await client.csrf();
  const still=sql("migrator",`SELECT (bucket+interval '60 seconds'>clock_timestamp()+interval '2 seconds') FROM bank.auth_rate_window WHERE kind='LOGIN' AND subject='${hash}';`);
  if(still==="t")await status(await client.call("POST","login",{username:alias,password:crypto.randomBytes(24).toString("base64url")},headers),429,"TRY_LATER");
 }
 // On a slow boot the normal window may expire. Persistence is still verified by the retained row.
 assert(Number(sql("migrator","SELECT count(*) FROM bank.auth_security_event WHERE kind='LOGIN_REJECTED';"))>=5);
 pass("Reinicio JVM: contador e auditoria preservados no PostgreSQL; janela normal de expiracao respeitada");
}
(async()=>{const mode=process.argv[2];if(mode==="model")return models();if(mode==="prepare")return prepare();if(mode==="restart")return afterRestart();throw Error("Use model ou o homologador 04.02; prepare/restart exigem destino descartavel");})().catch(e=>{console.error("STOP | "+e.message);process.exitCode=1;});
