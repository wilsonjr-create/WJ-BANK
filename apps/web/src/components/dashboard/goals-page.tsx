"use client";
import {useCallback,useEffect,useRef,useState,type FormEvent} from "react";
import Link from "next/link";
import {ArrowUpRight,CalendarClock,Car,ChevronRight,Eye,EyeOff,Gift,GraduationCap,House,PiggyBank,Plane,Plus,RefreshCw,ShieldCheck,Target,TrendingUp} from "lucide-react";
import {useDashboard} from "./dashboard-shell";
import {useLocale} from "../../lib/i18n/provider";
import {describeError,getScopedBanking,postBanking} from "../../lib/banking-client";
import {addDays,addMonth,contributionCalendar,decodeGoalHistory,decodeGoals,goalTotals,planGoal,PRIORITIES,type Goal,type GoalDirectory,type GoalHistory,type GoalStatus,type Priority} from "../../lib/goal-model";
import {pocketMinor,type Pocket} from "../../lib/pocket-model";
import {currencyMinor,decimalMinor} from "../../lib/statement-model";
import common from "./debit-cards-page.module.css";
import styles from "./goals-page.module.css";

const priorities:Record<Priority,string>={HIGH:"Alta",MEDIUM:"Média",LOW:"Baixa"};
const statuses:Record<GoalStatus,string>={COMPLETED:"Concluído",OVERDUE:"Prazo ultrapassado",BEHIND:"Atrás do plano",ON_TRACK:"Dentro do plano",AHEAD:"À frente do plano",ARCHIVED:"Arquivado"};
const icons={RESERVE:ShieldCheck,TRAVEL:Plane,HOME:House,CAR:Car,STUDY:GraduationCap,GIFT:Gift,OTHER:Target};
type Draft={pocketId:string;version:number;pocketVersion:number;target:string;deadline:string;priority:Priority;monthly:string;archive:boolean};
function currentDraft(g:Goal):Draft{return {pocketId:g.pocketId,version:g.version,pocketVersion:g.pocketVersion,target:decimalMinor(g.targetMinor),deadline:g.deadline,priority:g.priority,monthly:decimalMinor(g.monthlyMinor),archive:g.archived};}
function newDraft(p:Pocket,today:string):Draft{return {pocketId:p.id,version:0,pocketVersion:p.version,target:decimalMinor(p.targetMinor),deadline:addMonth(addMonth(addMonth(today))),priority:"MEDIUM",monthly:"0",archive:false};}
function GoalGraph({history,money,date}:{history:GoalHistory;money:(v:string)=>string;date:(v:string)=>string}){
 const {t}=useLocale();
 const pts=history.points;
 if(!pts.length)return <div className={styles.empty}>{t("Sem movimentos de reserva nos últimos 90 dias.")}</div>;
 const max=pts.reduce((m,p)=>BigInt(p.savedMinor)>m?BigInt(p.savedMinor):m,BigInt(1));
 const first=Date.parse(pts[0].day),last=Date.parse(pts[pts.length-1].day);
 const xy=pts.map(p=>({x:first===last?300:16+(Date.parse(p.day)-first)/(last-first)*568,y:144-Number(BigInt(p.savedMinor)*BigInt(10000)/max)/10000*128}));
 return <div className={styles.chart}>
  <div className={styles.chartValue}><strong>{money(pts[pts.length-1].savedMinor)}</strong><small>{date(pts[pts.length-1].day)}</small></div>
  <svg viewBox="0 0 600 160" role="img" aria-label={t("Evolução das reservas")}><g stroke="var(--line)" strokeWidth="1">{[16,48,80,112,144].map(y=><line key={y} x1="16" y1={y} x2="584" y2={y}/>)}</g>{xy.length>1&&<polyline points={xy.map(p=>p.x+","+p.y).join(" ")} fill="none" stroke="var(--steel)" strokeWidth="2.4" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>}{xy.map((p,i)=><circle key={pts[i].day} cx={p.x} cy={p.y} r={xy.length>30?2:3.5} fill="var(--steel)"><title>{date(pts[i].day)} · {money(pts[i].savedMinor)}</title></circle>)}</svg>
  <div className={styles.axis}><span>{date(pts[0].day)}</span><span>{pts.length>1?date(pts[pts.length-1].day):t("Um movimento diário")}</span></div>
 </div>;
}

