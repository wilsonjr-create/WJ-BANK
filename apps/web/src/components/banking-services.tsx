"use client";
import { useLocale } from "../lib/i18n/provider";

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type {Pocket} from "../lib/dashboard-demo-state";
import { ArrowUpRight, ChevronRight, Copy, CreditCard, PiggyBank, Search, ShieldCheck, Users, X } from "lucide-react";
import { BankBrand } from "./bank-brand";
import { AnimatedEuro } from "./dashboard-motion";
import { parseEuroCents } from "../lib/account-tools-model";
import { adjustDemoAmount, CREDIT_LIMIT, INITIAL_CREDIT_USED, searchDemoContacts, type DemoContact } from "../lib/services-model";


export function PocketTool({visible,pockets,setPockets}:{visible:boolean;pockets:Pocket[];setPockets:Dispatch<SetStateAction<Pocket[]>>}) {
  const {t,eur:euro}=useLocale();
  const [selected,setSelected]=useState("reserve");
  const [input,setInput]=useState("50");
  const [notice,setNotice]=useState("");
  const selectedPocket=pockets.find(pocket=>pocket.id===selected)!;

  function adjust(direction:1|-1) {
    const cents=parseEuroCents(input);
    if(cents===null||cents<=0){setNotice("Introduza um valor positivo em euros.");return;}
    const next=adjustDemoAmount(selectedPocket.saved,cents*direction,selectedPocket.target);
    if(next===null){setNotice(direction===1?"O depósito ultrapassa a meta simulada.":"O valor excede a poupança simulada.");return;}
    setPockets(previous=>previous.map(pocket=>pocket.id===selected?{...pocket,saved:next}:pocket));
    setNotice(direction===1?"Depósito simulado concluído.":"Resgate simulado concluído.");
  }
  return (
    <article className="panel service-card" id="pockets">
      <div className="tool-head"><h3>{t("Cofrinhos")}</h3><PiggyBank size={21} strokeWidth={1.65}/></div>
      <p className="tool-caption">{t("Demonstração local de reservas e metas.")}</p>
      <div className="pocket-list">
        {pockets.map(pocket=>(
          <button type="button" className={"pocket-item"+(selected===pocket.id?" selected":"")} key={pocket.id} onClick={()=>{setSelected(pocket.id);setNotice("");}} aria-pressed={selected===pocket.id}>
            <span className="pocket-label">{t(pocket.name)}</span>
            <span className="pocket-amount">{visible ? <AnimatedEuro cents={pocket.saved}/> : "••••"}</span>
            {visible&&<><span className="pocket-progress"><span style={{width:(pocket.saved/pocket.target*100)+"%"}}/></span>
            <span className="pocket-meta"><span>{Math.round(pocket.saved/pocket.target*100)}%</span><span>{t("Meta")} {euro(pocket.target)}</span></span></>}
          </button>
        ))}
      </div>
      <label className="tool-field service-input"><span>{t("Valor da simulação")}</span><span className="tool-input-wrap"><input aria-label={t("Valor de simulação do cofrinho em euros")} inputMode="decimal" value={input} onChange={event=>setInput(event.target.value)}/><span>EUR</span></span></label>
      <div className="service-actions"><button className="service-primary" onClick={()=>adjust(1)}>{t("Guardar")}</button><button className="service-secondary" onClick={()=>adjust(-1)}>{t("Resgatar")}</button></div>
      <p className="tool-note" aria-live="polite">{t(notice||"Simulação local · não altera o saldo da conta.")}</p>
    </article>
  );
}

export function CreditTool({visible,used,onCreditUsedChange}:{visible:boolean;used:number;onCreditUsedChange:(value:number)=>void}) {
  const {t,eur:euro}=useLocale();
  const [input,setInput]=useState("75");
  const [notice,setNotice]=useState("");
  function simulate(){
    const cents=parseEuroCents(input);
    if(cents===null||cents<=0){setNotice("Introduza um valor positivo em euros.");return;}
    const next=adjustDemoAmount(used,cents,CREDIT_LIMIT);
    if(next===null){setNotice("A compra excede o limite simulado.");return;}
    onCreditUsedChange(next);setNotice("Compra demonstrativa adicionada.");
  }
  return (
    <article className="panel service-card" id="credit">
      <div className="tool-head"><h3>{t("Cartão de crédito")}</h3><CreditCard size={21} strokeWidth={1.65}/></div>
      <p className="tool-caption">{t("Demonstração local · sem crédito associado à conta.")}</p>
      <div className="credit-mini"><BankBrand/><div><span>•••• 9156</span><span>CREDIT</span></div></div>
      <dl className="credit-numbers">
        <div><dt>{t("Disponível")}</dt><dd>{visible?<AnimatedEuro cents={CREDIT_LIMIT-used}/>:"••••"}</dd></div>
        <div><dt>{t("Utilizado")}</dt><dd>{visible?<AnimatedEuro cents={used}/>:"••••"}</dd></div>
      </dl>
      {visible&&<><div className="pocket-progress"><span style={{width:100*used/CREDIT_LIMIT+"%"}}/></div><p className="credit-limit">{t("Limite total")}: {euro(CREDIT_LIMIT)}</p></>}
      <label className="tool-field service-input"><span>{t("Compra de demonstração")}</span><span className="tool-input-wrap"><input aria-label={t("Valor da compra simulada em euros")} inputMode="decimal" value={input} onChange={event=>setInput(event.target.value)}/><span>EUR</span></span></label>
      <div className="service-actions"><button className="service-primary" onClick={simulate}>{t("Simular compra")}</button><button className="service-secondary" onClick={()=>{onCreditUsedChange(INITIAL_CREDIT_USED);setNotice("Simulação reposta.");}}>{t("Repor")}</button></div>
      <p className="tool-note" aria-live="polite">{t(notice||"Sem emissão, crédito ou cobrança real.")}</p>
    </article>
  );
}

