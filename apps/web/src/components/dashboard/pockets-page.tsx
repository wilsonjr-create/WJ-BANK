"use client";
import {useEffect,useRef,useState,type FormEvent} from "react";
import {ArrowDownLeft,ArrowUpRight,CalendarClock,Car,Check,CircleDollarSign,Eye,EyeOff,Gift,GraduationCap,House,Plane,Plus,RefreshCw,ShieldCheck,Wallet,Archive,ChevronRight,PiggyBank} from "lucide-react";
import {useDashboard} from "./dashboard-shell";
import {useLocale} from "../../lib/i18n/provider";
import {BankingError,describeError,postBanking} from "../../lib/banking-client";
import {executePocketMove,pocketHistory} from "../../lib/pocket-client";
import {createPocketPendingStore,nextUtcDay,pocketMinor,pocketMoveError,pocketProgress,validPocketName,POCKET_ICONS,type Frequency,type Pocket,type PocketIcon,type PocketOperation,type PocketDirection,type PocketHistory} from "../../lib/pocket-model";
import {currencyMinor,decimalMinor} from "../../lib/statement-model";
import common from "./debit-cards-page.module.css";
import styles from "./pockets-page.module.css";

const icons={RESERVE:ShieldCheck,TRAVEL:Plane,HOME:House,CAR:Car,STUDY:GraduationCap,GIFT:Gift,OTHER:PiggyBank};
const iconNames:Record<PocketIcon,string>={RESERVE:"Reserva de emergência",TRAVEL:"Próxima viagem",HOME:"Casa",CAR:"Automóvel",STUDY:"Estudos",GIFT:"Presentes",OTHER:"Outros"};
const frequencies:Record<Frequency,string>={DAILY:"Diário",WEEKLY:"Semanal",MONTHLY:"Mensal"};
const pendingStore=createPocketPendingStore(()=>typeof window==="undefined"?null:window.localStorage);
const definitive=new Set(["INVALID_POCKET","POCKET_UNAVAILABLE","ACCOUNT_UNAVAILABLE","INSUFFICIENT_FUNDS","POCKET_INSUFFICIENT_FUNDS","IDEMPOTENCY_CONFLICT"]);
type Draft={name:string;icon:PocketIcon;target:string;frequency:Frequency|"";auto:string;due:string;version:number};
const emptyDraft=():Draft=>({name:"",icon:"OTHER",target:"",frequency:"",auto:"",due:nextUtcDay(),version:0});
function fromPocket(p:Pocket):Draft{return {name:p.name,icon:p.icon,target:decimalMinor(p.targetMinor),frequency:p.autoFrequency??"",auto:p.autoMinor?decimalMinor(p.autoMinor):"",due:p.nextDue??nextUtcDay(),version:p.version};}