export function GoalsPage(){
 const {t,locale}=useLocale();
 const {snapshot,visible,toggleVisibility,pocketDirectory,refreshSnapshot,notify}=useDashboard();
 const scope=snapshot.identity.scopeId;
 const [directory,setDirectory]=useState<GoalDirectory|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState("");
 const [selectedId,setSelectedId]=useState<string|null>(null),[draft,setDraft]=useState<Draft|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const [filter,setFilter]=useState<"ACTIVE"|"COMPLETED"|"ARCHIVED"|"ALL">("ACTIVE"),[search,setSearch]=useState(""),[sort,setSort]=useState<"DEADLINE"|"PRIORITY">("DEADLINE");
 const [history,setHistory]=useState<GoalHistory|null>(null),[historyError,setHistoryError]=useState("");
 const generation=useRef(0),historyGeneration=useRef(0),lock=useRef(false);
 const refresh=useCallback(async()=>{
  const rev=++generation.current;setLoading(true);setError("");
  try{const data=decodeGoals(await getScopedBanking("goals",scope),scope);if(rev===generation.current)setDirectory(data);}
  catch(e){if(rev===generation.current){setDirectory(null);setError(describeError(e));}}
  finally{if(rev===generation.current)setLoading(false);}
 },[scope]);
 useEffect(()=>{void refresh();return()=>{++generation.current;}},[refresh,snapshot.capturedAt]);
 const selected=directory?.goals.find(g=>g.pocketId===selectedId);
 const today=directory?.asOf??new Date().toISOString().slice(0,10);
 const money=(v:string)=>visible?currencyMinor(v,locale):"••••";
 const formatter=new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeZone:"UTC",calendar:"gregory"});
 const date=(v:string)=>formatter.format(new Date(v+"T00:00:00Z"));
 useEffect(()=>{
  const rev=++historyGeneration.current;setHistory(null);setHistoryError("");
  if(!selectedId)return;
  void postBanking("goals/history",{pocketId:selectedId},undefined,scope).then(v=>{if(rev===historyGeneration.current)setHistory(decodeGoalHistory(v,scope,selectedId));}).catch(e=>{if(rev===historyGeneration.current)setHistoryError(describeError(e));});
  return()=>{++historyGeneration.current};
 },[scope,selectedId,snapshot.capturedAt]);
 const all=directory?.goals??[],totals=goalTotals(all);
 const available=pocketDirectory.data?.pockets.filter(p=>!p.archived&&!all.some(g=>g.pocketId===p.id))??[];
 const filtered=all.filter(g=>{
  const status=planGoal(g,today).status;
  return (!search||g.name.toLocaleLowerCase(locale).includes(search.toLocaleLowerCase(locale)))&&(filter==="ALL"||filter==="ARCHIVED"&&status==="ARCHIVED"||filter==="COMPLETED"&&status==="COMPLETED"||filter==="ACTIVE"&&!["COMPLETED","ARCHIVED"].includes(status));
 }).sort((a,b)=>sort==="PRIORITY"?PRIORITIES.indexOf(a.priority)-PRIORITIES.indexOf(b.priority)||a.deadline.localeCompare(b.deadline):a.deadline.localeCompare(b.deadline));
 const plan=selected?planGoal(selected,today):null;
 const calendar=selected?contributionCalendar(selected,today):[];
 function select(g:Goal){if(busy)return;setSelectedId(g.pocketId);setDraft(null);setMessage("");}
 function create(){if(!visible||busy||!available.length)return;setSelectedId(null);setDraft(newDraft(available[0],today));setMessage("");}
 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(!draft||lock.current||!visible)return;
  const targetMinor=pocketMinor(draft.target),monthlyMinor=draft.monthly.trim()==="0"||/^0[.,]0{1,2}$/.test(draft.monthly.trim())?"0":pocketMinor(draft.monthly);
  if(!targetMinor||monthlyMinor===null||!draft.deadline){setMessage("Verifique os dados do objetivo.");return;}
  lock.current=true;setBusy(true);setMessage("");
  try{
   await postBanking("goals/save",{pocketId:draft.pocketId,version:draft.version,pocketVersion:draft.pocketVersion,targetMinor,monthlyMinor,deadline:draft.deadline,priority:draft.priority,archive:draft.archive},undefined,scope);
   setSelectedId(draft.pocketId);setDraft(null);setFilter("ALL");notify("Objetivo guardado.");
  }catch(e){setMessage(describeError(e));}
  finally{await refresh();await pocketDirectory.refresh();await refreshSnapshot();lock.current=false;setBusy(false);}
 }
 return <div className={common.page+" "+styles.page}>
  <section className={"panel "+common.panel+" "+styles.summary}>
   <div className={common.heading}><div><h2>{t("Os seus objetivos")}</h2><p>{t("Transforme as suas reservas em planos com prazo, prioridade e acompanhamento.")}</p></div><button type="button" className={common.inlineButton} onClick={toggleVisibility} aria-label={t(visible?"Ocultar valores":"Mostrar valores")}>{visible?<Eye size={19}/>:<EyeOff size={19}/>}</button></div>
   <div className={styles.summaryGrid}>
    <div><span>{t("Total reservado em objetivos")}</span><strong>{directory?money(totals.saved):"—"}</strong><small>{t("Saldo dos cofrinhos associados")}</small></div>
    <div><span>{t("Montante pretendido")}</span><strong>{directory?money(totals.target):"—"}</strong><small>{t("Total dos objetivos não arquivados")}</small></div>
    <div><span>{t("Por reservar")}</span><strong>{directory?money(totals.left):"—"}</strong><small>{t("Sem compensar excedentes de outras metas")}</small></div>
    <div><span>{t("Objetivos concluídos")}</span><strong>{directory&&visible?totals.completed+" / "+totals.count:"—"}</strong><small>{t("Acompanhamento em euros")}</small></div>
   </div>
   <div className={styles.toolbar}><button className={common.primary} disabled={busy||!visible||!available.length||!directory} onClick={create}><Plus size={16}/>{t("Novo objetivo")}</button><Link href="/dashboard/pockets" className={common.secondary}><PiggyBank size={16}/>{t("Gerir cofrinhos")} <ArrowUpRight size={14}/></Link><button className={common.inlineButton} disabled={loading||busy} onClick={()=>{void refresh();void pocketDirectory.refresh();void refreshSnapshot();}}><RefreshCw size={15}/>{t("Atualizar")}</button></div>
   <p className={common.note}>{t("Os objetivos não criam saldo. Cada meta utiliza um único cofrinho, sem juros nem dinheiro real.")}</p>
  </section>
  {error&&<section className={"panel "+common.panel} role="alert">{t(error)}</section>}
  {!error&&<div className={styles.workspace}>
   <section className={"panel "+common.panel}>
    <div className={common.heading}><div><h2>{t("Plano de objetivos")}</h2><p>{t("Selecione uma meta para consultar o plano.")}</p></div><Target size={21}/></div>
    <div className={styles.filters}><input aria-label={t("Pesquisar objetivos")} placeholder={t("Pesquisar objetivos")} value={search} onChange={e=>setSearch(e.target.value)}/><select aria-label={t("Ordenar por")} value={sort} onChange={e=>setSort(e.target.value as typeof sort)}><option value="DEADLINE">{t("Prazo")}</option><option value="PRIORITY">{t("Prioridade")}</option></select></div>
    <div className={styles.tabs} role="group" aria-label={t("Estado do objetivo")}>{(["ACTIVE","COMPLETED","ARCHIVED","ALL"] as const).map((f,i)=><button key={f} aria-pressed={filter===f} onClick={()=>setFilter(f)}>{t(["Em curso","Concluídos","Arquivados","Todos"][i])}</button>)}</div>
    {loading&&!directory?<div className={styles.empty}>{t("A carregar…")}</div>:filtered.length?filtered.map(g=>{
     const Icon=icons[g.icon as keyof typeof icons]??Target,info=planGoal(g,today);
     return <button className={styles.goalRow} key={g.pocketId} aria-pressed={selectedId===g.pocketId} onClick={()=>select(g)} disabled={busy}>
      <span className={common.controlIcon}><Icon size={20}/></span><span className={styles.goalBody}><strong>{g.name}</strong><small>{date(g.deadline)} · {t(priorities[g.priority])}</small>{visible&&<span className={common.track}><span style={{inlineSize:info.percent+"%"}}/></span>}</span><span className={styles.goalValue}><strong>{money(g.savedMinor)}</strong><small data-status={info.status}>{visible?t(statuses[info.status]):"••••"}</small></span><ChevronRight size={16}/>
     </button>
    }):<div className={styles.empty}>{t("Nenhum objetivo nesta vista.")}{!all.length&&<p>{t(available.length?"Crie um objetivo associado a um cofrinho existente.":"Crie primeiro um cofrinho para associar um objetivo.")}</p>}</div>}
   </section>
   {draft&&visible?<section className={"panel "+common.panel}>
    <div className={common.heading}><div><h2>{t(draft.version?"Editar objetivo":"Novo objetivo")}</h2><p>{t("O montante pretendido é partilhado com o cofrinho.")}</p></div><Target size={21}/></div>
    <form className={styles.form} onSubmit={save} aria-busy={busy}>
     {!draft.version&&<label className={common.field}><span>{t("Cofrinho associado")}</span><select disabled={busy} value={draft.pocketId} onChange={e=>{const p=available.find(x=>x.id===e.target.value);if(p)setDraft(newDraft(p,today));}}>{available.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
     <div className={common.formGrid}><label className={common.field}><span>{t("Montante pretendido")}</span><input disabled={busy} inputMode="decimal" required value={draft.target} onChange={e=>setDraft({...draft,target:e.target.value})}/></label><label className={common.field}><span>{t("Prazo")}</span><input disabled={busy} type="date" required min={draft.version&&draft.deadline<=today?undefined:addDays(today,1)} max={addDays(today,3653)} value={draft.deadline} onChange={e=>setDraft({...draft,deadline:e.target.value})}/></label></div>
     <div className={common.formGrid}><label className={common.field}><span>{t("Prioridade")}</span><select disabled={busy} value={draft.priority} onChange={e=>setDraft({...draft,priority:e.target.value as Priority})}>{PRIORITIES.map(p=><option key={p} value={p}>{t(priorities[p])}</option>)}</select></label><label className={common.field}><span>{t("Aporte mensal planeado")}</span><input disabled={busy} inputMode="decimal" required value={draft.monthly} onChange={e=>setDraft({...draft,monthly:e.target.value})}/></label></div>
     <p className={common.note}>{t("O aporte mensal planeado é apenas uma estimativa; não ativa débitos automáticos.")}</p>
     {!!draft.version&&<label className={styles.check}><input disabled={busy} type="checkbox" checked={draft.archive} onChange={e=>setDraft({...draft,archive:e.target.checked})}/>{t("Arquivar objetivo sem mover reservas")}</label>}
     <div className={styles.toolbar}><button className={common.primary} disabled={busy} type="submit">{t("Guardar objetivo")}</button><button type="button" className={common.secondary} disabled={busy} onClick={()=>{setDraft(null);setMessage("");}}>{t("Cancelar")}</button></div>
     {message&&<p role="alert" className={common.note}>{t(message)}</p>}
    </form>
   </section>:selected&&plan?<section className={"panel "+common.panel+" "+styles.detail}>
    <div className={common.heading}><div><h2>{selected.name}</h2><p>{t("Cofrinho associado")} · {date(selected.deadline)}</p></div><span className={styles.status} data-status={plan.status}>{visible?t(statuses[plan.status]):"••••"}</span></div>
    <div className={styles.amount}><div><span>{t("Reservado")}</span><strong>{money(selected.savedMinor)}</strong></div><div><span>{t("Montante pretendido")}</span><strong>{money(selected.targetMinor)}</strong></div></div>
    {visible&&<><div className={common.track}><span style={{inlineSize:plan.percent+"%"}}/></div><div className={styles.axis}><span>{new Intl.NumberFormat(locale,{maximumFractionDigits:1}).format(plan.percent)}%</span><span>{money(plan.left)} · {t("Por reservar")}</span></div></>}
    <div className={styles.metrics}>
      <div><span>{t("Aporte mensal necessário")}</span><strong>{money(plan.required)}</strong></div><div><span>{t("Aporte mensal planeado")}</span><strong>{money(selected.monthlyMinor)}</strong></div>
      <div><span>{t("Previsão de conclusão")}</span><strong>{visible?(plan.status==="COMPLETED"?t("Concluído"):plan.projection?date(plan.projection):"—"):"••••"}</strong></div><div><span>{t("Dias restantes")}</span><strong>{visible?plan.daysLeft:"••••"}</strong></div>
    </div>
    <p className={common.note}>{t("Projeção sem juros até 120 meses; depende dos aportes futuros. O último aporte até ao prazo pode ser antecipado.")}</p>
    <div className={styles.toolbar}><button className={common.primary} disabled={busy||!visible||selected.pocketArchived} onClick={()=>{setDraft(currentDraft(selected));setMessage("");}}>{t("Editar objetivo")}</button><Link className={common.secondary} href="/dashboard/pockets">{t("Gerir cofrinhos")} <ArrowUpRight size={14}/></Link></div>
   </section>:<section className={"panel "+common.panel}><div className={styles.empty}><Target size={28}/><strong>{t("Escolha um objetivo")}</strong><p>{t("Acompanhe o progresso, os aportes e a previsão de conclusão.")}</p></div></section>}
  </div>}
  {selected&&!draft&&plan&&<div className={styles.workspace}>
   <section className={"panel "+common.panel}><div className={common.heading}><div><h2>{t("Evolução das reservas")}</h2><p>{t("Movimentos reconciliados · últimos 90 dias")}</p></div><TrendingUp size={20}/></div>{!visible?<div className={styles.empty}>••••</div>:historyError?<p role="alert">{t(historyError)}</p>:history?<GoalGraph history={history} money={money} date={date}/>:<div className={styles.empty}>{t("A carregar…")}</div>}</section>
   <section className={"panel "+common.panel}><div className={common.heading}><div><h2>{t("Calendário de aportes")}</h2><p>{t("Próximas datas do agendamento do cofrinho")}</p></div><CalendarClock size={20}/></div>{calendar.length?calendar.map(p=><div className={styles.schedule} key={p.day}><span className={common.controlIcon}><CalendarClock size={18}/></span><div><strong>{date(p.day)}</strong><small>{t(p.pending?"A aguardar execução":"Previsto")}</small></div><strong>{money(p.amountMinor)}</strong></div>):<div className={styles.empty}>{t("Não há aportes automáticos agendados.")}<Link className={common.inlineButton} href="/dashboard/pockets">{t("Gerir cofrinhos")} <ArrowUpRight size={14}/></Link></div>}<p className={common.note}>{t("As datas são estimadas e dependem do saldo e da execução do serviço.")}</p></section>
  </div>}
 </div>;
}