export function UserSearchDialog({initialQuery,onClose}:{initialQuery:string;onClose:()=>void}) {
  const {t}=useLocale();
  const dialog=useRef<HTMLDialogElement>(null);
  const searchInput=useRef<HTMLInputElement>(null);
  const [query,setQuery]=useState(initialQuery);
  const [selected,setSelected]=useState<DemoContact|null>(null);
  const [status,setStatus]=useState("");
  useEffect(()=>{
    const element=dialog.current;
    if(element&&!element.open){element.showModal();searchInput.current?.focus();}
  },[]);
  async function copyReference(){
    if(!selected)return;
    try{await navigator.clipboard.writeText(selected.id);setStatus("Referência copiada.");}
    catch{setStatus("Não foi possível copiar. Selecione a referência para copiar manualmente.");}
  }
  return(
    <dialog className="movement-dialog directory-dialog" ref={dialog} onClose={onClose} aria-labelledby="directory-title">
      <div className="detail-heading"><h2 id="directory-title">{t("Pesquisar utilizador")}</h2><button className="icon-button" aria-label={t("Fechar pesquisa")} onClick={()=>dialog.current?.close()}><X size={21}/></button></div>
      <p className="tool-caption">{t("Diretório de demonstração · apenas contas fictícias")}</p>
      <div className="directory-search"><Search size={18} strokeWidth={1.7}/><input ref={searchInput} value={query} onChange={event=>{setQuery(event.target.value);setSelected(null);setStatus("");}} placeholder={t("Nome, alias ou referência")} aria-label={t("Pesquisar contas fictícias")}/></div>
      <div className="directory-results">
        {searchDemoContacts(query).map(contact=><button key={contact.id} type="button" className={"contact-item"+(selected?.id===contact.id?" selected":"")} onClick={()=>{setSelected(contact);setStatus("");}}>
          <span className="contact-avatar">{contact.initials}</span><span className="contact-label"><strong>{contact.name}</strong><small>{contact.alias}</small></span><ChevronRight size={15}/>
        </button>)}
        {!searchDemoContacts(query).length&&<p className="tool-caption">{t("Nenhuma conta fictícia encontrada.")}</p>}
      </div>
      {selected&&<div className="directory-selected"><div><small>{t("Referência simulada")}</small><strong>{selected.id}</strong></div><button className="icon-button" onClick={copyReference} aria-label={t("Copiar referência fictícia")}><Copy size={18}/></button></div>}
      <p className="tool-note" aria-live="polite">{t(status)}</p>
      <button className="detail-close" onClick={()=>dialog.current?.close()}>{t("Fechar")}</button>
    </dialog>
  );
}

export function RecipientsTool({onSearch,references}:{onSearch:(query?:string)=>void;references:readonly string[]}){
  const {t}=useLocale();
  return (
        <article className="panel service-card" id="recipients">
          <div className="tool-head"><h3>{t("Destinatários")}</h3><Users size={21} strokeWidth={1.65}/></div>
          <p className="tool-caption">{t("Destinatários dos movimentos recentes.")}</p>
          <div className="recipient-list">
            {references.map(reference=><button type="button" key={reference} className="contact-item" onClick={()=>onSearch(reference)}>
              <span className="contact-avatar">WJ</span>
              <span className="contact-label"><strong>{t("Conta WJ")}</strong><small>WJ-SIM-•••• {reference.slice(-4)}</small></span>
              <ChevronRight size={15}/>
            </button>)}
            {!references.length&&<p className="tool-caption">{t("Ainda não tem destinatários nos movimentos registados.")}</p>}
          </div>
          <button className="service-primary recipient-search" onClick={()=>onSearch()}><Search size={16}/>{t("Pesquisar utilizadores")} <ArrowUpRight size={15}/></button>
          <p className="tool-note service-note"><ShieldCheck size={15}/> {t("Introduza uma referência WJ-SIM. Pesquisa por nome indisponível.")}</p>
        </article>
  );
}
