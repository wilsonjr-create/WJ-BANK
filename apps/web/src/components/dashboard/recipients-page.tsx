"use client";
import {useEffect,useRef,useState,type FormEvent} from "react";
import {ArrowDownLeft,ArrowUpRight,Check,ChevronRight,Copy,Eye,EyeOff,LockKeyhole,Plus,RefreshCw,Search,ShieldCheck,Star,Trash2,Users,X} from "lucide-react";
import {useDashboard} from "./dashboard-shell";
import {useLocale} from "../../lib/i18n/provider";
import {describeError} from "../../lib/banking-client";
import {findRecipient,loadRecipientActivity,useRecipientDirectory} from "../../lib/recipient-client";
import {filterRecipients,normalizeRecipientQuery,validRecipientLabel,type Recipient,type RecipientLookup,type RecipientActivity} from "../../lib/recipient-model";
import {exactMinor,recentTransferReferences,transferRows} from "../../lib/banking-model";
import common from "./debit-cards-page.module.css";
import styles from "./recipients-page.module.css";

export function RecipientsPage(){
 const {t,eur,locale}=useLocale();
 const {snapshot,visible,toggleVisibility,openProfile,openTransfer,notify}=useDashboard();
 const scope=snapshot.identity.scopeId,registered=snapshot.identity.kind==="REGISTERED";
 const directory=useRecipientDirectory(scope,registered);
 const [query,setQuery]=useState("");
 const [found,setFound]=useState<RecipientLookup|null>(null);
 const [label,setLabel]=useState("");
 const [favorite,setFavorite]=useState(false);
 const [lookupBusy,setLookupBusy]=useState(false);
 const lookupLock=useRef(false);
 const [search,setSearch]=useState("");
 const [favoritesOnly,setFavoritesOnly]=useState(false);
 const [selectedId,setSelectedId]=useState<string|null>(null);
 const selected=directory.contacts.find(item=>item.id===selectedId);
 const [editLabel,setEditLabel]=useState("");
 const [editFavorite,setEditFavorite]=useState(false);
 const [editVersion,setEditVersion]=useState(0);
 const [deletePending,setDeletePending]=useState(false);
 const [activity,setActivity]=useState<RecipientActivity|null>(null);
 const [activityStatus,setActivityStatus]=useState<"loading"|"ready"|"error">("loading");
 const [activityError,setActivityError]=useState("");
 const [activityRevision,setActivityRevision]=useState(0);
 const [message,setMessage]=useState("");
 const actionLock=useRef(false);
 const activityGeneration=useRef(0);
 const recent=recentTransferReferences(transferRows(snapshot)).filter(ref=>ref!==snapshot.account?.publicRef&&!directory.contacts.some(item=>item.recipientRef===ref)).slice(0,5);
 const contacts=filterRecipients(directory.contacts,search,favoritesOnly,visible);
 const savedCount=directory.contacts.length,favoriteCount=directory.contacts.filter(item=>item.favorite).length;
 const activeCount=directory.contacts.filter(item=>item.available).length;
 const money=(value:string)=>visible?eur(exactMinor(value)):"••••";
 const date=new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeStyle:"short",timeZone:"UTC",calendar:"gregory"});
 const reference=(ref:string)=>visible?ref:"WJ-SIM-••••";
 const name=(item:Recipient)=>visible?item.label:t("Conta WJ");
 useEffect(()=>{
  const id=selectedId,generation=++activityGeneration.current;
  setActivity(null);setActivityError("");setActivityStatus("loading");
  if(!id||!registered)return;
  void loadRecipientActivity(scope,id).then(result=>{if(generation===activityGeneration.current){setActivity(result);setActivityStatus("ready");}}).catch(error=>{if(generation===activityGeneration.current){setActivityError(describeError(error));setActivityStatus("error");}});
  return ()=>{++activityGeneration.current;};
 },[scope,registered,selectedId,activityRevision]);
 function select(item:Recipient){
  if(!visible||directory.busy)return;
  setSelectedId(item.id);setEditLabel(item.label);setEditFavorite(item.favorite);setEditVersion(item.version);setDeletePending(false);setMessage("");
 }
 function prefill(value:string){if(!visible||lookupBusy)return;setQuery(value);setFound(null);setLabel("");setMessage("");}
 async function lookup(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(!visible||!registered||lookupLock.current)return;
  const key=normalizeRecipientQuery(query);
  if(!key){setMessage("Introduza um WJ ID ou uma referência WJ-SIM válida.");return;}
  lookupLock.current=true;setLookupBusy(true);setFound(null);setMessage("");
  try{const result=await findRecipient(scope,key);setFound(result);setLabel("");setFavorite(false);}
  catch(error){setMessage(describeError(error));notify(describeError(error));}
  finally{lookupLock.current=false;setLookupBusy(false);}
 }
 async function change(action:Parameters<typeof directory.change>[0],success:string){
  if(!visible||directory.busy||actionLock.current)return false;
  actionLock.current=true;setMessage("");
  try{await directory.change(action);notify(success);return true;}
  catch(error){setMessage(describeError(error));notify(describeError(error));return false;}
  finally{actionLock.current=false;}
 }
 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(!found||!visible)return;
  const value=label.trim();
  if(!validRecipientLabel(value)){setMessage("Introduza um nome de 1 a 64 caracteres válidos.");return;}
  if(await change({type:"create",recipientRef:found.recipientRef,label:value,favorite},"Destinatário guardado.")){setFound(null);setQuery("");setLabel("");setFavorite(false);}
 }
 async function update(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(!selected||!visible)return;
  const value=editLabel.trim();
  if(!validRecipientLabel(value)){setMessage("Introduza um nome de 1 a 64 caracteres válidos.");return;}
  if(editVersion!==selected.version){setMessage("O destinatário foi alterado. Atualize a lista antes de tentar novamente.");return;}
  if(await change({type:"update",id:selected.id,version:editVersion,label:value,favorite:editFavorite},"Destinatário atualizado.")){setSelectedId(null);setDeletePending(false);}
 }
 async function toggle(item:Recipient){
  if(await change({type:"update",id:item.id,version:item.version,label:item.label,favorite:!item.favorite},"Destinatário atualizado.")){if(selectedId===item.id)setSelectedId(null);}
 }
 async function remove(){
  if(!selected||!visible||!deletePending)return;
  if(await change({type:"delete",id:selected.id,version:editVersion},"Destinatário removido.")){setSelectedId(null);setDeletePending(false);setActivity(null);}
 }
 async function copy(value:string){if(!visible)return;try{await navigator.clipboard.writeText(value);notify("Copiado.");}catch{notify("Selecione o texto para o copiar manualmente.");}}
 if(!registered)return <div className={common.page} data-wj-recipients-page="true"><section className={"panel "+common.panel}><div className={common.heading}><h2>{t("Destinatários")}</h2><Users size={22}/></div><div className={styles.empty}><ShieldCheck size={30}/><strong>{t("Sessão demo isolada")}</strong><p>{t("A gestão de destinatários está disponível para clientes registados.")}</p><button className={common.primary} onClick={()=>openProfile()}>{t("Aceder a uma conta registada")}<ArrowUpRight size={16}/></button></div></section></div>;
 return <div className={common.page} data-wj-recipients-page="true">
  <section className={"panel "+common.panel} aria-labelledby="recipients-header">
   <div className={common.heading}><div><h2 id="recipients-header">{t("Os seus destinatários")}</h2><p>{t("Agenda privada de contas WJ · guardada na sua conta")}</p></div><button className={common.inlineButton} onClick={toggleVisibility} aria-label={t(visible?"Ocultar valores":"Mostrar valores")}>{visible?<Eye size={19}/>:<EyeOff size={19}/>}</button></div>
   <div className={styles.summary}>
    <div><Users size={19}/><span>{t("Contactos guardados")}</span><strong>{directory.status==="ready"?savedCount:"—"}</strong><small>{t("Até 100 destinatários")}</small></div>
    <div><Star size={19}/><span>{t("Favoritos")}</span><strong>{directory.status==="ready"?favoriteCount:"—"}</strong></div>
    <div><ShieldCheck size={19}/><span>{t("Contas disponíveis")}</span><strong>{directory.status==="ready"?activeCount:"—"}</strong></div>
   </div>
  </section>
  <div className={styles.workspace}>
   <div className={styles.stack}>
    <section className={"panel "+common.panel} aria-labelledby="recipient-search">
     <div className={common.heading}><div><h2 id="recipient-search">{t("Adicionar destinatário")}</h2><p>{t("Pesquisa exata por WJ ID ou referência WJ-SIM.")}</p></div><Users size={20}/></div>
     {visible?<form onSubmit={lookup} className={styles.lookupForm}>
      <label className={common.field}><span>{t("WJ ID ou referência")}</span><span className={common.inputWrap}><input value={query} onChange={e=>prefill(e.target.value)} required disabled={lookupBusy||directory.busy} maxLength={64} autoComplete="off" spellCheck={false} dir="ltr" placeholder="WJ-0000-0000-0000"/><Search size={17}/></span></label>
      <button type="submit" className={common.primary} disabled={lookupBusy||directory.busy}>{lookupBusy?<RefreshCw size={16} className={styles.spinning}/>:<Search size={16}/>} {t(lookupBusy?"A processar…":"Pesquisar utilizador")}</button>
     </form>:<div className={styles.empty}><LockKeyhole size={23}/>{t("Valores ocultos")}</div>}
     {visible&&found&&<div className={styles.found}><div className={styles.resultLine}><span className={common.controlIcon}><Check size={19}/></span><div><strong>{t("Conta WJ disponível")}</strong><small dir="ltr">{found.recipientRef}</small></div><button className={common.inlineButton} aria-label={t("Copiar referência")} onClick={()=>void copy(found.recipientRef)}><Copy size={16}/></button></div>
      {directory.contacts.some(item=>item.recipientRef===found.recipientRef)?<p className={common.note}>{t("Este destinatário já está guardado.")}</p>:<form className={styles.editForm} onSubmit={save}>
       <label className={common.field}><span>{t("Nome personalizado")}</span><span className={common.inputWrap}><input required maxLength={128} value={label} onChange={e=>setLabel(e.target.value)} disabled={directory.busy} placeholder={t("Nome personalizado")}/></span></label>
       <label className={styles.check}><input type="checkbox" checked={favorite} onChange={e=>setFavorite(e.target.checked)} disabled={directory.busy}/>{t("Adicionar aos favoritos")}</label>
       <button type="submit" className={common.primary} disabled={directory.busy}><Plus size={16}/>{t("Guardar destinatário")}</button>
      </form>}
     </div>}
     <p className={common.note}>{t("Só é mostrada a referência de uma conta registada e ativa. Nenhum dado pessoal ou saldo é revelado.")}</p>
     {recent.length>0&&visible&&<div className={styles.recent}><strong>{t("Referências recentes não guardadas")}</strong>{recent.map(ref=><button key={ref} className={styles.recentButton} disabled={lookupBusy} onClick={()=>prefill(ref)}><span dir="ltr">WJ-SIM-•••• {ref.slice(-4)}</span><ChevronRight size={15}/></button>)}</div>}
    </section>
    <section className={"panel "+common.panel} aria-labelledby="recipient-list">
     <div className={common.heading}><div><h2 id="recipient-list">{t("Contactos guardados")}</h2><p>{t("Disponibilidade verificada ao atualizar")}</p></div><button className={common.inlineButton} disabled={directory.busy||directory.status==="loading"} onClick={()=>void directory.refresh()}><RefreshCw size={16}/>{t("Atualizar")}</button></div>
     <div className={styles.filters}><div className={styles.segment} role="group" aria-label={t("Filtrar destinatários")}><button aria-pressed={!favoritesOnly} onClick={()=>setFavoritesOnly(false)}>{t("Todos")}</button><button aria-pressed={favoritesOnly} onClick={()=>setFavoritesOnly(true)}>{t("Favoritos")}</button></div>
      {visible&&<div className={styles.search}><Search size={16}/><input value={search} onChange={e=>setSearch(e.target.value)} aria-label={t("Pesquisar contactos")} placeholder={t("Pesquisar contactos")}/></div>}
     </div>
     {directory.status==="loading"?<p className={common.note}>{t("A processar…")}</p>:directory.status==="error"?<p role="alert" className={styles.feedback}>{t(directory.error)}</p>:contacts.length?<div className={styles.list}>{contacts.map(item=><div className={styles.contactRow} key={item.id} data-selected={item.id===selectedId}>
      <button type="button" className={styles.contactSelect} disabled={!visible||directory.busy} onClick={()=>select(item)} aria-pressed={item.id===selectedId}><span className={styles.avatar}>{visible?Array.from(item.label)[0]?.toLocaleUpperCase():"WJ"}</span><span className={styles.contactText}><strong>{name(item)}</strong><small dir="ltr">{visible?"WJ-SIM-•••• "+item.recipientRef.slice(-4):"WJ-SIM-••••"}</small></span><span className={styles.status} data-available={item.available}>{t(item.available?"Disponível":"Indisponível")}</span></button>
      <button className={styles.star} type="button" disabled={!visible||directory.busy} aria-pressed={item.favorite} aria-label={t(item.favorite?"Remover dos favoritos":"Adicionar aos favoritos")} onClick={()=>void toggle(item)}><Star size={17} fill={item.favorite?"currentColor":"none"}/></button>
     </div>)}</div>:<div className={styles.empty}><Users size={25}/><p>{t(savedCount?"Nenhum contacto corresponde à pesquisa.":"Ainda não tem destinatários guardados.")}</p></div>}
    </section>
   </div>
   <div className={styles.stack}>
    <section className={"panel "+common.panel} aria-labelledby="recipient-details">
     <div className={common.heading}><div><h2 id="recipient-details">{t("Dados do destinatário")}</h2><p>{t("Dados privados do seu contacto")}</p></div><ShieldCheck size={20}/></div>
     {selected?<><div className={styles.detailHeading}><span className={styles.avatarLarge}>{visible?Array.from(selected.label)[0]?.toLocaleUpperCase():"WJ"}</span><div><strong>{name(selected)}</strong><small>{t(selected.available?"Conta WJ disponível":"Conta WJ indisponível")}</small></div></div>
      <div className={styles.reference}><strong dir="ltr">{reference(selected.recipientRef)}</strong>{visible&&<button className={common.inlineButton} onClick={()=>void copy(selected.recipientRef)} aria-label={t("Copiar referência")}><Copy size={16}/></button>}</div>
      {visible&&<><button className={common.primary} disabled={!selected.available||snapshot.account?.status!=="ACTIVE"||directory.busy} onClick={()=>openTransfer(selected.recipientRef)}><ArrowUpRight size={17}/>{t("Nova transferência")}</button>
       <form className={styles.editForm} onSubmit={update}>
        <label className={common.field}><span>{t("Nome personalizado")}</span><span className={common.inputWrap}><input value={editLabel} required maxLength={128} disabled={directory.busy} onChange={e=>setEditLabel(e.target.value)}/></span></label>
        <label className={styles.check}><input type="checkbox" checked={editFavorite} disabled={directory.busy} onChange={e=>setEditFavorite(e.target.checked)}/>{t("Adicionar aos favoritos")}</label>
        {editVersion!==selected.version&&<button type="button" className={common.secondary} onClick={()=>select(selected)}>{t("Recarregar edição")}</button>}
        <button type="submit" className={common.secondary} disabled={directory.busy||editVersion!==selected.version}>{t("Guardar alterações")}</button>
       </form>
       {deletePending?<div className={styles.confirm}><p>{t("Remover este contacto? O histórico de transferências será preservado.")}</p><div><button className={common.secondary} onClick={()=>setDeletePending(false)}>{t("Cancelar")}</button><button className={common.primary} disabled={directory.busy||editVersion!==selected.version} onClick={()=>void remove()}>{t("Remover destinatário")}</button></div></div>:<button className={common.inlineButton} disabled={directory.busy} onClick={()=>setDeletePending(true)}><Trash2 size={16}/>{t("Remover destinatário")}</button>}
      </>}
     </>:<div className={styles.empty}><Users size={26}/><p>{t("Selecione um destinatário para consultar ou editar os seus dados.")}</p></div>}
    </section>
    <section className={"panel "+common.panel} aria-labelledby="recipient-activity">
     <div className={common.heading}><div><h2 id="recipient-activity">{t("Histórico individual")}</h2><p>{t("Totais de todas as transferências entre estas contas.")}</p></div>{selected&&<button className={common.inlineButton} disabled={activityStatus==="loading"} onClick={()=>setActivityRevision(v=>v+1)}><RefreshCw size={16}/>{t("Atualizar")}</button>}</div>
     {!selected?<p className={common.note}>{t("Selecione um destinatário para consultar ou editar os seus dados.")}</p>:activityStatus==="loading"?<p className={common.note}>{t("A processar…")}</p>:activityStatus==="error"?<p className={styles.feedback} role="alert">{t(activityError)}</p>:activity&&activity.contactId===selected.id?<><div className={styles.totals}><div><span><ArrowUpRight size={15}/>{t("Total enviado")}</span><strong>{money(activity.sentMinor)}</strong></div><div><span><ArrowDownLeft size={15}/>{t("Total recebido")}</span><strong className={styles.incoming}>{money(activity.receivedMinor)}</strong></div></div>
      <p className={common.note}>{activity.totalCount} {t(activity.totalCount===1?"movimento":"movimentos")} · {t("Últimas 50 transferências")}</p>
      {activity.movements.length?<div className={styles.activity}>{activity.movements.map(row=>{const amount=exactMinor(row.amountMinor);return <div key={row.transferId}><span className={common.controlIcon}>{amount>0?<ArrowDownLeft size={16}/>:<ArrowUpRight size={16}/>}</span><div><strong>{t(amount>0?"Transferência recebida":"Transferência enviada")}</strong><small>{date.format(new Date(row.recordedAt))} UTC</small></div><strong className={amount>0?styles.incoming:undefined}>{visible?(amount>0?"+":"−")+eur(Math.abs(amount)):"••••"}</strong></div>;})}</div>:<p className={common.note}>{t("Nenhuma transferência registada.")}</p>}
     </>:null}
    </section>
   </div>
  </div>
  {message&&<p className={styles.feedback} role="status">{t(message)}</p>}
 </div>;
}
