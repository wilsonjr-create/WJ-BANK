"use client";
import { useLocale } from "../lib/i18n/provider";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, ArrowLeftRight, ChartNoAxesCombined, ChevronDown, Gift, Plane, ShieldCheck, Target, RefreshCw } from "lucide-react";
import { FX_CODES, normalizeFxRows, type FxCode, type FxQuote, type FxSnapshot } from "../lib/fx-model";
import { parseEuroCents, savingsMonths, spendingSummary, illustrativeCashback, type DemoMovement } from "../lib/account-tools-model";


export function SpendingTool({ movements, visible }: { movements: readonly DemoMovement[]; visible: boolean }) {
  const {t,eur:euro}=useLocale();
  const {total,groups}=spendingSummary(movements);
  return (
    <article className="panel bank-tool">
      <div className="tool-head"><h3>{t("Análise de despesas")}</h3><ChartNoAxesCombined size={19} strokeWidth={1.7}/></div>
      <p className="tool-caption">{t("Saídas nos últimos movimentos do ledger")}</p>
      <strong className="tool-value">{visible ? euro(total) : "••••"}</strong>
      {visible ? <div className="spending-list">
        {groups.map((group,i)=><div className="spending-item" key={group.name}>
          <div className="spending-label"><span>{t(group.name)}</span><strong>{euro(group.cents)}</strong></div>
          <div className="spending-track"><div className={"spending-bar spending-"+i} style={{width:(total>0 ? 100*group.cents/total : 0)+"%"}}/></div>
        </div>)}
      </div> : <div className="tool-empty">{t("Valores ocultos")}</div>}
    </article>
  );
}

export function SavingsTool() {
  const {t,locale}=useLocale();
  const [target,setTarget]=useState("5000");
  const [monthly,setMonthly]=useState("350");
  const months=savingsMonths(parseEuroCents(target),parseEuroCents(monthly));
  return (
    <article className="panel bank-tool" id="savings">
      <div className="tool-head"><h3>{t("Objetivo de poupança")}</h3><Target size={19} strokeWidth={1.7}/></div>
      <p className="tool-caption">{t("Planeie uma meta em euros")}</p>
      <div className="tool-fields">
        <label className="tool-field"><span>{t("Valor da meta")}</span><span className="tool-input-wrap"><input aria-label={t("Valor da meta em euros")} inputMode="decimal" value={target} onChange={event=>setTarget(event.target.value)} /><span>EUR</span></span></label>
        <label className="tool-field"><span>{t("Poupança mensal")}</span><span className="tool-input-wrap"><input aria-label={t("Poupança mensal em euros")} inputMode="decimal" value={monthly} onChange={event=>setMonthly(event.target.value)} /><span>EUR</span></span></label>
      </div>
      <div className="tool-result" aria-live="polite"><span>{t("Prazo estimado")}</span><strong>{months===null ? "—" : new Intl.NumberFormat(locale,{style:"unit",unit:"month",unitDisplay:"long"}).format(months)}</strong></div>
      <p className="tool-note">{months===null ? t("Introduza valores positivos, com até duas casas decimais.") : t("Simulação sem juros ou rendimentos.")}</p>
    </article>
  );
}

