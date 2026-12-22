"use client";
import {useState,type FormEvent,type PointerEvent} from "react";
import Link from "next/link";
import {ArrowUpRight,Check,ChevronRight,CreditCard,Globe2,LockKeyhole,Nfc,Plus,ReceiptText,RotateCcw,ShieldCheck,ShoppingBag,Unlock} from "lucide-react";
import {useLocale} from "../../lib/i18n/provider";
import {useDashboard} from "./dashboard-shell";
import {BankBrand} from "../bank-brand";
import {exactMinor} from "../../lib/banking-model";
import {parseEuroCents} from "../../lib/account-tools-model";
import {dailyDebitSpent,remainingTestBudget,validDebitLimit,validDebitPurchase,type DebitCardId,type DebitChannel,type DebitControl,type DemoDebitCard} from "../../lib/debit-card-demo";
import styles from "./debit-cards-page.module.css";

const cardLabel=(id:DebitCardId)=>id==="physical"?"Cartão físico":"Cartão virtual";
const channelLabel:Record<DebitChannel,string>={chip:"Chip",contactless:"Pagamento por aproximação",online:"Compras online"};
const controlOptions=[
  {id:"contactless",icon:Nfc,label:"Pagamento por aproximação",caption:"Autorizações de teste por aproximação."},
  {id:"online",icon:ShoppingBag,label:"Compras online",caption:"Autorizações de teste em lojas digitais."},
  {id:"international",icon:Globe2,label:"Compras internacionais",caption:"Autorizações de teste fora do mercado doméstico."}
] as const;
function CardArtwork({card,visible}:{card:DemoDebitCard;visible:boolean}){
  const {t}=useLocale();
  function reflect(event:PointerEvent<HTMLDivElement>){
    if(event.pointerType!=="mouse"||window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;
    const bounds=event.currentTarget.getBoundingClientRect();
    if(!bounds.width||!bounds.height)return;
    event.currentTarget.style.setProperty("--reflection-x",((event.clientX-bounds.left)/bounds.width*100).toFixed(1)+"%");
    event.currentTarget.style.setProperty("--reflection-y",((event.clientY-bounds.top)/bounds.height*100).toFixed(1)+"%");
    event.currentTarget.dataset.reflection="active";
  }
  return <div className={styles.artworkStage}>
    <div className={"bank-card "+styles.artwork+(card.id==="virtual"?" "+styles.virtual:"")} dir="ltr" data-frozen={card.frozen?"true":"false"} role="img" aria-label={t("Ilustração de cartão, não emitido")} onPointerMove={reflect} onPointerLeave={event=>{delete event.currentTarget.dataset.reflection;}}>
      <div className="card-head"><BankBrand/><span className={styles.product}>DEBIT</span></div>
      <div className="card-chip-row" aria-hidden="true">{card.id==="physical"?<><span className="card-chip"/><Nfc size={25} strokeWidth={1.4}/></>:<ShieldCheck size={28} strokeWidth={1.4}/>}</div>
      <div className="card-foot"><span>{visible?"•••• "+card.suffix:"•••• ••••"}</span><span className="card-product">{card.id==="virtual"?"VIRTUAL · DEMO":"DEBIT · DEMO"}</span></div>
    </div>
  </div>;
}
function CardControls({card,onFreeze,onToggle}:{card:DemoDebitCard;onFreeze:()=>void;onToggle:(control:DebitControl,value:boolean)=>void}){
  const {t}=useLocale();
  return <section className={"panel "+styles.panel} aria-labelledby="debit-controls-title">
    <div className={styles.heading}><h2 id="debit-controls-title">{t("Controlos do cartão")}</h2><ShieldCheck size={20} strokeWidth={1.65}/></div>
    <div className={styles.freezeRow}>
      <div className={styles.controlCopy}><span className={styles.controlIcon}>{card.frozen?<LockKeyhole size={20}/>:<Unlock size={20}/>}</span><div><strong>{t(card.frozen?"Bloqueado":"Ativo")}</strong><small>{t(card.frozen?"As compras de teste estão bloqueadas.":"O cartão está disponível para testes.")}</small></div></div>
      <button className={styles.secondary} onClick={onFreeze}>{t(card.frozen?"Desbloquear cartão":"Bloquear cartão")}</button>
    </div>
    <div className={styles.controlList}>
      {controlOptions.map(({id,icon:Icon,label,caption})=>{
        const disabled=card.id==="virtual"&&id==="contactless";
        return <div className={styles.controlRow} key={id}>
          <div className={styles.controlCopy}><span className={styles.controlIcon}><Icon size={19} strokeWidth={1.7}/></span><div><strong>{t(label)}</strong><small>{t(disabled?"Disponível apenas no cartão físico.":caption)}</small></div></div>
          <button className={styles.switch} type="button" role="switch" aria-label={t(label)} aria-checked={card.controls[id]} disabled={disabled} onClick={()=>onToggle(id,!card.controls[id])}><span/></button>
        </div>;
      })}
    </div>
    <p className={styles.note}>{t("Os controlos são locais e repostos ao recarregar ou terminar a sessão.")}</p>
  </section>;
}
export function DebitCardsPage(){
  const {t,locale,eur}=useLocale();
  const {snapshot,visible,toggleVisibility,debitDemo:state,dispatchDebit:dispatch}=useDashboard();
  const [selected,setSelected]=useState<DebitCardId>("physical");
  const [limitInput,setLimitInput]=useState("1000");
  const [amount,setAmount]=useState("25");
  const [channel,setChannel]=useState<DebitChannel>("chip");
  const [international,setInternational]=useState(false);
  const [validation,setValidation]=useState("");
  const [resetPending,setResetPending]=useState(false);
  const card=state.cards.find(item=>item.id===selected)??state.cards[0];
  const virtual=state.cards.find(item=>item.id==="virtual");
  const account=snapshot.account;
  const balanceMinor=account?exactMinor(account.balanceMinor):0;
  const activeAccount=account?.status==="ACTIVE";
  const spent=dailyDebitSpent(state,card.id,new Date().toISOString());
  const available=Math.max(0,card.limitMinor-spent);
  const budget=remainingTestBudget(state,balanceMinor);
  const pct=Math.min(100,100*spent/card.limitMinor);
  const money=(minor:number)=>visible?eur(minor):"••••";
  const date=new Intl.DateTimeFormat(locale,{dateStyle:"short",timeStyle:"short",timeZone:"UTC",calendar:"gregory"});
  const attempts=[...state.attempts].reverse();
  const inputValue=(minor:number)=>String(minor/100);
  function selectCard(id:DebitCardId){
    const item=state.cards.find(candidate=>candidate.id===id);
    if(!item)return;
    setSelected(id);setLimitInput(inputValue(item.limitMinor));setChannel(id==="virtual"?"online":"chip");setValidation("");setResetPending(false);
  }
  function createVirtual(){
    dispatch({type:"create-virtual"});setSelected("virtual");setLimitInput("500");setChannel("online");setValidation("");
  }
  function saveLimit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!visible)return;
    const minor=parseEuroCents(limitInput);
    if(minor===null||!validDebitLimit(minor)){setValidation("O limite diário deve estar entre 1 € e 5.000 €.");return;}
    setValidation("");dispatch({type:"limit",id:card.id,minor});
  }
  function simulate(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!visible)return;
    const minor=parseEuroCents(amount);
    if(minor===null||!validDebitPurchase(minor)){setValidation("Introduza um valor positivo em euros.");return;}
    setValidation("");dispatch({type:"purchase",id:card.id,channel,international,minor,at:new Date().toISOString(),accountActive:activeAccount,balanceMinor});
  }
  function reset(){
    dispatch({type:"reset"});setSelected("physical");setLimitInput("1000");setAmount("25");setChannel("chip");setInternational(false);setValidation("");setResetPending(false);
  }
  return <div className={styles.page} data-wj-debit-page="true">
    <div className={styles.row}>
      <section className={"panel "+styles.panel+" "+styles.showcase} aria-labelledby="debit-showcase-title">
        <div className={styles.heading}><div><h2 id="debit-showcase-title">{t("Os seus cartões de débito")}</h2><p>{t("Cartões demonstrativos · não emitidos")}</p></div><span className={styles.status}><span data-active={card.frozen?"false":"true"}/>{t(card.frozen?"Bloqueado":"Ativo")}</span></div>
        <CardArtwork card={card} visible={visible}/>
        <div className={styles.cardRail} aria-label={t("Escolher cartão")} role="group">
          {state.cards.map(item=><button type="button" className={styles.cardChoice} key={item.id} aria-pressed={card.id===item.id} onClick={()=>selectCard(item.id)}>
            <span className={styles.miniCard}><CreditCard size={20} strokeWidth={1.6}/></span><span className={styles.choiceText}><strong>{t(cardLabel(item.id))}</strong><small dir="ltr">{visible?"•••• "+item.suffix:"••••"}</small></span>{card.id===item.id?<Check size={16}/>:<ChevronRight size={16}/>}
          </button>)}
          {!virtual&&<button type="button" className={styles.cardChoice+" "+styles.create} onClick={createVirtual}><span className={styles.miniCard}><Plus size={20}/></span><span className={styles.choiceText}><strong>{t("Criar cartão virtual")}</strong><small>{t("Simulação")}</small></span><ChevronRight size={16}/></button>}
        </div>
        <div className={styles.footerNote}><ShieldCheck size={16}/><span>{t("Sem emissão de cartões ou cobranças reais.")}</span><button className={styles.inlineButton} onClick={toggleVisibility}>{t(visible?"Ocultar valores":"Mostrar valores")}</button></div>
      </section>
      <CardControls card={card} onFreeze={()=>{setValidation("");dispatch({type:"freeze",id:card.id,frozen:!card.frozen});}} onToggle={(control,enabled)=>{setValidation("");dispatch({type:"control",id:card.id,control,enabled});}}/>
    </div>
    <div className={styles.row}>
      <section className={"panel "+styles.panel} aria-labelledby="debit-limits-title">
        <div className={styles.heading}><div><h2 id="debit-limits-title">{t("Limite diário simulado")}</h2><p>{t("Utilização em testes de hoje · UTC")}</p></div><CreditCard size={20} strokeWidth={1.65}/></div>
        <div className={styles.limitTotals}><div><span>{t("Utilizado")}</span><strong>{money(spent)}</strong></div><div><span>{t("Disponível")}</span><strong>{money(available)}</strong></div></div>
        {visible&&<div className={styles.track} aria-hidden="true"><span style={{inlineSize:pct+"%"}}/></div>}
        <div className={styles.limitLine}><span>{t("Limite total")}</span><strong>{money(card.limitMinor)}</strong></div>
        {visible?<form className={styles.limitForm} onSubmit={saveLimit}><label className={styles.field}><span>{t("Alterar limite diário")}</span><span className={styles.inputWrap}><input value={limitInput} onChange={e=>setLimitInput(e.target.value)} inputMode="decimal" required maxLength={12}/><span>EUR</span></span></label><button className={styles.secondary} type="submit">{t("Guardar")}</button></form>:<p className={styles.note}>{t("Valores ocultos")}</p>}
        <p className={styles.note}>{t("O limite diário deve estar entre 1 € e 5.000 €.")}</p>
      </section>
      <section className={"panel "+styles.panel} aria-labelledby="debit-test-title">
        <div className={styles.heading}><div><h2 id="debit-test-title">{t("Compra de demonstração")}</h2><p>{t("Nenhuma compra altera o saldo da conta.")}</p></div><ReceiptText size={20} strokeWidth={1.65}/></div>
        <div className={styles.budget}><span>{t("Orçamento de teste restante")}</span><strong>{activeAccount?money(budget):"—"}</strong></div>
        {!activeAccount&&<p className={styles.note}>{t("A conta não está ativa.")} <Link className={styles.inlineButton} href="/dashboard/account">{t("Conta")}<ArrowUpRight size={13}/></Link></p>}
        {visible?<form className={styles.purchaseForm} onSubmit={simulate}>
          <label className={styles.field}><span>{t("Montante")}</span><span className={styles.inputWrap}><input required inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)} maxLength={12}/><span>EUR</span></span></label>
          <div className={styles.formGrid}>
            <label className={styles.field}><span>{t("Canal de pagamento")}</span><select value={channel} onChange={e=>setChannel(e.target.value as DebitChannel)}>{(card.id==="virtual"?["online"] as const:["chip","contactless","online"] as const).map(value=><option value={value} key={value}>{t(channelLabel[value])}</option>)}</select></label>
            <label className={styles.field}><span>{t("Origem da compra")}</span><select value={international?"international":"domestic"} onChange={e=>setInternational(e.target.value==="international")}><option value="domestic">{t("Doméstica")}</option><option value="international">{t("Internacional")}</option></select></label>
          </div>
          <button className={styles.primary} type="submit">{t("Simular compra")}<ArrowUpRight size={16}/></button>
        </form>:<p className={styles.note}>{t("Valores ocultos")}</p>}
        <p className={styles.note}>{t("A decisão é calculada pelo simulador local, sem autorização externa.")}</p>
      </section>
    </div>
    {(validation||state.notice)&&<p className={styles.feedback} role="status">{t(validation||state.notice)}</p>}
    <section className={"panel "+styles.panel} aria-labelledby="debit-history-title">
      <div className={styles.heading}><div><h2 id="debit-history-title">{t("Histórico de compras simuladas")}</h2><p>{t("Registos locais desta sessão · não constam no extrato.")}</p></div><button className={styles.inlineButton} onClick={()=>setResetPending(v=>!v)}><RotateCcw size={15}/>{t("Repor simulação")}</button></div>
      {resetPending&&<div className={styles.resetConfirm}><span>{t("Repor cartões, limites e histórico de testes?")}</span><div><button className={styles.secondary} onClick={()=>setResetPending(false)}>{t("Cancelar")}</button><button className={styles.primary} onClick={reset}>{t("Repor")}</button></div></div>}
      {attempts.length?<div className={styles.historyList}>
        <div className={styles.historyHead}><span>{t("Data")}</span><span>{t("Canal de pagamento")}</span><span>{t("Montante")}</span><span>{t("Resultado")}</span></div>
        {attempts.map(item=><div className={styles.historyRow} key={item.id}>
          <div><span>{date.format(new Date(item.at))}</span><small>UTC · {t(cardLabel(item.cardId))}</small></div>
          <div><span>{t(channelLabel[item.channel])}</span><small>{t(item.international?"Internacional":"Doméstica")}</small></div>
          <strong className={styles.historyAmount}>{money(item.amountMinor)}</strong>
          <div className={styles.result}><strong data-approved={item.approved?"true":"false"}>{t(item.approved?"Aprovada":"Recusada")}</strong><small>{t(item.reason)}</small></div>
        </div>)}
      </div>:<p className={styles.empty}>{t("Nenhuma compra simulada nesta sessão.")}</p>}
    </section>
  </div>;
}
