"use client";
import {useState,useEffect,useRef,type FormEvent,type PointerEvent} from "react";
import {ArrowUpRight,CalendarDays,Check,ChevronRight,CreditCard,Globe2,LockKeyhole,Nfc,Plus,ReceiptText,RotateCcw,ShieldCheck,ShoppingBag,Unlock} from "lucide-react";
import {useLocale} from "../../lib/i18n/provider";
import {useDashboard} from "./dashboard-shell";
import {BankBrand} from "../bank-brand";
import {exactMinor} from "../../lib/banking-model";
import {parseEuroCents} from "../../lib/account-tools-model";
import {billingCycle,creditInvoices,creditUsedMinor,creditAvailableMinor,creditPaymentBudget,validCreditPurchase,splitInstallments,CREDIT_CATEGORIES,MAX_CREDIT_ADVANCES,type CreditCard as Card,type CreditCardId,type CreditChannel,type CreditControl,type CreditCategory,type CreditInvoice} from "../../lib/credit-card-demo";
import common from "./debit-cards-page.module.css";
import styles from "./credit-cards-page.module.css";

const cardLabel=(id:CreditCardId)=>id==="physical"?"Cartão físico":"Cartão virtual";
const channelLabel:Record<CreditChannel,string>={chip:"Chip",contactless:"Pagamento por aproximação",online:"Compras online"};
const statusLabel:Record<CreditInvoice["status"],string>={open:"Em aberto",closed:"Fechada",overdue:"Em atraso",paid:"Paga",future:"Futura"};
const controls=[
 {id:"contactless",icon:Nfc,label:"Pagamento por aproximação",caption:"Autorizações de teste por aproximação."},
 {id:"online",icon:ShoppingBag,label:"Compras online",caption:"Autorizações de teste em lojas digitais."},
 {id:"international",icon:Globe2,label:"Compras internacionais",caption:"Autorizações de teste fora do mercado doméstico."}
] as const;
function Artwork({card,visible}:{card:Card;visible:boolean}){
 const {t}=useLocale();
 function reflect(event:PointerEvent<HTMLDivElement>){
  if(event.pointerType!=="mouse"||window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;
  const bounds=event.currentTarget.getBoundingClientRect();if(!bounds.width||!bounds.height)return;
  event.currentTarget.style.setProperty("--reflection-x",((event.clientX-bounds.left)/bounds.width*100).toFixed(1)+"%");
  event.currentTarget.style.setProperty("--reflection-y",((event.clientY-bounds.top)/bounds.height*100).toFixed(1)+"%");
  event.currentTarget.dataset.reflection="active";
 }
 return <div className={common.artworkStage}>
  <div role="img" aria-label={t("Ilustração de cartão, não emitido")} className={"bank-card "+common.artwork+" "+styles.creditArtwork+(card.id==="virtual"?" "+styles.virtual:"")} dir="ltr" data-frozen={card.frozen?"true":"false"} onPointerMove={reflect} onPointerLeave={event=>{delete event.currentTarget.dataset.reflection;}}>
   <div className="card-head"><BankBrand/><span className={styles.creditProduct}>CREDIT</span></div>
   <div className="card-chip-row" aria-hidden="true">{card.id==="physical"?<><span className="card-chip"/><Nfc size={25} strokeWidth={1.4}/></>:<ShieldCheck size={27} strokeWidth={1.4}/>}</div>
   <div className="card-foot"><span>{visible?"•••• "+card.suffix:"•••• ••••"}</span><span className="card-product">{card.id==="physical"?"CREDIT · DEMO":"VIRTUAL · DEMO"}</span></div>
  </div>
 </div>;
}
function CardControls({card,onFreeze,onToggle}:{card:Card;onFreeze:()=>void;onToggle:(id:CreditControl,enabled:boolean)=>void}){
 const {t}=useLocale();
 return <section className={"panel "+common.panel} aria-labelledby="credit-controls">
  <div className={common.heading}><h2 id="credit-controls">{t("Controlos do cartão")}</h2><ShieldCheck size={20} strokeWidth={1.65}/></div>
  <div className={common.freezeRow}><div className={common.controlCopy}><span className={common.controlIcon}>{card.frozen?<LockKeyhole size={20}/>:<Unlock size={20}/>}</span><div><strong>{t(card.frozen?"Bloqueado":"Ativo")}</strong><small>{t(card.frozen?"As compras de teste estão bloqueadas.":"O cartão está disponível para testes.")}</small></div></div><button className={common.secondary} onClick={onFreeze}>{t(card.frozen?"Desbloquear cartão":"Bloquear cartão")}</button></div>
  <div className={common.controlList}>{controls.map(({id,icon:Icon,label,caption})=>{
   const disabled=card.id==="virtual"&&id==="contactless";
   return <div className={common.controlRow} key={id}><div className={common.controlCopy}><span className={common.controlIcon}><Icon size={19} strokeWidth={1.7}/></span><div><strong>{t(label)}</strong><small>{t(disabled?"Disponível apenas no cartão físico.":caption)}</small></div></div><button type="button" role="switch" className={common.switch} aria-label={t(label)} aria-checked={card.controls[id]} disabled={disabled} onClick={()=>onToggle(id,!card.controls[id])}><span/></button></div>;
  })}</div>
  <p className={common.note}>{t("Os controlos são locais e repostos ao recarregar ou terminar a sessão.")}</p>
 </section>;
}
export function CreditCardsPage(){
 const {t,locale,eur}=useLocale();
 const {snapshot,visible,toggleVisibility,creditDemo:state,dispatchCredit:dispatch,notify}=useDashboard();
 const previous=useRef(state);
 useEffect(()=>{if(previous.current!==state){previous.current=state;if(state.notice)notify(state.notice);}},[state,notify]);
 const [selectedCard,setSelectedCard]=useState<CreditCardId>("physical");
 const [selectedCycle,setSelectedCycle]=useState("");
 const [amount,setAmount]=useState("120");
 const [installments,setInstallments]=useState(3);
 const [category,setCategory]=useState<CreditCategory>("Compras");
 const [channel,setChannel]=useState<CreditChannel>("chip");
 const [international,setInternational]=useState(false);
 const [paymentMode,setPaymentMode]=useState<"full"|"partial">("full");
 const [paymentInput,setPaymentInput]=useState("");
 const [validation,setValidation]=useState("");
 const [resetPending,setResetPending]=useState(false);
 const [activity,setActivity]=useState<"purchases"|"payments">("purchases");
 const card=state.cards.find(item=>item.id===selectedCard)??state.cards[0];
 const virtual=state.cards.some(item=>item.id==="virtual");
 const account=snapshot.account,activeAccount=account?.status==="ACTIVE",balance=account?exactMinor(account.balanceMinor):0;
 const used=creditUsedMinor(state),available=creditAvailableMinor(state),budget=creditPaymentBudget(state,balance);
 const invoices=creditInvoices(state),currentCycle=billingCycle(state.asOf);
 const current=invoices.find(item=>item.cycle===currentCycle)!;
 const invoice=invoices.find(item=>item.cycle===selectedCycle)??current;
 const payable=invoice.status!=="future"&&invoice.outstanding>0&&activeAccount;
 const futureTotal=invoices.filter(item=>item.cycle>currentCycle).reduce((sum,item)=>sum+item.outstanding,0);
 const closedTotal=invoices.filter(item=>item.cycle<currentCycle).reduce((sum,item)=>sum+item.outstanding,0);
 const money=(minor:number)=>visible?eur(minor):"••••";
 const fmtDate=new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeZone:"UTC",calendar:"gregory"});
 const fmtMonth=new Intl.DateTimeFormat(locale,{month:"long",year:"numeric",timeZone:"UTC",calendar:"gregory"});
 const date=(day:string)=>fmtDate.format(new Date(day+"T00:00:00Z"));
 const month=(cycle:string)=>fmtMonth.format(new Date(cycle+"-01T00:00:00Z"));
 const parsed=parseEuroCents(amount),preview=parsed!==null&&validCreditPurchase(parsed,installments)?splitInstallments(parsed,installments):null;
 function selectCard(id:CreditCardId){setSelectedCard(id);setChannel(id==="virtual"?"online":"chip");setValidation("");}
 function selectInvoice(cycle:string){setSelectedCycle(cycle);setPaymentMode("full");setPaymentInput("");setValidation("");}
 function purchase(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(!visible)return;
  const minor=parseEuroCents(amount);
  if(minor===null||!validCreditPurchase(minor,installments)){setValidation("Montante ou parcelamento inválido.");notify("Montante ou parcelamento inválido.");return;}
  setValidation("");dispatch({type:"purchase",id:card.id,category,channel,international,minor,installments,accountActive:activeAccount});setActivity("purchases");
 }
 function payment(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(!visible||!payable)return;
  const minor=paymentMode==="full"?invoice.outstanding:parseEuroCents(paymentInput);
  if(minor===null||minor<=0||minor>invoice.outstanding){setValidation("Montante superior ao valor em dívida ou inválido.");notify("Montante superior ao valor em dívida ou inválido.");return;}
  setValidation("");dispatch({type:"payment",cycle:invoice.cycle,minor,accountActive:activeAccount,balanceMinor:balance});setActivity("payments");
 }
 function advance(){setValidation("");setSelectedCycle("");setPaymentMode("full");setPaymentInput("");dispatch({type:"advance"});}
 function reset(){dispatch({type:"reset",date:snapshot.capturedAt});setSelectedCard("physical");setSelectedCycle("");setChannel("chip");setCategory("Compras");setAmount("120");setInstallments(3);setInternational(false);setPaymentInput("");setPaymentMode("full");setActivity("purchases");setValidation("");setResetPending(false);}
 return <div className={common.page} data-wj-credit-page="true">
  <div className={common.row}>
   <section className={"panel "+common.panel} aria-labelledby="credit-showcase">
    <div className={common.heading}><div><h2 id="credit-showcase">{t("Os seus cartões de crédito")}</h2><p>{t("Cartões demonstrativos · não emitidos")}</p></div><span className={common.status}><span data-active={card.frozen?"false":"true"}/>{t(card.frozen?"Bloqueado":"Ativo")}</span></div>
    <Artwork card={card} visible={visible}/>
    <div role="group" aria-label={t("Escolher cartão")} className={common.cardRail}>
     {state.cards.map(item=><button className={common.cardChoice} type="button" key={item.id} aria-pressed={card.id===item.id} onClick={()=>selectCard(item.id)}><span className={common.miniCard}><CreditCard size={20} strokeWidth={1.6}/></span><span className={common.choiceText}><strong>{t(cardLabel(item.id))}</strong><small dir="ltr">{visible?"•••• "+item.suffix:"••••"}</small></span>{card.id===item.id?<Check size={16}/>:<ChevronRight size={16}/>}</button>)}
     {!virtual&&<button className={common.cardChoice} type="button" onClick={()=>{dispatch({type:"create-virtual"});selectCard("virtual");}}><span className={common.miniCard}><Plus size={20}/></span><span className={common.choiceText}><strong>{t("Criar cartão virtual")}</strong><small>{t("Simulação")}</small></span><ChevronRight size={16}/></button>}
    </div>
    <div className={common.footerNote}><ShieldCheck size={16}/><span>{t("Sem emissão, crédito ou cobrança real.")}</span><button className={common.inlineButton} onClick={toggleVisibility}>{t(visible?"Ocultar valores":"Mostrar valores")}</button></div>
   </section>
   <section className={"panel "+common.panel} aria-labelledby="credit-limit">
    <div className={common.heading}><div><h2 id="credit-limit">{t("Crédito disponível")}</h2><p>{t("Limite partilhado entre os cartões")}</p></div><CreditCard size={20} strokeWidth={1.65}/></div>
    <strong className={styles.bigAmount}>{money(available)}</strong>
    <div className={styles.usageTitle}><span>{t("Utilização do crédito")}</span><strong>{visible?new Intl.NumberFormat(locale,{style:"percent",maximumFractionDigits:1}).format(used/state.limitMinor):"••••"}</strong></div>
    {visible&&<div className={styles.usageTrack} aria-hidden="true"><span style={{inlineSize:(100*used/state.limitMinor)+"%"}}/></div>}
    <dl className={styles.creditDetails}><div><dt>{t("Limite total")}</dt><dd>{money(state.limitMinor)}</dd></div><div><dt>{t("Utilizado")}</dt><dd>{money(used)}</dd></div><div><dt>{t("Fatura atual")}</dt><dd>{money(current.outstanding)}</dd></div><div><dt>{t("Faturas anteriores por pagar")}</dt><dd>{money(closedTotal)}</dd></div><div><dt>{t("Próximas faturas")}</dt><dd>{money(futureTotal)}</dd></div></dl>
    <p className={common.note}>{t("O valor integral de uma compra parcelada ocupa o limite até ser pago.")}</p>
   </section>
  </div>
  <div className={common.row}>
   <section className={"panel "+common.panel} aria-labelledby="credit-invoice">
    <div className={common.heading}><div><h2 id="credit-invoice">{t("Faturas")}</h2><p>{t("Calendário simulado")} · {date(state.asOf)} UTC</p></div><CalendarDays size={20} strokeWidth={1.65}/></div>
    <label className={common.field}><span>{t("Selecionar fatura")}</span><select value={invoice.cycle} onChange={event=>selectInvoice(event.target.value)}>{invoices.map(item=><option key={item.cycle} value={item.cycle}>{month(item.cycle)} · {t(statusLabel[item.status])}</option>)}</select></label>
    <div className={styles.invoiceHero}><div><span>{t("Valor em dívida")}</span><strong>{money(invoice.outstanding)}</strong></div><span className={styles.invoiceStatus} data-status={invoice.status}>{t(statusLabel[invoice.status])}</span></div>
    <div className={styles.invoiceDates}><div><span>{t("Fecho")}</span><strong>{date(invoice.close)}</strong></div><div><span>{t("Vencimento")}</span><strong>{date(invoice.due)}</strong></div></div>
    <dl className={styles.creditDetails}><div><dt>{t("Total da fatura")}</dt><dd>{money(invoice.charged)}</dd></div><div><dt>{t("Total pago")}</dt><dd>{money(invoice.paid)}</dd></div></dl>
    <div className={styles.lines}><span className={styles.subheading}>{t("Movimentos da fatura")}</span>{invoice.lines.length?invoice.lines.map(line=><div key={line.id}><span>{t(line.label)}{line.count>1&&<small>{t("Parcela")} {line.number}/{line.count}</small>}</span><strong>{money(line.amountMinor)}</strong></div>):<p className={common.note}>{t("Sem movimentos nesta fatura.")}</p>}</div>
    <button type="button" className={common.secondary} onClick={advance} disabled={state.advances>=MAX_CREDIT_ADVANCES}><CalendarDays size={16}/>{t("Avançar para o próximo ciclo")}</button>
    <p className={common.note}>{t("Fecho no dia 20; vencimento no dia 5 do mês seguinte. Avanço apenas para testes.")}</p>
   </section>
   <section className={"panel "+common.panel} aria-labelledby="credit-payment">
    <div className={common.heading}><div><h2 id="credit-payment">{t("Pagamento da fatura")}</h2><p>{month(invoice.cycle)} · {t(statusLabel[invoice.status])}</p></div><ReceiptText size={20} strokeWidth={1.65}/></div>
    <div className={common.budget}><span>{t("Orçamento de pagamento simulado")}</span><strong>{activeAccount?money(budget):"—"}</strong></div>
    {!activeAccount?<p className={common.note}>{t("A conta não está ativa.")}</p>:invoice.status==="future"?<p className={common.note}>{t("A fatura futura só poderá ser paga quando estiver aberta.")}</p>:!invoice.outstanding?<p className={common.note}>{t("Não existe valor em dívida nesta fatura.")}</p>:!visible?<p className={common.note}>{t("Valores ocultos")}</p>:
    <form className={common.purchaseForm} onSubmit={payment}>
     <div className={styles.segment} role="group" aria-label={t("Tipo de pagamento")}><button type="button" aria-pressed={paymentMode==="full"} onClick={()=>setPaymentMode("full")}>{t("Pagamento total")}</button><button type="button" aria-pressed={paymentMode==="partial"} onClick={()=>setPaymentMode("partial")}>{t("Pagamento parcial")}</button></div>
     {paymentMode==="full"?<div className={styles.paymentTotal}><span>{t("Montante")}</span><strong>{money(invoice.outstanding)}</strong></div>:<label className={common.field}><span>{t("Montante")}</span><span className={common.inputWrap}><input inputMode="decimal" required maxLength={12} value={paymentInput} onChange={event=>setPaymentInput(event.target.value)}/><span>EUR</span></span></label>}
     <button className={common.primary} type="submit">{t("Simular pagamento")}<ArrowUpRight size={16}/></button>
    </form>}
    <p className={common.note}>{t("O pagamento antecipado liberta o limite. Não debita o saldo bancário.")}</p>
    <div className={styles.separator}/>
    <div className={common.heading}><h2>{t("Histórico de faturas")}</h2></div>
    <div className={styles.invoiceList}>{invoices.map(item=><button key={item.cycle} type="button" aria-pressed={item.cycle===invoice.cycle} onClick={()=>selectInvoice(item.cycle)}><span><strong>{month(item.cycle)}</strong><small>{t(statusLabel[item.status])}</small></span><strong>{money(item.outstanding)}</strong><ChevronRight size={15}/></button>)}</div>
   </section>
  </div>
  <div className={common.row}>
   <CardControls card={card} onFreeze={()=>{setValidation("");dispatch({type:"freeze",id:card.id,frozen:!card.frozen});}} onToggle={(id,enabled)=>{setValidation("");dispatch({type:"control",id:card.id,control:id,enabled});}}/>
   <section className={"panel "+common.panel} aria-labelledby="credit-purchase">
    <div className={common.heading}><div><h2 id="credit-purchase">{t("Compra de demonstração")}</h2><p>{t("Compra a pronto ou em prestações · sem juros simulados.")}</p></div><ShoppingBag size={20} strokeWidth={1.65}/></div>
    {!activeAccount&&<p className={common.note}>{t("A conta não está ativa.")}</p>}
    {visible?<form className={common.purchaseForm} onSubmit={purchase}>
     <div className={common.formGrid}>
      <label className={common.field}><span>{t("Montante")}</span><span className={common.inputWrap}><input required inputMode="decimal" maxLength={12} value={amount} onChange={e=>setAmount(e.target.value)}/><span>EUR</span></span></label>
      <label className={common.field}><span>{t("Prestações")}</span><select value={installments} onChange={event=>setInstallments(Number(event.target.value))}>{Array.from({length:12},(_,i)=><option key={i} value={i+1}>{i===0?t("A pronto"):i+1+"×"}</option>)}</select></label>
      <label className={common.field}><span>{t("Categoria")}</span><select value={category} onChange={e=>setCategory(e.target.value as CreditCategory)}>{CREDIT_CATEGORIES.map(item=><option key={item} value={item}>{t(item)}</option>)}</select></label>
      <label className={common.field}><span>{t("Canal de pagamento")}</span><select value={channel} onChange={e=>setChannel(e.target.value as CreditChannel)}>{(card.id==="virtual"?["online"] as const:["chip","contactless","online"] as const).map(item=><option key={item} value={item}>{t(channelLabel[item])}</option>)}</select></label>
     </div>
     <label className={common.field}><span>{t("Origem da compra")}</span><select value={international?"international":"domestic"} onChange={e=>setInternational(e.target.value==="international")}><option value="domestic">{t("Doméstica")}</option><option value="international">{t("Internacional")}</option></select></label>
     {preview&&<div className={styles.preview}><span>{t("Primeira parcela")}</span><strong>{money(preview[0])}</strong>{preview.length>1&&preview[0]!==preview.at(-1)&&<small>{t("Última parcela")}: {money(preview.at(-1)!)}</small>}</div>}
     <button className={common.primary} type="submit">{t("Simular compra")}<ArrowUpRight size={16}/></button>
    </form>:<p className={common.note}>{t("Valores ocultos")}</p>}
    <p className={common.note}>{t("A decisão é calculada pelo simulador local, sem autorização externa.")}</p>
   </section>
  </div>
  {(validation||state.notice)&&<p role="status" className={common.feedback}>{t(validation||state.notice)}</p>}
  <section className={"panel "+common.panel} aria-labelledby="credit-history">
   <div className={common.heading}><div><h2 id="credit-history">{t("Atividade do crédito simulado")}</h2><p>{t("Registos locais desta sessão · não constam no extrato.")}</p></div><button className={common.inlineButton} onClick={()=>setResetPending(value=>!value)}><RotateCcw size={15}/>{t("Repor simulação")}</button></div>
   {resetPending&&<div className={common.resetConfirm}><span>{t("Repor cartões, faturas e histórico de testes?")}</span><div><button className={common.secondary} onClick={()=>setResetPending(false)}>{t("Cancelar")}</button><button className={common.primary} onClick={reset}>{t("Repor")}</button></div></div>}
   <div className={styles.segment+" "+styles.historySegment} role="group" aria-label={t("Atividade do crédito simulado")}><button type="button" aria-pressed={activity==="purchases"} onClick={()=>setActivity("purchases")}>{t("Compras")}</button><button type="button" aria-pressed={activity==="payments"} onClick={()=>setActivity("payments")}>{t("Pagamentos")}</button></div>
   {activity==="purchases"?(state.attempts.length?<div className={styles.activityList}>
    <div className={styles.activityHead}><span>{t("Data")}</span><span>{t("Categoria")}</span><span>{t("Montante")}</span><span>{t("Resultado")}</span></div>
    {[...state.attempts].reverse().map(item=><div className={styles.activityRow} key={item.id}><div><strong>{date(item.date)}</strong><small>{t(cardLabel(item.cardId))} · {t(channelLabel[item.channel])}</small></div><div><strong>{t(item.category)}</strong><small>{item.installments}× · {t(item.international?"Internacional":"Doméstica")}</small></div><strong>{money(item.amountMinor)}</strong><div><strong data-approved={item.approved}>{t(item.approved?"Aprovada":"Recusada")}</strong><small>{t(item.reason)}</small></div></div>)}
   </div>:<p className={common.empty}>{t("Nenhuma compra simulada nesta sessão.")}</p>):(state.payments.length?<div className={styles.activityList}><div className={styles.paymentHead}><span>{t("Data")}</span><span>{t("Fatura")}</span><span>{t("Montante")}</span></div>{[...state.payments].reverse().map(item=><div className={styles.paymentRow} key={item.id}><span>{date(item.date)}</span><span>{month(item.cycle)}</span><strong>{money(item.amountMinor)}</strong></div>)}</div>:<p className={common.empty}>{t("Nenhum pagamento simulado nesta sessão.")}</p>)}
  </section>
 </div>;
}
