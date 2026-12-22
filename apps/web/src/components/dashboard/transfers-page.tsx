"use client";
import {useEffect,useRef,useState,type FormEvent} from "react";
import Link from "next/link";
import {ArrowDownLeft,ArrowLeftRight,ArrowUpRight,Check,ChevronRight,Copy,Download,Eye,EyeOff,LockKeyhole,ReceiptText,RefreshCw,Search,ShieldCheck,Star,Wallet,X} from "lucide-react";
import {useDashboard} from "./dashboard-shell";
import {useLocale} from "../../lib/i18n/provider";
import {BankingError,describeError} from "../../lib/banking-client";
import {exactMinor,transferDraftError,definitiveTransferRejection,transferRows,filterTransferRows,summarizeTransfers,recentTransferReferences,transferReceiptText,MAX_TRANSFER_MINOR,type PendingTransfer,type TransferDraft,type TransferReceipt,type TransferDirection,type TransferPeriod,type TransferRow} from "../../lib/banking-model";
import {parseEuroCents} from "../../lib/account-tools-model";
import {accountActivityCsv,euroDecimal} from "../../lib/account-page-model";
import {useRecipientDirectory} from "../../lib/recipient-client";
import {pendingTransfers} from "../../lib/transfer-pending";
import common from "./debit-cards-page.module.css";
import styles from "./transfers-page.module.css";

const receiptRow=(receipt:TransferReceipt)=>({transferId:receipt.transferId,counterpartRef:receipt.recipientRef,recordedAt:receipt.recordedAt,amount:-exactMinor(receipt.amountMinor)});
const presetAmounts=[2500,5000,10000,25000];
const periodOptions=["all",7,30,90] as const;
const directionOptions=[{value:"all",label:"Todas"},{value:"sent",label:"Enviadas"},{value:"received",label:"Recebidas"}] as const;