export function PocketsPage(){
 const {t,locale}=useLocale();
 const {snapshot,visible,toggleVisibility,pocketDirectory,refreshSnapshot,openProfile,notify}=useDashboard();
 const scope=snapshot.identity.scopeId,registered=snapshot.identity.kind==="REGISTERED",active=snapshot.account?.status==="ACTIVE";
 const data=pocketDirectory.data;
 const [selectedId,setSelectedId]=useState<string|null>(null);
 const selected=data?.pockets.find(p=>p.id===selectedId);
 const [draft,setDraft]=useState<Draft>(emptyDraft);
 const [creating,setCreating]=useState(false);
 const [editing,setEditing]=useState(false);
 const [archiveConfirm,setArchiveConfirm]=useState(false);
 const [amount,setAmount]=useState("");
 const [review,setReview]=useState<PocketOperation|null>(null);
 const [pending,setPending]=useState<PocketOperation|null>(()=>pendingStore.read(scope));
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState("");
 const [history,setHistory]=useState<PocketHistory|null>(null);
 const [historyState,setHistoryState]=useState<"loading"|"ready"|"error">("loading");
 const [historyError,setHistoryError]=useState("");
 const [historyRev,setHistoryRev]=useState(0);
 const [showArchived,setShowArchived]=useState(false);
 const lock=useRef(false),historyGeneration=useRef(0),createAttempt=useRef<{id:string;name:string;icon:PocketIcon;targetMinor:string}|null>(null);
 const money=(v:string)=>visible?currencyMinor(v,locale):"••••";
 const dateFormat=new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeZone:"UTC",calendar:"gregory"});
 const date=(v:string)=>dateFormat.format(new Date(v.length===10?v+"T00:00:00Z":v));
 const blocked=busy||!!pending||!!review||!visible;
 useEffect(()=>{
  const onStorage=()=>setPending(pendingStore.read(scope));window.addEventListener("storage",onStorage);
  return ()=>window.removeEventListener("storage",onStorage);
 },[scope]);
 useEffect(()=>{
  const revision=++historyGeneration.current;setHistory(null);setHistoryState("loading");setHistoryError("");
  if(!selectedId)return;
  void pocketHistory(scope,selectedId).then(result=>{if(revision===historyGeneration.current){setHistory(result);setHistoryState("ready");}}).catch(error=>{if(revision===historyGeneration.current){setHistoryError(describeError(error));setHistoryState("error");}});
  return ()=>{++historyGeneration.current;};
 },[scope,selectedId,historyRev,snapshot.capturedAt]);
 function select(p:Pocket){
  if(blocked)return;setSelectedId(p.id);setDraft(fromPocket(p));setCreating(false);setEditing(false);setArchiveConfirm(false);setAmount("");setMessage("");
 }
 function newPocket(){if(blocked||!active)return;setCreating(true);setEditing(false);setSelectedId(null);setDraft(emptyDraft());setMessage("");}
 async function refresh(){await pocketDirectory.refresh();await refreshSnapshot();setHistoryRev(n=>n+1);}
 async function configure(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(blocked||lock.current||!active)return;
  const name=draft.name.trim(),targetMinor=pocketMinor(draft.target);
  if(!validPocketName(name)||!targetMinor){setMessage("Verifique os dados do cofrinho.");return;}
  const autoMinor=draft.frequency?pocketMinor(draft.auto):null;
  if(draft.frequency&&(!registered||!autoMinor||!draft.due)){setMessage("Verifique os dados do cofrinho.");return;}
  lock.current=true;setBusy(true);setMessage("");
  try{
   if(creating){
    const prior=createAttempt.current;
    const payload=prior&&prior.name===name&&prior.icon===draft.icon&&prior.targetMinor===targetMinor?prior:{id:crypto.randomUUID(),name,icon:draft.icon,targetMinor};
    createAttempt.current=payload;await postBanking("pockets/create",payload,undefined,scope);
    createAttempt.current=null;setCreating(false);setSelectedId(payload.id);notify("Cofrinho criado.");
   }else if(selected){
    if(selected.version!==draft.version){setMessage("O cofrinho foi alterado. Atualize antes de tentar novamente.");return;}
    await postBanking("pockets/configure",{id:selected.id,version:draft.version,name,icon:draft.icon,targetMinor,archive:false,autoFrequency:draft.frequency||null,autoMinor,nextDue:draft.frequency?draft.due:null},undefined,scope);
    setEditing(false);notify("Cofrinho atualizado.");
   }
  }catch(error){setMessage(describeError(error));notify(describeError(error));}
  finally{await refresh();lock.current=false;setBusy(false);}
 }
 async function archive(){
  if(!selected||blocked||!archiveConfirm||lock.current)return;
  lock.current=true;setBusy(true);
  try{await postBanking("pockets/configure",{id:selected.id,version:selected.version,name:selected.name,icon:selected.icon,targetMinor:selected.targetMinor,archive:true,autoFrequency:null,autoMinor:null,nextDue:null},undefined,scope);setArchiveConfirm(false);setSelectedId(null);notify("Cofrinho arquivado.");}
  catch(error){setMessage(describeError(error));notify(describeError(error));}
  finally{await refresh();lock.current=false;setBusy(false);}
 }
 function prepare(direction:PocketDirection){
  if(!data||!selected||blocked||!active||lock.current)return;
  const existing=pendingStore.read(scope);if(existing){setPending(existing);return;}
  const cents=pocketMinor(amount),problem=pocketMoveError(data,selected,direction,cents);
  if(problem||!cents){setMessage(problem||"Verifique os dados do cofrinho.");return;}
  setReview({id:selected.id,key:crypto.randomUUID(),direction,amountMinor:cents});setMessage("");
 }
 async function confirm(operation:PocketOperation){
  if(!visible||busy||lock.current)return;
  lock.current=true;setBusy(true);setMessage("");
  try{
   // Persist before sending. Retrying after timeout/reload always uses original key and amount.
   pendingStore.save(scope,operation);setPending(operation);setReview(null);
   const result=await executePocketMove(scope,operation);
   pendingStore.clear(scope,operation);setPending(null);setAmount("");
   notify(result.direction==="DEPOSIT"?"Depósito concluído.":"Resgate concluído.");
  }catch(error){
   if(error instanceof BankingError&&definitive.has(error.code)){pendingStore.clear(scope,operation);setPending(null);setReview(null);setMessage(error.code==="INSUFFICIENT_FUNDS"?"Saldo insuficiente.":describeError(error));}
   else{const stored=pendingStore.read(scope);setPending(stored);setMessage(stored?"Operação pendente. Tente novamente com a mesma referência.":"Não foi possível guardar a referência da operação.");}
  }finally{await refresh();lock.current=false;setBusy(false);}
 }
 const pockets=data?.pockets??[],shown=pockets.filter(p=>showArchived||!p.archived);
 const viewName=(p:Pocket)=>visible?p.name:t("Cofrinho");
 const activeCount=pockets.filter(p=>!p.archived).length;
 const pendingName=pending?pockets.find(p=>p.id===pending.id):undefined;
 if(!snapshot.account)return <div className={common.page} data-wj-pockets-page="true"><section className={"panel "+common.panel}><div className={common.heading}><h2>{t("Cofrinhos")}</h2><PiggyBank size={21}/></div><p className={common.note}>{t("Abra a sua conta primeiro.")}</p><button className={common.primary} onClick={()=>openProfile()}>{t("Aceder")}</button></section></div>;
 return <div className={common.page} data-wj-pockets-page="true">
  <section className={"panel "+common.panel}>
   <div className={common.heading}><div><h2>{t("Os seus cofrinhos")}</h2><p>{t("Reserve dinheiro simulado sem o gastar na conta corrente.")}</p></div><div className={styles.actions}><button className={common.inlineButton} onClick={toggleVisibility} aria-label={t(visible?"Ocultar valores":"Mostrar valores")}>{visible?<Eye size={19}/>:<EyeOff size={19}/>}</button><button className={common.secondary} disabled={busy} onClick={()=>void refresh()}><RefreshCw size={15}/>{t("Atualizar")}</button></div></div>
   <div className={styles.summary}><div className={styles.reserve}><span><PiggyBank size={17}/>{t("Saldo reservado")}</span><strong>{data?money(data.reservedMinor):"—"}</strong></div><div><span><Wallet size={17}/>{t("Saldo disponível")}</span><strong>{data?money(data.availableMinor):"—"}</strong></div><div><span><CircleDollarSign size={17}/>{t("Património total")}</span><strong>{data?money(String(BigInt(data.availableMinor)+BigInt(data.reservedMinor))):"—"}</strong></div></div>
   <p className={common.note}><ShieldCheck size={14}/> {t("O saldo reservado não pode ser gasto em transferências.")}</p>
  </section>
  {pending&&<section className={"panel "+common.panel} aria-live="polite"><div className={common.heading}><h2>{t("Operação pendente")}</h2><CalendarClock size={20}/></div><p className={common.note}>{t("A repetição utiliza a mesma referência e não duplica o movimento.")}</p>{visible&&<strong>{pendingName?pendingName.name:t("Cofrinho")} · {t(pending.direction==="DEPOSIT"?"Depositar":"Resgatar")} · {money(pending.amountMinor)}</strong>}<button className={common.primary} disabled={!visible||busy} onClick={()=>void confirm(pending)}><RefreshCw size={15}/>{t("Tentar novamente")}</button></section>}
  <div className={styles.workspace}>
   <section className={"panel "+common.panel}>
    <div className={common.heading}><div><h2>{t("As suas reservas")}</h2><p>{activeCount} / 30 · {t("Cofrinhos ativos")}</p></div><button className={common.primary} disabled={blocked||!active||!data||pockets.length>=30} onClick={newPocket}><Plus size={17}/>{t("Criar cofrinho")}</button></div>
    <label className={styles.check}><input type="checkbox" checked={showArchived} onChange={e=>setShowArchived(e.target.checked)}/>{t("Mostrar arquivados")}</label>
    {pocketDirectory.status==="error"?<p role="alert" className={common.note}>{t(pocketDirectory.error)}</p>:!data?<p className={styles.empty}>{t("A processar…")}</p>:!shown.length?<div className={styles.empty}><PiggyBank size={29}/><strong>{t("Ainda não tem cofrinhos.")}</strong><p>{t("Crie uma reserva para o seu próximo objetivo.")}</p></div>:<div className={styles.cards}>{shown.map(p=>{
      const Icon=icons[p.icon],progress=pocketProgress(p.savedMinor,p.targetMinor);
      return <button key={p.id} type="button" className={styles.pocketCard} disabled={blocked} aria-pressed={selectedId===p.id} onClick={()=>select(p)}>
       <div className={styles.cardTop}><span className={common.controlIcon}><Icon size={21}/></span><ChevronRight size={17}/></div>
       <strong className={styles.cardName}>{viewName(p)}</strong><strong className={styles.cardAmount}>{money(p.savedMinor)}</strong><small>{t("Meta")}: {money(p.targetMinor)}</small>
       <span className={styles.track} aria-hidden="true"><span style={{width:visible?progress+"%":"0%"}}/></span>
       <div className={styles.cardFoot}><span>{p.archived?t("Arquivado"):visible?Math.round(progress)+"%": "••••"}</span>{p.autoFrequency&&<CalendarClock size={15}/>}</div>
      </button>;})}</div>}
   </section>
   <div className={styles.stack}>
    {(creating||editing)&&visible?<section className={"panel "+common.panel}>
     <div className={common.heading}><div><h2>{t(creating?"Criar cofrinho":"Editar cofrinho")}</h2><p>{t("Personalize a sua reserva e defina uma meta.")}</p></div></div>
     <form onSubmit={configure} className={styles.form}>
      <label className={common.field}><span>{t("Nome do cofrinho")}</span><input className={styles.field} value={draft.name} maxLength={128} required disabled={busy} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
      <div className={styles.iconPicker} role="group" aria-label={t("Ícone do cofrinho")}>{POCKET_ICONS.map(key=>{const Icon=icons[key];return <button type="button" key={key} className={styles.iconChoice} aria-label={t(iconNames[key])} title={t(iconNames[key])} aria-pressed={draft.icon===key} disabled={busy} onClick={()=>setDraft({...draft,icon:key})}><Icon size={20}/></button>;})}</div>
      <label className={common.field}><span>{t("Meta em euros")}</span><input className={styles.field} inputMode="decimal" value={draft.target} required maxLength={10} disabled={busy} onChange={e=>setDraft({...draft,target:e.target.value})}/></label>
      {!creating&&registered&&<div className={styles.scheduleForm}><h3>{t("Aportes automáticos")}</h3><label className={common.field}><span>{t("Frequência")}</span><select className={styles.field} value={draft.frequency} disabled={busy} onChange={e=>setDraft({...draft,frequency:e.target.value as Frequency|""})}><option value="">{t("Desativado")}</option>{Object.entries(frequencies).map(([key,label])=><option key={key} value={key}>{t(label)}</option>)}</select></label>
       {draft.frequency&&<><label className={common.field}><span>{t("Montante do aporte (€)")}</span><input className={styles.field} value={draft.auto} inputMode="decimal" required maxLength={10} disabled={busy} onChange={e=>setDraft({...draft,auto:e.target.value})}/></label><label className={common.field}><span>{t("Próximo aporte (UTC)")}</span><input type="date" className={styles.field} value={draft.due} required disabled={busy} onChange={e=>setDraft({...draft,due:e.target.value})}/></label></>}
       <p className={common.note}>{t("Se não houver saldo, o aporte é ignorado e a próxima data é programada.")}</p>
      </div>}
      {!creating&&selected&&selected.version!==draft.version&&<button className={common.secondary} type="button" disabled={busy} onClick={()=>setDraft(fromPocket(selected))}>{t("Recarregar edição")}</button>}
      <div className={styles.actions}><button className={common.secondary} type="button" disabled={busy} onClick={()=>{setCreating(false);setEditing(false);setMessage("");}}>{t("Cancelar")}</button><button className={common.primary} disabled={blocked||!active||(!creating&&selected?.version!==draft.version)} type="submit"><Check size={16}/>{t(creating?"Criar cofrinho":"Guardar alterações")}</button></div>
     </form>
    </section>:selected?<section className={"panel "+common.panel}>
     <div className={common.heading}><div><h2>{viewName(selected)}</h2><p>{t(selected.archived?"Arquivado":"Meta de poupança")}</p></div><span className={common.controlIcon}>{(()=>{const Icon=icons[selected.icon];return <Icon size={21}/>})()}</span></div>
     <div className={styles.detailBalance}><span>{t("Saldo reservado")}</span><strong>{money(selected.savedMinor)}</strong><small>{t("Meta")}: {money(selected.targetMinor)}</small></div>
     {!selected.archived&&visible&&<><div className={styles.detailProgress}><div><span>{t("Progresso")}</span><strong>{Math.round(pocketProgress(selected.savedMinor,selected.targetMinor))}%</strong></div><span className={styles.track}><span style={{width:pocketProgress(selected.savedMinor,selected.targetMinor)+"%"}}/></span></div>
      <label className={common.field}><span>{t("Montante (€)")}</span><input className={styles.field} inputMode="decimal" value={amount} maxLength={10} disabled={blocked||!active} onChange={e=>setAmount(e.target.value)}/></label>
      <div className={styles.actions}><button className={common.primary} disabled={blocked||!active} onClick={()=>prepare("DEPOSIT")}><ArrowDownLeft size={17}/>{t("Depositar")}</button><button className={common.secondary} disabled={blocked||!active} onClick={()=>prepare("WITHDRAW")}><ArrowUpRight size={17}/>{t("Resgatar")}</button></div>
      {review&&review.id===selected.id&&<div className={styles.confirm}><strong>{t(review.direction==="DEPOSIT"?"Confirmar depósito":"Confirmar resgate")}</strong><strong>{money(review.amountMinor)}</strong><div className={styles.actions}><button className={common.secondary} disabled={busy} onClick={()=>setReview(null)}>{t("Cancelar")}</button><button className={common.primary} disabled={busy} onClick={()=>void confirm(review)}>{t("Confirmar")}</button></div></div>}
      <div className={styles.schedule}><div><CalendarClock size={20}/><span><strong>{t("Aportes automáticos")}</strong><small>{selected.autoFrequency?t(frequencies[selected.autoFrequency]):t("Desativado")}</small></span></div>
       {selected.autoFrequency&&selected.autoMinor&&selected.nextDue&&<><strong>{money(selected.autoMinor)}</strong><small>{t("Próximo aporte (UTC)")}: {date(selected.nextDue)}</small></>}
       {selected.lastResult&&<small>{t("Último aporte")}: {t(selected.lastResult==="COMPLETED"?"Concluído":selected.lastResult==="INSUFFICIENT_FUNDS"?"Saldo insuficiente.":"A conta está indisponível.")}{selected.lastRun?" · "+date(selected.lastRun):""}</small>}
       {!registered&&<p className={common.note}>{t("Os aportes automáticos estão disponíveis para clientes registados.")}</p>}
      </div>
      <div className={styles.actions}><button className={common.secondary} disabled={blocked||!active} onClick={()=>{setDraft(fromPocket(selected));setEditing(true);setMessage("");}}>{t("Editar cofrinho")}</button>{selected.savedMinor==="0"&&<button className={common.inlineButton} disabled={blocked} onClick={()=>setArchiveConfirm(true)}><Archive size={16}/>{t("Arquivar cofrinho")}</button>}</div>
      {archiveConfirm&&<div className={styles.confirm}><p>{t("Arquivar este cofrinho? Os movimentos serão preservados.")}</p><div className={styles.actions}><button className={common.secondary} onClick={()=>setArchiveConfirm(false)} disabled={busy}>{t("Cancelar")}</button><button className={common.primary} disabled={blocked} onClick={()=>void archive()}>{t("Arquivar cofrinho")}</button></div></div>}
     </>}
    </section>:<section className={"panel "+common.panel}><div className={styles.empty}><PiggyBank size={28}/><p>{t("Selecione um cofrinho para consultar os detalhes.")}</p></div></section>}
    {selected&&<section className={"panel "+common.panel}><div className={common.heading}><div><h2>{t("Histórico individual")}</h2><p>{t("Últimos 50 movimentos")}</p></div><button className={common.inlineButton} disabled={busy} onClick={()=>setHistoryRev(n=>n+1)} aria-label={t("Atualizar")}><RefreshCw size={17}/></button></div>
     {historyState==="error"?<p className={common.note} role="alert">{t(historyError)}</p>:historyState==="loading"?<p className={common.note}>{t("A processar…")}</p>:history?.pocketId===selected.id&&history.movements.length?<div className={styles.history}>{history.movements.map(m=>{const incoming=m.direction==="DEPOSIT",Icon=incoming?ArrowDownLeft:ArrowUpRight;return <div key={m.id}><span className={common.controlIcon}><Icon size={17}/></span><span><strong>{t(incoming?"Depósito no cofrinho":"Resgate do cofrinho")}</strong><small>{date(m.recordedAt)} · {t(m.source==="AUTO"?"Automático":"Manual")}</small></span><strong className={incoming?styles.positive:undefined}>{visible?(incoming?"+":"−")+money(m.amountMinor):"••••"}</strong></div>;})}</div>:<p className={common.note}>{t("Nenhum movimento registado.")}</p>}
    </section>}
   </div>
  </div>
  {message&&<p className={styles.feedback} role="status">{t(message)}</p>}
 </div>;
}
