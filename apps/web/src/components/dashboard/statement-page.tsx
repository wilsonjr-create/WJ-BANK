"use client";
import {useCallback,useEffect,useRef,useState,type FormEvent} from "react";
import {ArrowDownLeft,ArrowLeftRight,ArrowUpRight,ChevronLeft,ChevronRight,Copy,Download,Eye,EyeOff,FileSpreadsheet,FileText,Filter,RefreshCw,Search,ShieldCheck,Wallet,X} from "lucide-react";
import {useDashboard} from "./dashboard-shell";
import {useLocale} from "../../lib/i18n/provider";
import {postBanking,describeError} from "../../lib/banking-client";
import {amountFilter,categoryLabel,currencyMinor,decimalMinor,decodeStatement,emptyFilters,groupByDate,operationLabel,periodFilters,type StatementFilters,type StatementPage as Page,type StatementMovement,type StatementRequest} from "../../lib/statement-model";
import {receiptPdf,statementCsv,statementXlsx} from "../../lib/statement-export";
import common from "./debit-cards-page.module.css";
import styles from "./statement-page.module.css";

const emptyDraft=()=>({...emptyFilters(),minEuro:"",maxEuro:""});
function download(name:string,data:string|Uint8Array,mime:string){
 const blob=new Blob([typeof data==="string"?data:Uint8Array.from(data).buffer],{type:mime});
 const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=name;document.body.append(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function StatementPage(){
 const {t,locale}=useLocale();
 const {snapshot,visible,toggleVisibility,openProfile,openTransfer,notify}=useDashboard();
 const scope=snapshot.identity.scopeId,account=snapshot.account,accountId=account?.accountId;
 const [draft,setDraft]=useState(emptyDraft);
 const [applied,setApplied]=useState<StatementFilters>(emptyFilters);
 const [page,setPage]=useState<Page|null>(null);
 const [pageSize,setPageSize]=useState<25|50>(25);
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState("");
 const [selected,setSelected]=useState<StatementMovement|null>(null);
 const [exporting,setExporting]=useState(false);
 const [advanced,setAdvanced]=useState(false);
 const generation=useRef(0),mounted=useRef(false),exportLock=useRef(false),visibility=useRef(visible);
 visibility.current=visible;
 const inputRef=useRef<HTMLInputElement>(null);
 const money=(value:string)=>visible?currencyMinor(value,locale):"••••";
 const signed=(value:string)=>visible?(BigInt(value)>BigInt(0)?"+":"")+currencyMinor(value,locale):"••••";
 const dateFormat=new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeZone:"UTC",calendar:"gregory"});
 const timeFormat=new Intl.DateTimeFormat(locale,{timeStyle:"short",timeZone:"UTC",calendar:"gregory"});
 const fullDate=(value:string)=>dateFormat.format(new Date(value))+" · "+timeFormat.format(new Date(value))+" UTC";
 const load=useCallback(async(filters:StatementFilters,offset:number,limit:25|50,asOf:string|null)=>{
  if(!accountId){setLoading(false);setPage(null);return;}
  const id=++generation.current;setLoading(true);setError("");setSelected(null);
  const request:StatementRequest={...filters,offset,limit,asOf};
  try{
   const next=decodeStatement(await postBanking("accounts/primary/statement/query",request,undefined,scope),scope,request);
   if(id===generation.current&&mounted.current)setPage(next);
  }catch(e){if(id===generation.current&&mounted.current){setPage(null);setError(describeError(e));}}
  finally{if(id===generation.current&&mounted.current)setLoading(false);}
 },[scope,accountId]);
 useEffect(()=>{
  mounted.current=true;
  void load(emptyFilters(),0,25,null);
  return ()=>{mounted.current=false;++generation.current;};
 },[load]);
 function apply(filters:StatementFilters,size=pageSize){
  if(loading||exporting)return;
  setApplied(filters);setPageSize(size);void load(filters,0,size,null);
 }
 function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  const min=amountFilter(draft.minEuro),max=amountFilter(draft.maxEuro);
  if(min===null||max===null||(min&&max&&BigInt(min)>BigInt(max))||(draft.from&&draft.to&&draft.from>draft.to)){
   notify("Verifique os filtros do extrato.");return;
  }
  apply({from:draft.from,to:draft.to,direction:draft.direction,operation:draft.operation,minMinor:min,maxMinor:max,query:draft.query.trim()});
 }
 function quick(days:number|null){
  const dates=days===null?{from:"",to:""}:periodFilters(days);
  setDraft({...applied,...dates,minEuro:applied.minMinor?decimalMinor(applied.minMinor):"",maxEuro:applied.maxMinor?decimalMinor(applied.maxMinor):""});apply({...applied,...dates});
 }
 function reset(){setDraft(emptyDraft());apply(emptyFilters());}
 function navigate(offset:number){
  if(!page||loading||exporting||offset<0||offset>1000000)return;
  void load(applied,offset,pageSize,page.asOf);
 }
 async function exportAll(kind:"csv"|"xlsx"){
  if(!visible||!page||loading||exportLock.current)return;
  if(page.totalCount>1000){notify("Reduza os filtros para exportar até 1000 movimentos.");return;}
  const current=page;const id=generation.current;
  exportLock.current=true;setExporting(true);
  try{
   const request:StatementRequest={...applied,offset:0,limit:1000,asOf:current.asOf};
   const result=decodeStatement(await postBanking("accounts/primary/statement/query",request,undefined,scope),scope,request);
   if(!mounted.current||!visibility.current||generation.current!==id)return;
   if(result.totalCount!==current.totalCount||result.incomingMinor!==current.incomingMinor||result.outgoingMinor!==current.outgoingMinor||result.balanceMinor!==current.balanceMinor){
    notify("O extrato foi atualizado. Atualize a lista antes de exportar.");return;
   }
   if(kind==="csv")download("WJ-STATEMENT-SIMULATION.csv","\uFEFF"+statementCsv(result),"text/csv;charset=utf-8");
   else download("WJ-STATEMENT-SIMULATION.xlsx",statementXlsx(result),"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
   notify("Extrato exportado.");
  }catch(e){if(mounted.current)notify(describeError(e));}
  finally{exportLock.current=false;if(mounted.current)setExporting(false);}
 }
 function receipt(row:StatementMovement){
  if(!visible||!page)return;
  download("WJ-RECEIPT-SIM-"+row.journalId+".pdf",receiptPdf(row,page.accountRef),"application/pdf");
 }
 const copy=async(value:string)=>{if(!visible)return;try{await navigator.clipboard.writeText(value);notify("Copiado.");}catch{notify("Selecione o texto para o copiar manualmente.");}};
 const controlsDisabled=loading||exporting;
 const total=page?.totalCount??0,groups=page?groupByDate(page.movements):[];
 const first=total&&page?Math.min(total,page.offset+1):0,last=page?Math.min(total,page.offset+page.movements.length):0;
 const names=(row:StatementMovement)=>visible&&row.contactLabel?row.contactLabel:t(operationLabel(row));
 const canTransfer=visible&&snapshot.identity.kind==="REGISTERED"&&account?.status==="ACTIVE"&&!!selected?.counterpartRef;
 if(!account)return <div className={common.page} data-wj-statement-page="true"><section className={"panel "+common.panel}><div className={common.heading}><h2>{t("Extrato")}</h2><Wallet size={21}/></div><p className={common.note}>{t("Aceda à sua conta para consultar movimentos.")}</p><button className={common.primary} onClick={()=>openProfile()}>{t("Aceder")}</button></section></div>;
 return <div className={common.page} data-wj-statement-page="true">
  <section className={"panel "+common.panel}>
   <div className={common.heading}><div><h2>{t("Extrato da conta")}</h2><p>{t("Movimentos contabilizados em euros · UTC")}</p></div><div className={styles.actions}><button className={common.inlineButton} onClick={toggleVisibility} aria-label={t(visible?"Ocultar valores":"Mostrar valores")}>{visible?<Eye size={19}/>:<EyeOff size={19}/>}</button><button className={common.inlineButton} disabled={controlsDisabled} onClick={()=>void load(applied,0,pageSize,null)}><RefreshCw size={16} className={loading?styles.spin:undefined}/>{t("Atualizar")}</button></div></div>
   <div className={styles.summary}>
    <div className={styles.balance}><span><Wallet size={16}/>{t("Saldo da conta")}</span><strong>{page&&!loading?money(page.balanceMinor):"—"}</strong><small>{t("Saldo contabilístico total")}</small></div>
    <div><span><ArrowDownLeft size={16}/>{t("Entradas")}</span><strong className={styles.positive}>{page&&!loading?money(page.incomingMinor):"—"}</strong><small>{t("Total filtrado")}</small></div>
    <div><span><ArrowUpRight size={16}/>{t("Saídas")}</span><strong>{page&&!loading?money(page.outgoingMinor):"—"}</strong><small>{t("Total filtrado")}</small></div>
    <div><span><ArrowLeftRight size={16}/>{t("Resultado líquido")}</span><strong>{page&&!loading?signed(page.netMinor):"—"}</strong><small>{t("Total filtrado")}</small></div>
   </div>
   <div className={styles.caption}><ShieldCheck size={15}/><span>{t("Dados reconciliados com o ledger da simulação.")}</span>{page&&<small>{fullDate(page.asOf)}</small>}</div>
  </section>
  <section className={"panel "+common.panel}>
   <div className={common.heading}><div><h2>{t("Filtrar movimentos")}</h2><p>{t("Pesquise por referência, identificador ou nome guardado.")}</p></div><Filter size={19}/></div>
   <div className={styles.quick} role="group" aria-label={t("Período")}>{[7,30,90].map(days=><button key={days} className={common.secondary} disabled={controlsDisabled} aria-pressed={draft.from===periodFilters(days).from&&draft.to===periodFilters(days).to} onClick={()=>quick(days)}>{days}d</button>)}<button className={common.secondary} disabled={controlsDisabled} aria-pressed={!draft.from&&!draft.to} onClick={()=>quick(null)}>{t("Todo o período")}</button></div>
   <form onSubmit={submit} className={styles.filterForm}>
    {visible&&<label className={styles.search}><Search size={18}/><input ref={inputRef} value={draft.query} maxLength={100} disabled={controlsDisabled} onChange={e=>setDraft({...draft,query:e.target.value})} aria-label={t("Pesquisar movimentos")} placeholder={t("Pesquisar movimentos")}/></label>}
    <label className={common.field}><span>{t("De")}</span><input className={styles.fieldControl} type="date" min="2000-01-01" max="2100-12-31" value={draft.from} disabled={controlsDisabled} onChange={e=>setDraft({...draft,from:e.target.value})}/></label>
    <label className={common.field}><span>{t("Até")}</span><input className={styles.fieldControl} type="date" min="2000-01-01" max="2100-12-31" value={draft.to} disabled={controlsDisabled} onChange={e=>setDraft({...draft,to:e.target.value})}/></label>
    <label className={common.field}><span>{t("Direção")}</span><select className={styles.fieldControl} value={draft.direction} disabled={controlsDisabled} onChange={e=>setDraft({...draft,direction:e.target.value as StatementFilters["direction"]})}><option value="ALL">{t("Todos")}</option><option value="IN">{t("Entradas")}</option><option value="OUT">{t("Saídas")}</option></select></label>
    <button className={common.secondary} type="button" onClick={()=>setAdvanced(v=>!v)} aria-expanded={advanced}><Filter size={15}/>{t("Mais filtros")}</button>
    {advanced&&<div className={styles.advanced}>
     <label className={common.field}><span>{t("Categoria")}</span><select className={styles.fieldControl} value={draft.operation} disabled={controlsDisabled} onChange={e=>setDraft({...draft,operation:e.target.value as StatementFilters["operation"]})}><option value="ALL">{t("Todos")}</option><option value="INTERNAL_TRANSFER">{t("Transferências")}</option><option value="OPENING_FUNDING">{t("Crédito inicial")}</option><option value="SIMULATION_FUNDING">{t("Saldo de simulação")}</option><option value="REVERSAL">{t("Estorno")}</option><option value="POCKET_DEPOSIT">{t("Depósito no cofrinho")}</option><option value="POCKET_WITHDRAWAL">{t("Resgate do cofrinho")}</option><option value="INVESTMENT_BUY">{t("Investment purchase")}</option><option value="INVESTMENT_SELL">{t("Investment sale")}</option></select></label>
     {visible&&<><label className={common.field}><span>{t("Montante mínimo (€)")}</span><input className={styles.fieldControl} inputMode="decimal" maxLength={15} value={draft.minEuro} disabled={controlsDisabled} onChange={e=>setDraft({...draft,minEuro:e.target.value})}/></label><label className={common.field}><span>{t("Montante máximo (€)")}</span><input className={styles.fieldControl} inputMode="decimal" maxLength={15} value={draft.maxEuro} disabled={controlsDisabled} onChange={e=>setDraft({...draft,maxEuro:e.target.value})}/></label></>}
    </div>}
    <div className={styles.formActions}><button className={common.secondary} type="button" disabled={controlsDisabled} onClick={reset}>{t("Limpar filtros")}</button><button className={common.primary} type="submit" disabled={controlsDisabled}><Search size={15}/>{t("Aplicar filtros")}</button></div>
   </form>
  </section>
  <div className={styles.workspace} data-detail={!!selected&&visible}>
   <section className={"panel "+common.panel}>
    <div className={common.heading}><div><h2>{t("Histórico de movimentos")}</h2><p>{loading?t("A processar…"):page?total+" "+t(total===1?"movimento":"movimentos"):t("Nenhum movimento registado.")}</p></div>
     <div className={styles.actions}><button className={common.secondary} disabled={!visible||!page||!total||controlsDisabled} onClick={()=>void exportAll("csv")}><Download size={15}/>CSV</button><button className={common.secondary} disabled={!visible||!page||!total||controlsDisabled} onClick={()=>void exportAll("xlsx")}><FileSpreadsheet size={15}/>Excel</button></div>
    </div>
    {error?<div className={styles.empty} role="alert"><p>{t(error)}</p><button className={common.secondary} onClick={()=>void load(applied,0,pageSize,null)}>{t("Atualizar")}</button></div>:loading?<div className={styles.empty} aria-live="polite"><RefreshCw size={19} className={styles.spin}/>{t("A processar…")}</div>:!groups.length?<div className={styles.empty}><FileText size={26}/>{t("Nenhum movimento corresponde à pesquisa.")}</div>:<>
      <div className={styles.columnHead}><span>{t("Descrição")}</span><span>{t("Categoria")}</span><span>{t("Montante")}</span><span/></div>
      {groups.map(group=><div key={group.date} className={styles.day}><h3>{dateFormat.format(new Date(group.date+"T00:00:00Z"))}</h3>{group.rows.map(row=>{
        const positive=BigInt(row.amountMinor)>BigInt(0),Icon=positive?ArrowDownLeft:ArrowUpRight;
        return <button type="button" key={row.journalId} className={styles.transaction} disabled={!visible} aria-pressed={selected?.journalId===row.journalId} onClick={()=>setSelected(row)}>
         <span className={styles.description}><span className={common.controlIcon}><Icon size={19} className={positive?styles.positive:undefined}/></span><span><strong>{names(row)}</strong><small>{timeFormat.format(new Date(row.recordedAt))} UTC{visible&&row.counterpartRef?" · •••• "+row.counterpartRef.slice(-4):""}</small></span></span>
         <span className={styles.category}>{t(categoryLabel(row.operationType))}</span><strong className={positive?styles.positive:undefined}>{signed(row.amountMinor)}</strong><ChevronRight size={16} className={styles.chevron}/>
        </button>;})}</div>)}
     </>}
    {page&&!loading&&<div className={styles.pagination}>
     <label><span>{t("Por página")}</span><select className={styles.fieldControl} disabled={controlsDisabled} value={pageSize} onChange={e=>apply(applied,Number(e.target.value)===50?50:25)}><option value="25">25</option><option value="50">50</option></select></label>
     <span>{first}–{last} / {total}</span><div className={styles.actions}><button className={common.secondary} disabled={controlsDisabled||page.offset===0} onClick={()=>navigate(Math.max(0,page.offset-pageSize))} aria-label={t("Página anterior")}><ChevronLeft size={17}/></button><button className={common.secondary} disabled={controlsDisabled||page.offset+pageSize>=total||page.offset+pageSize>1000000} onClick={()=>navigate(page.offset+pageSize)} aria-label={t("Página seguinte")}><ChevronRight size={17}/></button></div>
    </div>}
    <p className={common.note}>{t("Exportação dos resultados filtrados, até 1000 movimentos. Os documentos são de simulação.")}</p>
   </section>
   {selected&&visible&&page&&<section className={"panel "+common.panel} aria-labelledby="statement-details">
    <div className={common.heading}><div><h2 id="statement-details">{t("Detalhes do movimento")}</h2><p>{t(operationLabel(selected))}</p></div><button className={common.inlineButton} aria-label={t("Fechar")} onClick={()=>setSelected(null)}><X size={19}/></button></div>
    <div className={styles.detailAmount}><span>{t("Montante")}</span><strong className={BigInt(selected.amountMinor)>BigInt(0)?styles.positive:undefined}>{signed(selected.amountMinor)}</strong><small>{fullDate(selected.recordedAt)}</small></div>
    <dl className={styles.details}><div><dt>{t("Categoria")}</dt><dd>{t(categoryLabel(selected.operationType))}</dd></div>{selected.contactLabel&&<div><dt>{t("Nome personalizado")}</dt><dd>{selected.contactLabel}</dd></div>}
    <div><dt>{t("Identificador do movimento")}</dt><dd dir="ltr">{selected.journalId}<button className={common.inlineButton} onClick={()=>void copy(selected.journalId)} aria-label={t("Copiar")}><Copy size={15}/></button></dd></div>
    {selected.transferId&&<div><dt>{t("Identificador da transferência")}</dt><dd dir="ltr">{selected.transferId}<button className={common.inlineButton} aria-label={t("Copiar")} onClick={()=>void copy(selected.transferId!)}><Copy size={15}/></button></dd></div>}
    {selected.counterpartRef&&<div><dt>{t("Referência da contraparte")}</dt><dd dir="ltr">{selected.counterpartRef}<button className={common.inlineButton} aria-label={t("Copiar referência")} onClick={()=>void copy(selected.counterpartRef!)}><Copy size={15}/></button></dd></div>}</dl>
    <button className={common.primary} onClick={()=>receipt(selected)}><FileText size={16}/>{t("Comprovativo PDF")}</button>
    {canTransfer&&<button className={common.secondary} onClick={()=>openTransfer(selected.counterpartRef!)}><ArrowUpRight size={16}/>{t("Nova transferência")}</button>}
    <p className={common.note}>{t("Comprovativo de simulação em inglês, sem validade bancária.")}</p>
   </section>}
  </div>
 </div>;
}