export function ConverterTool({detailed=false}:{detailed?:boolean}={}) {
  const {t,locale}=useLocale();
  const [amount,setAmount]=useState("100");
  const [currency,setCurrency]=useState<FxCode>("USD");
  const [quotes,setQuotes]=useState<FxQuote[]>([]);
  const [status,setStatus]=useState<"loading"|"ready"|"error">("loading");
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    let active=true;
    const controller=new AbortController();
    async function load(){
      setStatus("loading");
      try{
        const response=await fetch("/api/fx",{cache:"no-store",signal:controller.signal});
        if(!response.ok)throw Error("FX unavailable");
        const payload:FxSnapshot=await response.json();
        if(payload.base!=="EUR"||payload.source!=="BCE"||!Array.isArray(payload.quotes))throw Error("Invalid reference");
        const result=normalizeFxRows(payload.quotes.map(item=>({...item,base:"EUR"})));
        if(!result.length)throw Error("No valid references");
        if(active){setQuotes(result);setStatus("ready");}
      }catch{if(active&&!controller.signal.aborted)setStatus("error");}
    }
    void load();
    return ()=>{active=false;controller.abort();};
  },[attempt]);
  const cents=parseEuroCents(amount);
  const quote=quotes.find(item=>item.quote===currency);
  const converted=cents!==null&&quote?new Intl.NumberFormat(locale,{style:"currency",currency}).format(cents/100*quote.rate):"—";
  return (
    <>
    <article className="panel bank-tool" id="converter">
      <div className="tool-head"><h3>{t("Conversor de moedas")}</h3><ArrowLeftRight size={19} strokeWidth={1.7}/></div>
      <p className="tool-caption">{t("EUR para 12 moedas")}</p>
      <div className="tool-fields">
        <label className="tool-field"><span>{t("Montante")}</span><span className="tool-input-wrap"><input aria-label={t("Montante em euros")} inputMode="decimal" value={amount} onChange={event=>setAmount(event.target.value)}/><span>EUR</span></span></label>
        <label className="tool-field"><span>{t("Converter para")}</span><span className="tool-select-wrap"><select value={currency} aria-label={t("Moeda de destino")} onChange={event=>setCurrency(event.target.value as FxCode)}>
          {FX_CODES.map(code=><option key={code} value={code}>{code}</option>)}
        </select><ChevronDown size={15}/></span></label>
      </div>
      <div className="tool-result" aria-live="polite"><span>{t("Valor indicativo")}</span><strong>{converted}</strong></div>
      <div className="tool-note-row">
        <p className="tool-note">{status==="loading"?t("A consultar referências…"):status==="error"?(quote?t("Última referência")+" · "+quote.date:t("Referências indisponíveis")):quote?"ECB · "+quote.date+" · "+t("sem taxas"):t("Sem referência para esta moeda")}</p>
        <button className="tool-refresh" aria-label={t("Atualizar cotação")} title={t("Atualizar cotação")} onClick={()=>setAttempt(value=>value+1)} disabled={status==="loading"}><RefreshCw size={15}/></button>
      </div>
    </article>
    {detailed&&<article className="panel module-panel">
      <div className="tool-head"><h2>{t("Câmbio")}</h2><ArrowLeftRight size={21}/></div>
      <p className="tool-caption">ECB · 1 EUR · {t("EUR para 12 moedas")}</p>
      {quotes.length>0?<div className="module-rate-list">
        {quotes.map(item=><div key={item.quote} className="module-rate-row"><span dir="ltr">{item.quote} · {item.date}</span><strong>{new Intl.NumberFormat(locale,{minimumFractionDigits:2,maximumFractionDigits:5}).format(item.rate)}</strong></div>)}
      </div>:<p className="tool-note">{t(status==="loading"?"A consultar referências…":"Referências indisponíveis")}</p>}
      {status==="error"&&quotes.length>0&&<p className="tool-note">{t("Última referência")}</p>}
    </article>}
    </>
  );
}

export function BenefitsTool({ movements, visible, onToggleVisibility }: { movements: readonly DemoMovement[]; visible:boolean; onToggleVisibility:()=>void }) {
  const {t,eur:euro}=useLocale();
  return (
      <section className="benefits-section" id="benefits" aria-labelledby="benefits-title">
        <div className="section-heading"><h2 id="benefits-title">{t("Os seus benefícios")}</h2><span>{t("Ambiente simulado")}</span></div>
        <div className="benefits-grid">
          <article className="panel benefit-card">
            <div className="benefit-head"><span className="benefit-icon"><Gift size={22} strokeWidth={1.65}/></span><div><h3>WJ Rewards</h3><p>{t("Cashback demonstrativo")}</p></div></div>
            <strong className="benefit-value">{visible ? euro(illustrativeCashback(movements)) : "••••"}</strong>
            <details className="benefit-details"><summary>{t("Regras da simulação")}</summary><p>{t("Estimativa demonstrativa de 1% sobre compras e restauração. Sem crédito ou pagamento real.")}</p></details>
          </article>
          <article className="panel benefit-card">
            <div className="benefit-head"><span className="benefit-icon"><Plane size={22} strokeWidth={1.65}/></span><div><h3>WJ Travel</h3><p>{t("Consulte moedas internacionais")}</p></div></div>
            <strong className="benefit-value">{t("12 moedas")}</strong>
            <Link className="benefit-link" href="/dashboard/exchange">{t("Abrir conversor")} <ArrowUpRight size={15}/></Link>
          </article>
          <article className="panel benefit-card">
            <div className="benefit-head"><span className="benefit-icon"><ShieldCheck size={22} strokeWidth={1.65}/></span><div><h3>WJ Privacy</h3><p>{t("Controle os montantes no ecrã")}</p></div></div>
            <strong className="benefit-value">{visible?t("Visíveis"):t("Ocultos")}</strong>
            <button className="benefit-link" onClick={onToggleVisibility}>{visible?t("Ocultar montantes"):t("Mostrar montantes")} <ArrowUpRight size={15}/></button>
          </article>
        </div>
      </section>
  );
}
