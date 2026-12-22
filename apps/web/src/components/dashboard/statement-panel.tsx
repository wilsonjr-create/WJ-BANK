"use client";
import {useState} from "react";
import Link from "next/link";
import {ArrowUpRight,Search,X} from "lucide-react";
import {useLocale} from "../../lib/i18n/provider";
import {matchesStatementQuery} from "../../lib/dashboard-interaction-model";
import {useDashboard} from "./dashboard-shell";
import {MovementDetails,type Movement} from "./dashboard-widgets";
export function StatementPanel({movements,full=false,transfers=false,limit=3}:{movements:Movement[];full?:boolean;transfers?:boolean;limit?:number}){
  const {t,eur}=useLocale();
  const {visible,snapshot}=useDashboard();
  const [query,setQuery]=useState("");
  const [selected,setSelected]=useState<string|null>(null);
  const data=full?movements.filter(item=>matchesStatementQuery([t(item.name),t(item.category),item.date,visible?eur(Math.abs(item.amount)):""],query)):movements.slice(0,limit);
  const movement=movements.find(item=>item.id===selected);
  return <section className="panel statement">
    <div className="panel-head"><h2>{t(transfers?"Transferências":full?"Extrato":"Movimentos recentes")}</h2>
      {!full&&<Link className="text-button" href="/dashboard/statement">{t("Ver extrato completo")} <ArrowUpRight size={15}/></Link>}
    </div>
    {full&&<div className="statement-toolbar">
      <div className="statement-search"><Search size={17} strokeWidth={1.7}/><input type="search" aria-label={t("Pesquisar movimentos")} placeholder={t("Pesquisar movimentos")} value={query} onChange={event=>setQuery(event.target.value)}/>{query&&<button type="button" className="icon-button" aria-label={t("Limpar pesquisa")} onClick={()=>setQuery("")}><X size={16}/></button>}</div>
      <span className="statement-count" role="status">{data.length} {t(data.length===1?"movimento":"movimentos")}</span>
    </div>}
    <div className="transaction-head"><span>{t("Data")}</span><span>{t("Descrição")}</span><span>{t("Montante")}</span></div>
    {data.length===0&&<p className="statement-empty">{t(full&&query?"Nenhum movimento corresponde à pesquisa.":snapshot.account?"Nenhum movimento registado.":"Aceda à sua conta para consultar movimentos.")}</p>}
    {data.map(item=>{const {date,name,amount,icon:Icon}=item;return <button type="button" className="transaction" key={item.id} onClick={()=>setSelected(item.id)} aria-label={t("Detalhes")+": "+t(name)}>
      <span className="transaction-date">{date}</span>
      <span className="transaction-desc"><span className="transaction-icon"><Icon size={20} strokeWidth={1.7}/></span><span className="transaction-copy"><span>{t(name)}</span><small>{date}</small></span></span>
      <span className={"transaction-value"+(amount>0?" positive":"")}>{visible?(amount>0?"+":"−")+eur(Math.abs(amount)):"••••"}</span>
    </button>;})}
    {movement&&<MovementDetails movement={movement} visible={visible} onClose={()=>setSelected(null)}/>}
  </section>;
}
