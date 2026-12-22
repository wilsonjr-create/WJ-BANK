"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {pathToFileURL}=require("node:url");
const root=path.resolve(__dirname,".."),src=path.join(root,"apps","web","src"),lib=path.join(src,"lib");
const load=f=>import(pathToFileURL(path.join(lib,f)).href);
const scope="11111111-1111-1111-1111-111111111111",other="22222222-2222-2222-2222-222222222222",id="33333333-3333-3333-3333-333333333333";
async function main(){
 const m=await load("settings-model.ts"),at="2026-12-21T12:00:00Z";
 const defaults={scopeId:scope,simulated:true,currency:"EUR",kind:"REGISTERED",version:0,displayName:"",locale:null,theme:null,hideBalances:false,updatedAt:null,events:[]};
 assert.deepEqual(m.decodeSettings(defaults,scope,"REGISTERED"),defaults);
 const p={...defaults,version:1,displayName:"Nova Demo",locale:"pt-PT",theme:"light",hideBalances:true,updatedAt:at,events:[{id,kind:"PREFERENCES_UPDATED",recordedAt:at}]};
 assert.deepEqual(m.decodeSettings(p,scope,"REGISTERED"),p);
 assert(m.samePreferences(m.preferenceDraft(p),p));assert(!m.samePreferences({...p,hideBalances:false},p));
 assert.equal(m.privateInitials("Nova Demo","REGISTERED"),"ND");assert.equal(m.privateInitials("","DEMO"),"DE");
 assert(m.validName("架空"));assert(!m.validName("a\u202eb"));assert(!m.validName("a".repeat(49)));
 assert(m.validPassword("strong-demo-passphrase"));assert(!m.validPassword("too-short"));assert(!m.validPassword("界".repeat(25)));
 for(const bad of [{...p,scopeId:other},{...p,kind:"DEMO"},{...p,locale:"xx-XX"},{...p,version:1.5},{...p,updatedAt:null},{...p,hideBalances:"true"},{...p,events:[...p.events,...p.events]}])assert.throws(()=>m.decodeSettings(bad,scope,"REGISTERED"));
 const exported=m.settingsExport({...p,password:"not exported",credentialEpoch:3,customerId:"private"});
 for(const forbidden of ["scopeId","password","credentialEpoch","customerId"])assert(!JSON.stringify(exported).includes(forbidden));
 console.log("PASS | Preferencias, versao exata, limites Unicode, privacidade, escopos e exportacao minimizada");
 const read=f=>fs.readFileSync(path.join(src,"components","dashboard",f),"utf8"),page=read("settings-page.tsx"),section=read("dashboard-section.tsx"),shell=read("dashboard-shell.tsx"),css=read("settings-page.module.css"),bff=fs.readFileSync(path.join(src,"app","api","banking","[...path]","route.ts"),"utf8");
 assert.match(section,/case "settings":return <SettingsPage\/>/);assert.match(shell,/const \[visible,setVisible\]=useState\(false\)/);assert.match(shell,/setVisible\(!profile.hideBalances\)/);assert.match(shell,/profile.scopeId!==scope/);assert.match(shell,/localeSetter.current\(profile.locale\)/);
 for(const route of ["settings/profile","settings/save","settings/password","settings/revoke"])assert(bff.includes('"'+route+'"'));
 assert.match(bff,/identity.scopeId!==expected/);assert.match(page,/clearSecrets\(\)/);assert.match(page,/postBanking\(mode==="logout"/);assert.doesNotMatch(page,/localStorage|sessionStorage/);assert.doesNotMatch(css,/(?:^|[},])\s*\[data-/m);
 const {CATALOG}=await load("i18n/catalog.ts"),{LANGUAGES}=await load("i18n/locale.ts");
 const dynamic=["Preferences updated","Password changed","All sessions revoked","Registered customer","Demo customer","Ativa","Frozen","Closed","Password","Demo access","Use device preference","Tema escuro","Tema claro","Ocultar valores","Mostrar valores","Updating…","Settings unavailable. Refresh to try again.","Change password","Sign out all sessions","End this session?","You will need to sign in again.","No settings activity yet.","Settings saved.","Could not copy WJ ID.","Invalid settings request.","Current password is incorrect.","Settings changed elsewhere. Refresh and review.","Session revoked. Sign in again.","Available to registered customers only."];
 for(const key of new Set([...page.matchAll(/\bt\("([^"]+)"\)/g)].map(m=>m[1]).concat(dynamic)))for(const lang of LANGUAGES)assert(CATALOG[key]?.[lang.locale],key+" / "+lang.locale);
 console.log("PASS | Rota dedicada, BFF autenticado, privacidade por titular, CSS Modules e nove idiomas");
 if(process.argv[2]==="model")return;if(process.argv[2])throw Error("Use model ou sem argumento");
 const base="http://127.0.0.1:3000",req=(url,options={})=>fetch(base+url,{...options,cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(20000)});
 const res=await req("/dashboard/settings");assert.equal(res.status,200);assert.match(await res.text(),/data-wj-view="dashboard-gate"/);
 for(const action of ["profile","save","password","revoke"]){const json=action!=="profile";const r=await req("/api/banking/settings/"+action,{method:"POST",headers:{Origin:base,"X-WJ-Expected-Scope":scope,...(json?{"Content-Type":"application/json"}:{})},...(json?{body:"{}"}:{})});assert.equal(r.status,401);}
 console.log("PASS | Settings e APIs anonimas protegidas sem gravar dados");
}
main().catch(e=>{console.error("STOP | "+e.message);process.exitCode=1;});
