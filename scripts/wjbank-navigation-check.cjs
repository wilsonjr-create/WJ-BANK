"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const root=path.resolve(__dirname,"..");
const base="http://127.0.0.1:3000";
const lib=path.join(root,"apps","web","src","lib");
async function modelCheck(){
  const {DASHBOARD_SECTIONS,DASHBOARD_GROUPS,dashboardPath,isDashboardSection,sectionFromPath,sectionTitle}=await import(pathToFileURL(path.join(lib,"dashboard-navigation.ts")).href);
  const {CATALOG}=await import(pathToFileURL(path.join(lib,"i18n","catalog.ts")).href);
  const {LANGUAGES}=await import(pathToFileURL(path.join(lib,"i18n","locale.ts")).href);
  const expected=["overview","account","debit-cards","credit","transfers","recipients","statement","pockets","goals","spending","exchange","investments","benefits","settings"];
  assert.deepEqual(DASHBOARD_SECTIONS.map(s=>s.id),expected);
  const routes=DASHBOARD_SECTIONS.map(s=>dashboardPath(s.id));
  assert.equal(routes.length,new Set(routes).size);
  assert.equal(routes[0],"/dashboard");
  for(const section of DASHBOARD_SECTIONS){
    const target=dashboardPath(section.id);
    assert(isDashboardSection(section.id));assert.equal(sectionFromPath(target),section.id);assert.equal(sectionFromPath(target+"/"),section.id);
    for(const lang of LANGUAGES){
      assert(CATALOG[section.label]?.[lang.locale]);assert(CATALOG[sectionTitle(section.id)]?.[lang.locale]);
    }
  }
  for(const group of DASHBOARD_GROUPS)for(const lang of LANGUAGES)assert(CATALOG[group.label]?.[lang.locale]);
  for(const invalid of ["","admin","../account","overview/","__proto__",null,42])assert(!isDashboardSection(invalid));
  for(const invalid of ["/","/dashboard/unknown","/dashboard/overview","/dashboard/credit/anything","/dashboard/%61dmin","/dashboard//credit","/dashboard/../account"])assert.equal(sectionFromPath(invalid),null);
  const {initialPockets}=await import(pathToFileURL(path.join(lib,"dashboard-demo-state.ts")).href);
  const {adjustDemoAmount,CREDIT_LIMIT,INITIAL_CREDIT_USED}=await import(pathToFileURL(path.join(lib,"services-model.ts")).href);
  const a=initialPockets(),b=initialPockets();a[0].saved+=5000;
  assert.equal(b[0].saved,125000);assert.equal(adjustDemoAmount(INITIAL_CREDIT_USED,CREDIT_LIMIT, CREDIT_LIMIT),null);
  const source=path.join(root,"apps","web","src");
  const shell=fs.readFileSync(path.join(source,"components","dashboard","dashboard-shell.tsx"),"utf8");
  const section=fs.readFileSync(path.join(source,"components","dashboard","dashboard-section.tsx"),"utf8");
  assert.match(shell,/key=\{banking.state.snapshot.identity.scopeId\}/);
  assert.match(shell,/banking.state.status!=="ready"\|\|!banking.state.snapshot/);
  assert.doesNotMatch(shell,/href="#/);
  for(const id of expected)assert.match(section,new RegExp('case "'+id+'"'));
  console.log("PASS | 14 rotas distintas, chaves de traducao, isolamento do estado e paginas mapeadas");
  return routes;
}
async function main(){
  const routes=await modelCheck();
  if(process.argv[2]==="model")return;
  if(process.argv[2])throw Error("Use model ou sem argumento");
  for(const route of routes){
    const res=await fetch(base+route,{redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(30000)});
    assert.equal(res.status,200,route);
    const html=await res.text();
    assert.match(html,/data-wj-view="dashboard-gate"/,route+" must start in session gate");
    assert.doesNotMatch(html,/data-wj-view="dashboard"/,route+" must not SSR account content");
    console.log("PASS | "+route+" - pagina acessivel, conteudo privado protegido pela sessao");
  }
  const api=await fetch(base+"/api/banking/dashboard",{redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(20000)});
  assert.equal(api.status,401,"anonymous dashboard API");
  console.log("PASS | API financeira anonima continua bloqueada");
  for(const route of ["/dashboard/invalid-route-wj","/dashboard/overview","/dashboard/credit/anything","/dashboard/%61dmin","/dashboard/invalid-route-wj?preview=1"]){
    const missing=await fetch(base+route,{redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(20000)});
    assert.equal(missing.status,404,"unknown dashboard route "+route);
    assert.match(missing.headers.get("cache-control")||"",/no-store/i);
    assert.match(missing.headers.get("content-security-policy")||"",/default-src 'none'/);
    assert.doesNotMatch(await missing.text(),/data-wj-view="dashboard/);
  }
  const head=await fetch(base+"/dashboard/invalid-route-wj",{method:"HEAD",redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(20000)});
  assert.equal(head.status,404,"unknown dashboard HEAD");
  const rsc=await fetch(base+"/dashboard/invalid-route-wj?_rsc=wj",{headers:{RSC:"1"},redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(20000)});
  assert.equal(rsc.status,404,"unknown dashboard RSC");
  console.log("PASS | Rotas desconhecidas, overview nao canonico, caminhos aninhados, codificados, HEAD e RSC rejeitados com HTTP 404");
}
main().catch(error=>{console.error("STOP | "+error.message);process.exitCode=1;});
