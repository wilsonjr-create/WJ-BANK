"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {pathToFileURL}=require("node:url");
const root=path.resolve(__dirname,".."),src=path.join(root,"apps","web","src"),lib=path.join(src,"lib");
const load=file=>import(pathToFileURL(path.join(lib,file)).href);
const scope="11111111-1111-1111-1111-111111111111",other="22222222-2222-2222-2222-222222222222",id="33333333-3333-3333-3333-333333333333";
async function model(){
 const m=await load("goal-model.ts"),today="2027-02-28";
 const g={pocketId:id,name:"Travel",icon:"TRAVEL",targetMinor:"10001",savedMinor:"3000",pocketVersion:2,pocketArchived:false,startDay:"2027-01-31",baselineMinor:"1000",deadline:"2027-04-30",priority:"HIGH",monthlyMinor:"3501",version:1,archived:false,autoFrequency:"MONTHLY",autoMinor:"500",nextDue:"2027-02-28"};
 const d={scopeId:scope,currency:"EUR",simulated:true,asOf:today,goals:[g]};
 assert.deepEqual(m.decodeGoals(d,scope),d);
 for(const bad of [{...d,scopeId:other},{...d,goals:[g,g]},{...d,goals:[{...g,targetMinor:"0"}]},{...d,goals:[{...g,deadline:"2027-02-30"}]},{...d,goals:[{...g,autoMinor:"0"}]}])assert.throws(()=>m.decodeGoals(bad,scope));
 assert.equal(m.addMonth("2028-01-31"),"2028-02-29");assert.equal(m.addMonth("2027-01-31"),"2027-02-28");assert.equal(m.addDays("2027-12-31",1),"2028-01-01");
 const plan=m.planGoal(g,today);assert.equal(plan.left,"7001");assert.equal(plan.required,"2334");assert.equal(plan.projection,"2027-04-28");assert.equal(plan.status,"BEHIND");
 assert.equal(m.planGoal({...g,savedMinor:"10001"},today).status,"COMPLETED");assert.equal(m.planGoal(g,"2027-05-01").status,"OVERDUE");
 assert.equal(m.planGoal({...g,savedMinor:"5000"},today).status,"AHEAD");assert.equal(m.planGoal({...g,archived:true},today).status,"ARCHIVED");
 assert.equal(m.planGoal({...g,monthlyMinor:"0"},today).projection,null);
 const schedule=m.contributionCalendar(g,today);assert.equal(schedule.length,6);assert.equal(schedule[0].pending,true);assert.equal(schedule[1].day,"2027-03-28");
 assert.deepEqual(m.contributionCalendar({...g,archived:true},today),[]);
 const total=m.goalTotals([g,{...g,pocketId:other,savedMinor:"15000"},{...g,archived:true}]);assert.deepEqual(total,{saved:"18000",target:"20002",left:"7001",count:2,completed:1});
 assert.equal(m.goalTotals([{...g,savedMinor:"900719925474099999999"}]).saved,"900719925474099999999");
 console.log("PASS | Centavos exatos, metas sem compensar excedentes, progresso, prazos, previsao, prioridades e calendario UTC");
 const history={scopeId:scope,pocketId:id,simulated:true,points:[{day:"2027-02-01",savedMinor:"2500"},{day:"2027-02-28",savedMinor:"3000"}]};
 assert.deepEqual(m.decodeGoalHistory(history,scope,id),history);
 assert.throws(()=>m.decodeGoalHistory({...history,scopeId:other},scope,id));assert.throws(()=>m.decodeGoalHistory({...history,points:[...history.points].reverse()},scope,id));
 assert.throws(()=>m.decodeGoalHistory({...history,points:[{day:"2027-02-28",savedMinor:"-1"}]},scope,id));
 console.log("PASS | Historico ordenado, escopo e valores em centavos validados");
 const component=file=>fs.readFileSync(path.join(src,"components","dashboard",file),"utf8"),page=component("goals-page.tsx"),section=component("dashboard-section.tsx");
 assert.match(section,/case "goals":return <GoalsPage\/>/);assert.match(page,/getScopedBanking\("goals",scope\)/);assert.match(page,/postBanking\("goals\/save"/);assert.match(page,/!draft\|\|lock.current\|\|!visible/);assert.match(page,/pocketDirectory.refresh/);
 const css=component("goals-page.module.css");
 const statusSelectors=[...css.matchAll(/(?:^|,|})\s*([^,{;}]*\[data-status=[^\]]+\])/gm)].map(x=>x[1].trim());
 assert.equal(statusSelectors.length,5);for(const selector of statusSelectors)assert.match(selector,/^\.page\s+\[data-status=/);
 console.log("PASS | Seletores de estado CSS Modules com escopo local");
 const bff=fs.readFileSync(path.join(src,"app","api","banking","[...path]","route.ts"),"utf8");assert.match(bff,/route==="goals"/);assert.match(bff,/identity.scopeId!==expected/);
 const {CATALOG}=await load("i18n/catalog.ts"),{LANGUAGES}=await load("i18n/locale.ts");
 for(const k of new Set([...page.matchAll(/\bt\("([^"]+)"\)/g)].map(x=>x[1]).concat(["Alta","Média","Baixa","Concluído","Prazo ultrapassado","Atrás do plano","Dentro do plano","À frente do plano","Arquivado","Em curso","Concluídos","Arquivados","Todos","Editar objetivo","Novo objetivo","A aguardar execução","Previsto","Crie um objetivo associado a um cofrinho existente.","Crie primeiro um cofrinho para associar um objetivo.","Verifique os dados do objetivo.","Objetivo indisponível.","O objetivo ou cofrinho foi alterado. Atualize antes de tentar novamente.","Objetivo guardado."]))){
  for(const language of LANGUAGES)assert(CATALOG[k]?.[language.locale],k+" / "+language.locale);
 }
 console.log("PASS | Rota dedicada, BFF autenticado, privacidade, cofrinhos e nove idiomas");
}
async function main(){
 await model();if(process.argv[2]==="model")return;if(process.argv[2])throw Error("Use model ou sem argumento");
 const base="http://127.0.0.1:3000",req=(url,options={})=>fetch(base+url,{...options,cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(20000)});
 const res=await req("/dashboard/goals");assert.equal(res.status,200,"GET /dashboard/goals retornou "+res.status+"; consulte o terminal Next.js");assert.match(await res.text(),/data-wj-view="dashboard-gate"/);
 assert.equal((await req("/api/banking/goals",{headers:{"X-WJ-Expected-Scope":scope}})).status,401);
 for(const action of ["save","history"]){const r=await req("/api/banking/goals/"+action,{method:"POST",headers:{Origin:base,"Content-Type":"application/json","X-WJ-Expected-Scope":scope},body:"{}"});assert.equal(r.status,401);}
 console.log("PASS | Rota e APIs de objetivos protegidas sem gravar dados");
}
main().catch(e=>{console.error("STOP | "+e.message);process.exitCode=1;});
