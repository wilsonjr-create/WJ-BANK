"use client";
import {useCallback,useEffect,useRef,useState,type FormEvent} from "react";
import {Wallet,ArrowUpRight,Eye,EyeOff,RefreshCw,ChartNoAxesCombined,CalendarClock,FileSpreadsheet,Download,Search,ChevronLeft,ChevronRight,Target,AlertCircle} from "lucide-react";
import Link from "next/link";
import {useDashboard} from "./dashboard-shell";
import {useLocale} from "../../lib/i18n/provider";
import {describeError,postBanking} from "../../lib/banking-client";
import {amountFilter,currencyMinor,decimalMinor} from "../../lib/statement-model";
import {ALL_CATEGORIES,budgetStatus,comparison,currentMonth,decodeSpending,defaultSpendingRequest,expensePercent,monthShift,type Category,type CategoryStat,type SpendingFilter,type SpendingPageData,type SpendingRequest,type SpendingRow} from "../../lib/spending-model";
import {spendingCsv,spendingPdf,spendingXlsx} from "../../lib/spending-export";
import common from "./debit-cards-page.module.css";
import styles from "./spending-page.module.css";
const names:Record<Category,string>={FOOD:"Alimentação",TRANSPORT:"Transportes",HOUSING:"Habitação",SHOPPING:"Compras",SERVICES:"Serviços",HEALTH:"Saúde",EDUCATION:"Educação",LEISURE:"Lazer",OTHER:"Outras despesas",UNCLASSIFIED:"Por classificar",EXCLUDED:"Não é despesa"};
const shades=["#abc7d5","#618eaa","#4c6a82","#7daaa5","#8f9eb2","#9cbaaf","#b8b6a3","#7c90ae","#9a9cad"];
function download(name:string,data:string|Uint8Array,mime:string){
 const blob=new Blob([typeof data==="string"?data:Uint8Array.from(data).buffer],{type:mime}),url=URL.createObjectURL(blob),a=document.createElement("a");
 a.href=url;a.download=name;document.body.append(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}
type BudgetDraft={stat:CategoryStat;amount:string;month:string};
export function SpendingPage(){
 const {t,locale}=useLocale(),{snapshot,visible,toggleVisibility,notify}=useDashboard(),scope=snapshot.identity.scopeId;
 const [request,setRequest]=useState<SpendingRequest>(defaultSpendingRequest),[search,setSearch]=useState("");
 const [data,setData]=useState<SpendingPageData|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState("");
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(""),[budget,setBudget]=useState<BudgetDraft|null>(null);
 const generation=useRef(0),lock=useRef(false),mounted=useRef(false),visibility=useRef(visible);
 visibility.current=visible;
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const money=(v:string)=>visible?currencyMinor(v,locale):"••••";
 const monthLabel=(v:string)=>new Intl.DateTimeFormat(locale,{month:"short",year:"numeric",timeZone:"UTC",calendar:"gregory"}).format(new Date(v+"T00:00:00Z"));
 const dateLabel=(v:string)=>new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeZone:"UTC",calendar:"gregory"}).format(new Date(v));
 const load=useCallback(async()=>{
  const rev=++generation.current;setLoading(true);setError("");
  try{const result=decodeSpending(await postBanking("spending/query",request,undefined,scope),scope,request);if(rev===generation.current)setData(result);}
  catch(e){if(rev===generation.current){setData(null);setError(describeError(e));}}
  finally{if(rev===generation.current)setLoading(false);}
 },[scope,request]);
 useEffect(()=>{void load();return()=>{++generation.current;};},[load,snapshot.capturedAt]);
 const disabled=busy||loading;
 const ready=data?.month===request.month&&data.offset===request.offset&&!loading?data:null;
 function change(next:Partial<SpendingRequest>){if(disabled)return;setBudget(null);setMessage("");setData(null);setLoading(true);setRequest(x=>({...x,offset:0,...next}));}
 function filter(category:SpendingFilter){change({filter:category});}
 function submitSearch(e:FormEvent){e.preventDefault();change({search:search.trim()});}
 async function classify(row:SpendingRow,category:Category){
  if(!visible||!ready||disabled||lock.current||row.category===category)return;
  lock.current=true;setBusy(true);setMessage("");
  try{await postBanking("spending/classify",{journalId:row.journalId,category,version:row.version},undefined,scope);notify("Classificação guardada.");}
  catch(e){setMessage(describeError(e));}
  finally{if(mounted.current){await load();setBusy(false);}lock.current=false;}
 }
 async function saveBudget(event:FormEvent){
  event.preventDefault();if(!budget||!ready||!visible||disabled||lock.current)return;
  const amount=amountFilter(budget.amount);
  if(amount===null||amount===""||BigInt(amount)>BigInt(100000000)){setMessage("Verifique os dados da despesa ou orçamento.");return;}
  lock.current=true;setBusy(true);setMessage("");
  try{await postBanking("spending/budget",{month:budget.month,category:budget.stat.category,limitMinor:amount,version:budget.stat.budgetVersion},undefined,scope);setBudget(null);notify("Orçamento guardado.");}
  catch(e){setMessage(describeError(e));setBudget(null);}
  finally{if(mounted.current){await load();setBusy(false);}lock.current=false;}
 }
 async function exportData(kind:"csv"|"xlsx"|"pdf"){
  if(!ready||!visible||disabled||lock.current)return;
  lock.current=true;setBusy(true);setMessage("");
  try{
   if(ready.totalCount>1000){setMessage("Reduza os filtros para exportar até 1000 movimentos.");return;}
   const exportRequest:SpendingRequest={...request,offset:0,limit:1000};
   const result=decodeSpending(await postBanking("spending/query",exportRequest,undefined,scope),scope,exportRequest);
   if(!mounted.current||!visibility.current)return;
   if(result.totalCount>1000){setMessage("Reduza os filtros para exportar até 1000 movimentos.");return;}
   const filename="WJ-SPENDING-SIMULATION-"+result.month.slice(0,7)+".";
   if(kind==="csv")download(filename+"csv","\uFEFF"+spendingCsv(result),"text/csv;charset=utf-8");
   else if(kind==="xlsx")download(filename+"xlsx",spendingXlsx(result),"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
   else download(filename+"pdf",spendingPdf(result),"application/pdf");
   notify("Relatório exportado.");
  }catch(e){if(mounted.current)setMessage(describeError(e));}finally{lock.current=false;if(mounted.current)setBusy(false);}
 }
 const display=ready??null,vs=display?comparison(display):null;
 const categories=display?.categories??[],ordered=[...categories].sort((a,b)=>BigInt(b.spentMinor)>BigInt(a.spentMinor)?1:BigInt(b.spentMinor)<BigInt(a.spentMinor)?-1:0);
 let stop=0;const segments=ordered.filter(c=>c.spentMinor!=="0").map((c,i)=>{const from=stop;stop+=expensePercent(c.spentMinor,display!.spentMinor);return shades[i%shades.length]+" "+from+"% "+stop+"%";});
 const max=display?.trend.reduce((m,p)=>BigInt(p.spentMinor)>m?BigInt(p.spentMinor):m,BigInt(1))??BigInt(1);
 const alertCount=categories.filter(c=>["LIMIT","NEAR"].includes(budgetStatus(c).state)).length;
 const monthMax=currentMonth(),monthMin=monthShift(monthMax,-119);
 return <div className={common.page+" "+styles.page}>
  <section className={"panel "+common.panel}>
   <div className={common.heading}><div><h2>{t("Análise de despesas")}</h2><p>{t("Controle os seus gastos e planeie o orçamento mensal.")}</p></div><button aria-label={t(visible?"Ocultar valores":"Mostrar valores")} className={common.inlineButton} onClick={toggleVisibility}>{visible?<Eye size={19}/>:<EyeOff size={19}/>}</button></div>
   <div className={styles.toolbar}><button className={common.secondary} disabled={disabled||request.month<=monthMin} onClick={()=>change({month:monthShift(request.month,-1)})} aria-label={t("Mês anterior")}><ChevronLeft size={16}/></button><label className={styles.month}><input aria-label={t("Mês de análise")} type="month" min={monthMin.slice(0,7)} max={monthMax.slice(0,7)} disabled={disabled} value={request.month.slice(0,7)} onChange={e=>{if(/^\d{4}-\d{2}$/.test(e.target.value))change({month:e.target.value+"-01"});}}/></label><button className={common.secondary} disabled={disabled||request.month>=monthMax} onClick={()=>change({month:monthShift(request.month,1)})} aria-label={t("Mês seguinte")}><ChevronRight size={16}/></button><button className={common.inlineButton} disabled={disabled} onClick={()=>{void load();}}><RefreshCw size={15}/>{t("Atualizar")}</button></div>
   <div className={styles.summary}>
    <div><span>{t("Despesas classificadas")}</span><strong>{display?money(display.spentMinor):"—"}</strong><small>{display&&visible?display.classifiedCount:"—"} · {t("Movimentos")}</small></div>
    <div><span>{t("Mês anterior")}</span><strong>{vs?money(vs.previous):"—"}</strong><small>{t("Comparação de meses civis")}</small></div>
    <div><span>{t("Por classificar")}</span><strong>{display?money(display.unclassifiedMinor):"—"}</strong><small>{t("Transferências ainda não classificadas")}</small></div>
    <div><span>{t("Alertas de orçamento")}</span><strong>{display&&visible?alertCount:"—"}</strong><small>{t("A partir de 80% do limite")}</small></div>
   </div>
   <p className={common.note}>{t("Só as transferências enviadas que classificar como despesas entram nesta análise. Cofrinhos e compras locais dos cartões não estão incluídos.")}</p>
  </section>
  {error&&<section className={"panel "+common.panel} role="alert">{t(error)}</section>}
  {loading&&!error&&<section className={"panel "+common.panel}><div className={styles.empty}>{t("A carregar…")}</div></section>}
  {display&&!display.accountOpen&&<section className={"panel "+common.panel}><div className={styles.empty}><Wallet size={24}/>{t("Abra a sua conta primeiro.")}<Link href="/dashboard/account" className={common.inlineButton}>{t("Conta")} <ArrowUpRight size={15}/></Link></div></section>}
  {display&&display.accountOpen&&<>
   <div className={styles.grid}>
    <section className={"panel "+common.panel}><div className={common.heading}><div><h2>{t("Despesas por categoria")}</h2><p>{t("Selecione uma categoria para filtrar o histórico.")}</p></div><ChartNoAxesCombined size={22}/></div>
     {!visible?<div className={styles.empty}>••••</div>:display.spentMinor==="0"?<div className={styles.empty}>{t("Ainda não há despesas classificadas neste mês.")}</div>:<div className={styles.distribution}>
      <div className={styles.donut} style={{background:"conic-gradient("+segments.join(",")+",var(--line) "+stop+"% 100%)"}}><div><strong>{money(display.spentMinor)}</strong><small>{t("Total")}</small></div></div>
      <div className={styles.legend}>{ordered.filter(c=>c.spentMinor!=="0").map((c,i)=><button disabled={disabled} className={styles.legendRow} key={c.category} onClick={()=>filter(c.category)}><i style={{background:shades[i%shades.length]}}/><span>{t(names[c.category])}</span><strong>{money(c.spentMinor)}</strong><small>{new Intl.NumberFormat(locale,{maximumFractionDigits:1}).format(expensePercent(c.spentMinor,display.spentMinor))}%</small></button>)}</div>
     </div>}
    </section>
    <section className={"panel "+common.panel}><div className={common.heading}><div><h2>{t("Evolução mensal")}</h2><p>{t("Últimos seis meses · mês atual pode estar incompleto")}</p></div><CalendarClock size={21}/></div>
     {visible?<><div className={styles.chart}>{display.trend.map(p=><button key={p.month} disabled={disabled} aria-pressed={p.month===request.month} onClick={()=>change({month:p.month})} className={styles.barGroup} title={monthLabel(p.month)+" · "+money(p.spentMinor)}><div className={styles.barTrack}><span style={{height:expensePercent(p.spentMinor,String(max))+"%"}}/></div><small>{monthLabel(p.month)}</small></button>)}</div><div className={styles.compare}><span>{t("Diferença face ao mês anterior")}</span><strong>{money(vs!.difference)}</strong></div></>:<div className={styles.empty}>••••</div>}
    </section>
   </div>
   <section className={"panel "+common.panel}><div className={common.heading}><div><h2>{t("Orçamentos por categoria")}</h2><p>{t("Defina limites mensais. Os alertas não bloqueiam nem movimentam saldo.")}</p></div><Target size={21}/></div>
    <div className={styles.budgets}>{categories.map(c=>{const info=budgetStatus(c);return <div className={styles.budget} key={c.category}>
      <div className={styles.budgetTitle}><strong>{t(names[c.category])}</strong>{visible&&info.state!=="NONE"&&<small className={styles.flag} data-state={info.state}>{t(info.state==="LIMIT"?"Limite atingido":info.state==="NEAR"?"Perto do limite":"Dentro do orçamento")}</small>}</div>
      <strong className={styles.budgetValue}>{money(c.spentMinor)}</strong><small>{c.budgetMinor==="0"?t("Sem limite definido"):money(c.budgetMinor)}</small>
      {visible&&info.state!=="NONE"&&<><div className={common.track}><span style={{width:info.percent+"%"}}/></div><small>{t("Saldo do orçamento")}: {money(info.remaining)}</small></>}
      <button className={common.inlineButton} disabled={!visible||disabled} onClick={()=>{setBudget({stat:c,amount:decimalMinor(c.budgetMinor),month:display.month});setMessage("");}}>{t("Editar orçamento")} <ArrowUpRight size={13}/></button>
    </div>;})}</div>
    {budget&&visible&&<form className={styles.budgetForm} onSubmit={saveBudget}><label className={common.field}><span>{t(names[budget.stat.category])} · {monthLabel(budget.month)}</span><input aria-label={t("Limite mensal")} inputMode="decimal" value={budget.amount} onChange={e=>setBudget({...budget,amount:e.target.value})} disabled={disabled} required/></label><button className={common.primary} type="submit" disabled={disabled}>{t("Guardar orçamento")}</button><button className={common.secondary} type="button" disabled={busy} onClick={()=>setBudget(null)}>{t("Cancelar")}</button><small>{t("Introduza zero para desativar o limite.")}</small></form>}
   </section>
   <div className={styles.grid}>
    <section className={"panel "+common.panel}><div className={common.heading}><div><h2>{t("Maiores despesas")}</h2><p>{t("Cinco maiores movimentos classificados no mês.")}</p></div><ArrowUpRight size={21}/></div>
     {display.top.length?display.top.map((r,i)=><div className={styles.line} key={r.journalId}><span className={common.controlIcon}>{i+1}</span><div><strong>{r.contactLabel??r.counterpartRef}</strong><small>{t(names[r.category])} · {dateLabel(r.recordedAt)}</small></div><strong>{money(r.amountMinor)}</strong></div>):<div className={styles.empty}>{t("Ainda não há despesas classificadas neste mês.")}</div>}
    </section>
    <section className={"panel "+common.panel}><div className={common.heading}><div><h2>{t("Possíveis despesas recorrentes")}</h2><p>{t("Mesmo destinatário e categoria em dois ou mais dos últimos três meses. Não são cobranças previstas.")}</p></div><CalendarClock size={21}/></div>
     {display.recurring.length?display.recurring.map(r=><div className={styles.line} key={r.counterpartRef+r.category}><span className={common.controlIcon}><CalendarClock size={18}/></span><div><strong>{r.contactLabel??r.counterpartRef}</strong><small>{t(names[r.category])} · {r.months} / 3 · {t("Meses")}</small></div><strong>{money(r.totalMinor)}</strong></div>):<div className={styles.empty}>{t("Não foram encontrados padrões recorrentes.")}</div>}
    </section>
   </div>
   <section className={"panel "+common.panel}><div className={common.heading}><div><h2>{t("Histórico e classificação")}</h2><p>{t("Classifique as transferências enviadas ou exclua as que não são despesas.")}</p></div><Search size={21}/></div>
    <form className={styles.filters} onSubmit={submitSearch}><input aria-label={t("Pesquisar movimentos")} placeholder={t("Pesquisar movimentos")} maxLength={100} value={search} onChange={e=>setSearch(e.target.value)} disabled={disabled}/><select aria-label={t("Categoria")} value={request.filter} disabled={disabled} onChange={e=>filter(e.target.value as SpendingFilter)}><option value="ALL">{t("Todos")}</option><option value="SPENDING">{t("Despesas classificadas")}</option>{ALL_CATEGORIES.map(c=><option key={c} value={c}>{t(names[c])}</option>)}</select><button type="submit" className={common.secondary} disabled={disabled}><Search size={15}/>{t("Pesquisar")}</button></form>
    <div className={styles.historyHead}><span>{display.totalCount} · {t("Movimentos")}</span><strong>{money(display.filteredMinor)}</strong><div className={styles.toolbar}><button className={common.secondary} disabled={!visible||disabled||!display.totalCount} onClick={()=>void exportData("csv")}><Download size={15}/>CSV</button><button className={common.secondary} disabled={!visible||disabled||!display.totalCount} onClick={()=>void exportData("xlsx")}><FileSpreadsheet size={15}/>Excel</button><button className={common.secondary} disabled={!visible||disabled||!display.totalCount} onClick={()=>void exportData("pdf")}><Download size={15}/>PDF</button></div></div>
    {display.rows.length?display.rows.map(r=><div className={styles.historyRow} key={r.journalId}><div><strong>{r.contactLabel??r.counterpartRef}</strong><small>{dateLabel(r.recordedAt)} · {r.counterpartRef}</small></div><strong>{money(r.amountMinor)}</strong><select aria-label={t("Classificar movimento")+" "+r.journalId.slice(0,8)} value={r.category} disabled={!visible||disabled} onChange={e=>void classify(r,e.target.value as Category)}>{ALL_CATEGORIES.map(c=><option key={c} value={c}>{t(names[c])}</option>)}</select></div>):<div className={styles.empty}>{t("Nenhum movimento corresponde aos filtros.")}</div>}
    <div className={styles.historyHead}><button className={common.secondary} disabled={disabled||request.offset===0} onClick={()=>change({offset:Math.max(0,request.offset-25)})}><ChevronLeft size={15}/>{t("Anterior")}</button><span>{display.totalCount?request.offset+1:0}–{Math.min(request.offset+25,display.totalCount)} / {display.totalCount}</span><button className={common.secondary} disabled={disabled||request.offset+25>=display.totalCount} onClick={()=>change({offset:request.offset+25})}>{t("Seguinte")}<ChevronRight size={15}/></button></div>
   </section>
  </>}
  {message&&<section className={"panel "+common.panel} role="alert"><div className={styles.toolbar}><AlertCircle size={17}/>{t(message)}</div></section>}
 </div>;
}