export function TransfersPage(){
 const {t,eur,locale}=useLocale();
 const {snapshot,visible,toggleVisibility,openProfile,notify,refreshSnapshot,executeTransfer,transferSelection,consumeTransferSelection}=useDashboard();
 const scope=snapshot.identity.scopeId,account=snapshot.account;
 const registered=snapshot.identity.kind==="REGISTERED";
 const directory=useRecipientDirectory(scope,registered);
 const eligible=registered&&account?.status==="ACTIVE";
 const balance=account?exactMinor(account.balanceMinor):0;
 const [pending,setPending]=useState<PendingTransfer|null>(()=>pendingTransfers.read(scope));
 const [recipient,setRecipient]=useState(()=>pendingTransfers.read(scope)?.recipientRef??"");
 const [amount,setAmount]=useState(()=>{const saved=pendingTransfers.read(scope);return saved?euroDecimal(exactMinor(saved.amountMinor)):"";});
 const [review,setReview]=useState<TransferDraft|null>(null);
 const [receipt,setReceipt]=useState<TransferReceipt|null>(null);
 const [message,setMessage]=useState("");
 const [busy,setBusy]=useState(false);
 const [refreshing,setRefreshing]=useState(false);
 const [direction,setDirection]=useState<TransferDirection>("all");
 const [period,setPeriod]=useState<TransferPeriod>("all");
 const [query,setQuery]=useState("");
 const [selected,setSelected]=useState<string|null>(null);
 const inputRef=useRef<HTMLInputElement>(null);
 const topRef=useRef<HTMLElement>(null);
 const refreshLock=useRef(false);
 const amountMinor=parseEuroCents(amount);
 const normalized=recipient.trim().toUpperCase();
 const rows=transferRows(snapshot),summary=summarizeTransfers(rows);
 const recent=recentTransferReferences(rows).filter(value=>value!==account?.publicRef);
 const refs=[...new Set([...directory.contacts.filter(item=>item.available).map(item=>item.recipientRef),...recent])].slice(0,12);
 const filtered=filterTransferRows(rows,snapshot.capturedAt,direction,period,query,visible);
 const detail=filtered.find(row=>row.journalId===selected);
 const money=(minor:number)=>visible?eur(minor):"••••";
 const timeFormat=new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeStyle:"short",timeZone:"UTC",calendar:"gregory"});
 const date=(value:string)=>timeFormat.format(new Date(value))+" UTC";
 const displayReference=(value:string)=>visible?value:"WJ-SIM-••••";
 const pendingOrReview=pending??review;
 const majorStep=receipt?3:pendingOrReview?2:1;
 const freshProblem=review?transferDraftError(snapshot,review.recipientRef,exactMinor(review.amountMinor)):"";

 useEffect(()=>{
  if(!transferSelection)return;
  if(!pending&&!receipt&&!busy&&eligible&&visible){
   if(transferSelection.reference){setRecipient(transferSelection.reference);setReview(null);setMessage("");}
   inputRef.current?.focus();
  }
  consumeTransferSelection(transferSelection.sequence);
 },[transferSelection,consumeTransferSelection,pending,receipt,busy,eligible,visible]);

 function clearForm(){
  if(pending||busy)return;
  setReceipt(null);setReview(null);setRecipient("");setAmount("");setMessage("");
 }
 function choose(ref:string){
  if(!visible||!eligible||pending||busy||receipt)return;
  const existing=pendingTransfers.read(scope);
  if(existing){setPending(existing);setReview(null);setMessage("Operação pendente de confirmação. A repetição utiliza a mesma chave e não duplica o débito.");return;}
  setRecipient(ref);setReview(null);setMessage("");topRef.current?.scrollIntoView({block:"nearest"});inputRef.current?.focus();
 }
 async function toggleFavorite(ref:string){
  const contact=directory.contacts.find(item=>item.recipientRef===ref);
  if(!visible||!contact||directory.busy)return;
  try{await directory.change({type:"update",id:contact.id,version:contact.version,label:contact.label,favorite:!contact.favorite});notify("Destinatário atualizado.");}
  catch(error){notify(describeError(error));}
 }
 async function copy(value:string){
  if(!visible)return;
  try{await navigator.clipboard.writeText(value);notify("Copiado.");}
  catch{notify("Selecione o texto para o copiar manualmente.");}
 }
 function download(content:string,filename:string,type:string){
  if(!visible)return;
  let link:HTMLAnchorElement|undefined,url:string|undefined;
  try{url=URL.createObjectURL(new Blob([content],{type}));link=document.createElement("a");link.href=url;link.download=filename;document.body.appendChild(link);link.click();}
  catch{notify("Não foi possível exportar os movimentos.");}
  finally{link?.remove();if(url){const objectUrl=url;window.setTimeout(()=>URL.revokeObjectURL(objectUrl),1000);}}
 }
 function exportHistory(){
  if(!visible||!filtered.length)return;
  download(accountActivityCsv(filtered),"WJ-SIM-transfers-"+new Date(snapshot.capturedAt).toISOString().slice(0,10)+".csv","text/csv;charset=utf-8");
 }
 function saveReceipt(row:Pick<TransferRow,"transferId"|"counterpartRef"|"recordedAt"|"amount">){
  if(!visible)return;
  download(transferReceiptText(row),"WJ-SIM-receipt-"+row.transferId+".txt","text/plain;charset=utf-8");
 }
 async function refresh(){
  if(refreshLock.current||busy)return;
  refreshLock.current=true;setRefreshing(true);
  try{const result=await refreshSnapshot();if(result?.identity.scopeId===scope)notify("Dados atualizados.");}
  finally{refreshLock.current=false;setRefreshing(false);}
 }
 function prepare(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(!visible||busy||pending||receipt)return;
  const existing=pendingTransfers.read(scope);
  if(existing){setPending(existing);setReview(null);setMessage("Operação pendente de confirmação. A repetição utiliza a mesma chave e não duplica o débito.");return;}
  const problem=transferDraftError(snapshot,normalized,amountMinor);
  if(problem||amountMinor===null){setMessage(problem||"Verifique a referência e o montante.");return;}
  setMessage("");setReview({recipientRef:normalized,amountMinor:String(amountMinor)});
 }
 async function confirm(){
  if(!visible||busy||receipt||!registered)return;
  if(!pendingTransfers.claim(scope)){setMessage("Operação em processamento. Aguarde o resultado.");return;}
  let operation:PendingTransfer|null=null;
  try{
   const existing=pendingTransfers.read(scope);
   if(existing&&(!pending||existing.key!==pending.key||existing.amountMinor!==pending.amountMinor||existing.recipientRef!==pending.recipientRef)){
    setPending(existing);setReview(null);setMessage("Operação pendente de confirmação. A repetição utiliza a mesma chave e não duplica o débito.");return;
   }
   if(pending)operation=pending;
   else{
    if(!review)return;
    const problem=transferDraftError(snapshot,review.recipientRef,exactMinor(review.amountMinor));
    if(problem){setMessage(problem);return;}
    operation={...review,key:crypto.randomUUID()};
   }
   if(!pendingTransfers.save(scope,operation)){setMessage("Não foi possível confirmar a operação. Consulte o extrato ou tente novamente.");return;}
   setPending(operation);setBusy(true);setMessage("");
   const response=await executeTransfer(operation);
   pendingTransfers.clear(scope,operation);
   setPending(null);setReview(null);setReceipt(response);setMessage(response.replayed?"Operação já confirmada anteriormente.":"Transferência confirmada.");
  }catch(error){
   if(operation&&error instanceof BankingError&&definitiveTransferRejection(error.status,error.code)){
    pendingTransfers.clear(scope,operation);setPending(null);setReview(null);setRecipient(operation.recipientRef);setAmount(euroDecimal(exactMinor(operation.amountMinor)));setMessage(describeError(error));
   }else{
    setMessage(operation?"Resultado não confirmado. Repita apenas esta mesma operação.":describeError(error));
   }
  }finally{pendingTransfers.release(scope);setBusy(false);}
 }
 return <div className={common.page} data-wj-transfer-page="true">
  <div className={styles.workspace}>
   <section className={"panel "+common.panel} ref={topRef} aria-labelledby="transfer-title">
    <div className={common.heading}><div><h2 id="transfer-title">{t("Nova transferência")}</h2><p>{t("Entre contas WJ registadas · EUR fictícios · sem transferência externa.")}</p></div><ArrowUpRight size={22} strokeWidth={1.7}/></div>
    <ol className={styles.steps} aria-label={t("Etapas da transferência")}>{["Destinatário e montante","Revisão","Comprovativo"].map((label,index)=><li key={label} data-current={majorStep===index+1} data-done={majorStep>index+1} aria-current={majorStep===index+1?"step":undefined}><span>{majorStep>index+1?<Check size={13}/>:index+1}</span><strong>{t(label)}</strong></li>)}</ol>
    {!visible?<div className={styles.emptyState}><LockKeyhole size={25}/><strong>{t("Valores ocultos")}</strong><button className={common.secondary} onClick={toggleVisibility}>{t("Mostrar valores")}</button></div>:
     receipt?<div className={styles.resultCard}>
      <div className={styles.resultMark}><Check size={25} strokeWidth={1.9}/></div><h3>{t("Transferência concluída")}</h3><strong className={styles.amountHero}>{money(exactMinor(receipt.amountMinor))}</strong>
      <p className={common.note}>{t("Comprovativo de simulação")}</p>
      <dl className={styles.detailList}><div><dt>{t("Referência do destinatário")}</dt><dd dir="ltr">{receipt.recipientRef}</dd></div><div><dt>{t("Data")}</dt><dd>{date(receipt.recordedAt)}</dd></div><div><dt>{t("Identificador de transferência")}</dt><dd dir="ltr">{receipt.transferId}</dd></div></dl>
      <div className={styles.actions}><button className={common.primary} onClick={()=>saveReceipt(receiptRow(receipt))}><Download size={17}/>{t("Descarregar comprovativo")}</button><button className={common.secondary} onClick={()=>void copy(receipt.transferId)}><Copy size={16}/>{t("Copiar identificador")}</button></div>
      <button className={common.inlineButton} onClick={clearForm}><ArrowUpRight size={15}/>{t("Nova transferência")}</button>
     </div>:
     pendingOrReview?<div className={styles.review} aria-live="polite">
      {pending&&<div className={styles.pendingBox}><ShieldCheck size={20}/><div><strong>{t("Operação pendente de confirmação")}</strong><p>{t("Operação pendente de confirmação. A repetição utiliza a mesma chave e não duplica o débito.")}</p></div></div>}
      <div className={styles.reviewAmount}><span>{t("Total a transferir")}</span><strong className={styles.amountHero}>{money(exactMinor(pendingOrReview.amountMinor))}</strong></div>
      <dl className={styles.detailList}><div><dt>{t("Conta de origem")}</dt><dd>{t("Conta WJ")} · {account?"•••• "+account.publicRef.slice(-4):"—"}</dd></div><div><dt>{t("Referência do destinatário")}</dt><dd dir="ltr">{pendingOrReview.recipientRef}</dd></div><div><dt>{t("Moeda")}</dt><dd>EUR</dd></div>{!pending&&!freshProblem&&<div><dt>{t("Saldo estimado após transferência")}</dt><dd>{money(balance-exactMinor(pendingOrReview.amountMinor))}</dd></div>}</dl>
      <p className={common.note}>{t(pending?"Confirme apenas esta operação até obter o resultado do servidor.":"Verifique a referência. A disponibilidade do destinatário é validada na confirmação.")}</p>
      {!!freshProblem&&!pending&&<p role="alert" className={styles.feedback}>{t(freshProblem)}</p>}
      <div className={styles.actions}><button className={common.primary} disabled={busy||(!pending&&!!freshProblem)||!registered} aria-busy={busy} onClick={()=>void confirm()}>{busy?<RefreshCw size={16} className={styles.spinning}/>:<LockKeyhole size={16}/>} {t(busy?"A processar…":pending?"Confirmar novamente":"Confirmar transferência")}</button>{!pending&&!busy&&<button className={common.secondary} onClick={()=>{setReview(null);setMessage("");}}>{t("Editar transferência")}</button>}</div>
     </div>:
     !eligible?<div className={styles.emptyState}><ShieldCheck size={30} strokeWidth={1.5}/><strong>{t(registered?"Transferências indisponíveis":"Sessão demo isolada")}</strong><p>{t(!registered?"A demo não envia nem recebe transferências de clientes registados.":account?"A conta não está ativa.":"Abra a sua conta primeiro.")}</p><button className={common.primary} onClick={()=>openProfile()}>{t(registered?"Gerir conta":"Aceder a uma conta registada")}<ArrowUpRight size={16}/></button></div>:
     <form className={styles.form} onSubmit={prepare}>
      <div className={styles.fromAccount}><span className={common.controlIcon}><Wallet size={20} strokeWidth={1.65}/></span><span><small>{t("Conta de origem")}</small><strong>{t("Conta corrente")} · EUR</strong></span><small dir="ltr">•••• {account?.publicRef.slice(-4)}</small></div>
      <label className={common.field}><span>{t("Referência do destinatário")}</span><span className={common.inputWrap}><input ref={inputRef} required autoComplete="off" spellCheck={false} maxLength={43} dir="ltr" placeholder="WJ-SIM-…" value={recipient} onChange={event=>{setRecipient(event.target.value);setMessage("");}}/><Search size={17}/></span></label>
      <p className={common.note}>{t("Introduza uma referência WJ-SIM. Pesquisa por nome indisponível.")}</p>
      <label className={common.field}><span>{t("Montante")}</span><span className={common.inputWrap+" "+styles.moneyInput}><input required inputMode="decimal" maxLength={12} value={amount} placeholder="0,00" onChange={event=>{setAmount(event.target.value);setMessage("");}}/><span>EUR</span></span></label>
      <div className={styles.presets} role="group" aria-label={t("Montantes rápidos")}>{presetAmounts.map(cents=><button type="button" key={cents} disabled={cents>balance} aria-pressed={amountMinor===cents} onClick={()=>{setAmount(euroDecimal(cents));setMessage("");}}>{eur(cents)}</button>)}<button type="button" disabled={balance<=0} onClick={()=>{setAmount(euroDecimal(Math.min(MAX_TRANSFER_MINOR,balance)));setMessage("");}}>{t("Máximo")}</button></div>
      <button className={common.primary} type="submit">{t("Rever transferência")}<ChevronRight size={17}/></button>
     </form>}
    {message&&<p className={styles.feedback} role="status">{t(message)}</p>}
   </section>
   <div className={styles.stack}>
    <section className={"panel "+common.panel} aria-labelledby="transfer-balance">
     <div className={common.heading}><div><h2 id="transfer-balance">{t("Saldo disponível")}</h2><p>{t("Conta em euros · simulação")}</p></div><button className={common.inlineButton} aria-label={t(visible?"Ocultar valores":"Mostrar valores")} onClick={toggleVisibility}>{visible?<Eye size={18}/>:<EyeOff size={18}/>}</button></div>
     <strong className={styles.amountHero}>{account?money(balance):"—"}</strong>
     <div className={styles.accountMeta}><span data-active={eligible?"true":"false"}/><span>{t(account?account.status==="ACTIVE"?"Ativa":account.status:"Conta não aberta")}</span><span>EUR</span></div>
     <div className={styles.actions}><button className={common.secondary} disabled={refreshing||busy} onClick={()=>void refresh()}><RefreshCw size={16} className={refreshing?styles.spinning:undefined}/>{t("Atualizar")}</button><Link href="/dashboard/account" className={common.inlineButton}>{t("Gerir conta")}<ArrowUpRight size={14}/></Link></div>
    </section>
    <section className={"panel "+common.panel} aria-labelledby="receive-title">
     <div className={common.heading}><div><h2 id="receive-title">{t("Receber transferência")}</h2><p>{t("Referência WJ-SIM · não é um IBAN real")}</p></div><ArrowDownLeft size={20}/></div>
     {eligible&&account?<div className={styles.receiveRef}><strong dir="ltr">{displayReference(account.publicRef)}</strong>{visible&&<button className={common.inlineButton} onClick={()=>void copy(account.publicRef)} aria-label={t("Copiar referência")}><Copy size={17}/></button>}</div>:<p className={common.note}>{t(registered?(account?"A conta não está ativa.":"Abra a sua conta primeiro."):"A demo não envia nem recebe transferências de clientes registados.")}</p>}
     {eligible&&visible&&<button className={common.inlineButton} onClick={()=>openProfile("receive")}>{t("Dados da conta")}<ArrowUpRight size={14}/></button>}
    </section>
    <section className={"panel "+common.panel} aria-labelledby="destinations-title">
     <div className={common.heading}><div><h2 id="destinations-title">{t("Destinatários recentes")}</h2><p>{t("Contactos guardados e referências recentes")}</p></div><Star size={20} strokeWidth={1.65}/></div>
     {directory.status==="error"&&registered&&<p className={common.note}>{t(directory.error)}</p>}
     {refs.length?<div className={styles.recipientList}>{refs.map(ref=>{const saved=directory.contacts.find(item=>item.recipientRef===ref);return <div key={ref} className={styles.recipientRow}><button className={styles.recipientSelect} type="button" onClick={()=>choose(ref)} disabled={!eligible||!visible||!!pending||!!receipt||busy||saved?.available===false}><span className={common.controlIcon}>WJ</span><span><strong>{visible&&saved?saved.label:t("Conta WJ")}</strong><small dir="ltr">{visible?"WJ-SIM-•••• "+ref.slice(-4):"WJ-SIM-••••"}</small></span><ChevronRight size={15}/></button>{saved&&<button type="button" className={styles.star} aria-label={t(saved.favorite?"Remover dos favoritos":"Adicionar aos favoritos")} aria-pressed={saved.favorite} disabled={!visible||directory.busy} onClick={()=>void toggleFavorite(ref)}><Star size={16} fill={saved.favorite?"currentColor":"none"}/></button>}</div>;})}</div>:<p className={common.note}>{t("Ainda não tem destinatários nos movimentos registados.")}</p>}
     <Link href="/dashboard/recipients" className={common.inlineButton}>{t("Destinatários")}<ArrowUpRight size={14}/></Link>
    </section>
   </div>
  </div>
  <section className={"panel "+common.panel} aria-labelledby="transfer-history">
   <div className={common.heading}><div><h2 id="transfer-history">{t("Histórico de transferências")}</h2><p>{t("Transferências confirmadas no extrato disponível (até 50 movimentos).")}</p></div><button className={common.inlineButton} disabled={!visible||!filtered.length} onClick={exportHistory}><Download size={16}/>{t("Exportar CSV")}</button></div>
   <div className={styles.historySummary}><div><span><ArrowUpRight size={16}/>{t("Total enviado")}</span><strong>{money(summary.sent)}</strong><small>{summary.sentCount} {t(summary.sentCount===1?"movimento":"movimentos")}</small></div><div><span><ArrowDownLeft size={16}/>{t("Total recebido")}</span><strong className={styles.incoming}>{money(summary.received)}</strong><small>{summary.receivedCount} {t(summary.receivedCount===1?"movimento":"movimentos")}</small></div></div>
   <div className={styles.toolbar}>
    <div className={styles.segment} role="group" aria-label={t("Direção da transferência")}>{directionOptions.map(item=><button type="button" aria-pressed={direction===item.value} key={item.value} onClick={()=>{setDirection(item.value);setSelected(null);}}>{t(item.label)}</button>)}</div>
    <label className={common.field}><span className={styles.srOnly}>{t("Período")}</span><select value={period} onChange={event=>{setPeriod(event.target.value==="all"?"all":Number(event.target.value) as TransferPeriod);setSelected(null);}}>{periodOptions.map(value=><option key={value} value={value}>{value==="all"?t("Todo o histórico disponível"):value+" "+t("dias")}</option>)}</select></label>
    {visible&&<div className={styles.search}><Search size={17}/><input type="search" placeholder={t("Pesquisar referência ou identificador")} aria-label={t("Pesquisar referência ou identificador")} value={query} onChange={event=>{setQuery(event.target.value);setSelected(null);}}/>{query&&<button className={common.inlineButton} aria-label={t("Limpar pesquisa")} onClick={()=>setQuery("")}><X size={16}/></button>}</div>}
   </div>
   <p className={common.note} role="status">{filtered.length} {t(filtered.length===1?"movimento":"movimentos")}</p>
   {filtered.length?<div className={styles.historyList}><div className={styles.historyHead}><span>{t("Data")}</span><span>{t("Contraparte")}</span><span>{t("Montante")}</span><span>{t("Detalhes")}</span></div>
    {filtered.map(row=><button type="button" className={styles.historyRow} key={row.journalId} aria-expanded={selected===row.journalId} onClick={()=>setSelected(current=>current===row.journalId?null:row.journalId)}><div><span>{date(row.recordedAt)}</span><small>{t(row.amount<0?"Transferência enviada":"Transferência recebida")}</small></div><div className={styles.historyCounterparty}><span className={common.controlIcon}>{row.amount<0?<ArrowUpRight size={18}/>:<ArrowDownLeft size={18}/>}</span><div><strong>{t("Conta WJ")}</strong><small dir="ltr">{visible?"WJ-SIM-•••• "+row.counterpartRef.slice(-4):"WJ-SIM-••••"}</small></div></div><strong className={row.amount>0?styles.incoming:undefined}>{visible?(row.amount>0?"+":"−")+eur(Math.abs(row.amount)):"••••"}</strong><span className={styles.rowEnd}><ChevronRight size={16}/></span></button>)}
   </div>:<div className={styles.emptyHistory}><ArrowLeftRight size={25} strokeWidth={1.5}/><p>{t(rows.length?"Nenhum movimento corresponde à pesquisa.":"Nenhuma transferência registada.")}</p></div>}
   {detail&&<div className={styles.detailPanel}>
    <div className={common.heading}><div><h2>{t("Comprovativo de simulação")}</h2><p>{t(detail.amount<0?"Transferência enviada":"Transferência recebida")}</p></div><button className={common.inlineButton} onClick={()=>setSelected(null)} aria-label={t("Fechar")}><X size={18}/></button></div>
    <strong className={styles.amountHero}>{money(Math.abs(detail.amount))}</strong>
    <dl className={styles.detailList}><div><dt>{t("Data")}</dt><dd>{date(detail.recordedAt)}</dd></div><div><dt>{t("Contraparte")}</dt><dd dir="ltr">{displayReference(detail.counterpartRef)}</dd></div><div><dt>{t("Identificador de transferência")}</dt><dd dir="ltr">{visible?detail.transferId:"••••"}</dd></div></dl>
    {visible&&<div className={styles.actions}><button className={common.secondary} onClick={()=>saveReceipt(detail)}><ReceiptText size={16}/>{t("Descarregar comprovativo")}</button><button className={common.secondary} onClick={()=>void copy(detail.transferId)}><Copy size={16}/>{t("Copiar identificador")}</button>{detail.amount<0&&eligible&&!pending&&!receipt&&!busy&&<button className={common.primary} onClick={()=>{choose(detail.counterpartRef);setAmount(euroDecimal(-detail.amount));}}><ArrowUpRight size={16}/>{t("Repetir como nova transferência")}</button>}</div>}
   </div>}
  </section>
 </div>;
}
