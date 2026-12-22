"use client";
import Link from "next/link";
import {useRouter} from "next/navigation";
import {ArrowDownLeft,ArrowLeftRight,ArrowUpRight,ChartNoAxesCombined,CreditCard,Eye,EyeOff,Gift,Nfc,PiggyBank,ReceiptText,Target,Users} from "lucide-react";
import {useLocale} from "../../lib/i18n/provider";
import {exactMinor} from "../../lib/banking-model";
import {CREDIT_LIMIT} from "../../lib/services-model";
import {dashboardPath,type DashboardSectionId} from "../../lib/dashboard-navigation";
import {BankBrand} from "../bank-brand";
import {AnimatedEuro} from "../dashboard-motion";
import {SettingsPage} from "./settings-page";
import {BenefitsPage} from "./benefits-page";
import {InvestmentPage} from "./investment-page";
import {ExchangePage} from "./exchange-page";
import {SpendingPage} from "./spending-page";
import {GoalsPage} from "./goals-page";
import {PocketsPage} from "./pockets-page";
import {currencyMinor} from "../../lib/statement-model";
import {useDashboard} from "./dashboard-shell";
import {StatementPage} from "./statement-page";
import {StatementPanel} from "./statement-panel";
import {AccountPage} from "./account-page";
import {RecipientsPage} from "./recipients-page";
import {TransfersPage} from "./transfers-page";
import {CreditCardsPage} from "./credit-cards-page";
import {DebitCardsPage} from "./debit-cards-page";
import {BalanceChart,movementView,type Movement} from "./dashboard-widgets";

const future="Será disponibilizado nas próximas fases do ambiente bancário simulado.";
const actions=[
  {name:"Transferir",icon:ArrowUpRight},
  {name:"Pagar",icon:ReceiptText},
  {name:"Receber",icon:ArrowDownLeft},
  {name:"Câmbio",icon:ArrowLeftRight}
] as const;
function AccountSummary(){
  const {t,eur}=useLocale();
  const router=useRouter();
  const {snapshot,visible,toggleVisibility,creditUsed,openProfile,notify}=useDashboard();
  const account=snapshot.account;
  return <section className="account-row" aria-label={t("Saldo e ações da conta")}>
    <div className="account-balances">
      <div className="balance">
        <div className="balance-label">{t("Saldo disponível")} <button className="icon-button" aria-label={t(visible?"Ocultar valores":"Mostrar valores")} onClick={toggleVisibility}>{visible?<Eye size={19}/>:<EyeOff size={19}/>}</button></div>
        <div className="amount">{visible?account?eur(exactMinor(account.balanceMinor)):"—":"••••••"}</div>
        <div className="iban">{account?t("Referência simulada")+" · "+(visible?"•••• "+account.publicRef.slice(-4):"••••"):t("Conta não aberta")}{!account&&<button className="text-button" onClick={()=>openProfile()}>{t("Aceder")} <ArrowUpRight size={13}/></button>}</div>
      </div>
      <div className="credit-overview">
        <div className="credit-overview-label"><span>{t("Crédito demonstrativo")}</span><Link href="/dashboard/credit" className="credit-overview-link" aria-label={t("Gerir cartão de crédito")}><ArrowUpRight size={16} strokeWidth={1.7}/></Link></div>
        <div className="credit-overview-value">{visible?<AnimatedEuro cents={CREDIT_LIMIT-creditUsed}/>:"••••••"}</div>
        <div className="credit-overview-meta">{t("Limite total")}: {visible?eur(CREDIT_LIMIT):"••••"}</div>
      </div>
    </div>
    <div className="actions">
      {actions.map(({icon:Icon,name})=><button key={name} onClick={()=>{
        if(name==="Câmbio")router.push("/dashboard/exchange");
        else if(name==="Transferir")router.push("/dashboard/transfers");
        else if(name==="Receber")openProfile("receive");
        else notify(future);
      }}><span className="action-icon"><Icon size={23} strokeWidth={1.8}/></span><span>{t(name)}</span></button>)}
    </div>
  </section>;
}
function DebitCard(){
  const {t}=useLocale();
  return <section className="panel card-panel" aria-label={t("Ilustração de cartão, não emitido")}>
    <div className="bank-card" onPointerMove={event=>{
      if(event.pointerType!=="mouse"||window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;
      const rect=event.currentTarget.getBoundingClientRect();
      if(rect.width<=0||rect.height<=0)return;
      event.currentTarget.style.setProperty("--reflection-x",((event.clientX-rect.left)/rect.width*100).toFixed(1)+"%");
      event.currentTarget.style.setProperty("--reflection-y",((event.clientY-rect.top)/rect.height*100).toFixed(1)+"%");
      event.currentTarget.dataset.reflection="active";
    }} onPointerLeave={event=>{delete event.currentTarget.dataset.reflection;}}>
      <div className="card-head"><BankBrand/></div>
      <div className="card-chip-row" aria-hidden="true"><span className="card-chip"/><Nfc size={22} strokeWidth={1.45}/></div>
      <div className="card-foot"><span>•••• 7843</span><span className="card-product">DEBIT · DEMO</span></div>
    </div>
  </section>;
}
function ChartPanel(){
  const {t}=useLocale();
  const {snapshot,visible}=useDashboard();
  return <section className="panel chart-panel" aria-label={t("Evolução do saldo")}><BalanceChart hidden={!visible} snapshot={snapshot}/></section>;
}
function QuickLinks({movements}:{movements:Movement[]}){
  const {t,eur,locale}=useLocale();
  const {visible,pocketDirectory,creditUsed}=useDashboard();
  const links=[
    {id:"pockets",icon:PiggyBank,label:"Cofrinhos",value:visible?(pocketDirectory.data?currencyMinor(pocketDirectory.data.reservedMinor,locale):"—"):"••••"},
    {id:"credit",icon:CreditCard,label:"Cartão de crédito",value:visible?eur(CREDIT_LIMIT-creditUsed):"••••"},
    {id:"goals",icon:Target,label:"Objetivos",value:t("Planeie uma meta em euros")},
    {id:"spending",icon:ChartNoAxesCombined,label:"Despesas",value:t("Análise de despesas")},
    {id:"exchange",icon:ArrowLeftRight,label:"Câmbio",value:t("12 moedas")},
    {id:"benefits",icon:Gift,label:"Benefícios",value:"WJ Rewards"}
  ] as const;
  return <section className="dashboard-quick-links" aria-label={t("Mais serviços bancários")}>
    <div className="section-heading"><h2>{t("Mais serviços bancários")}</h2></div>
    <div className="dashboard-shortcuts-grid">
      {links.map(({id,icon:Icon,label,value})=><Link href={dashboardPath(id)} className="panel dashboard-shortcut-card" key={id}><span className="shortcut-icon"><Icon size={20} strokeWidth={1.7}/></span><span className="shortcut-copy"><strong>{t(label)}</strong><small>{value}</small></span><ArrowUpRight size={16}/></Link>)}
    </div>
  </section>;
}
export function DashboardSection({section}:{section:DashboardSectionId}){
  const {t,locale,eur}=useLocale();
  const {snapshot,visible,toggleVisibility}=useDashboard();
  const data=snapshot.movements.map(item=>movementView(item,locale));
  switch(section){
    case "overview":return <><AccountSummary/><DebitCard/><StatementPanel key="overview" movements={data}/><ChartPanel/><QuickLinks movements={data}/></>;
    case "account":return <AccountPage/>;
    case "debit-cards":return <DebitCardsPage/>;
    case "credit":return <CreditCardsPage/>;
    case "transfers":return <TransfersPage/>;
    case "recipients":return <RecipientsPage/>;
    case "statement":return <StatementPage/>;
    case "pockets":return <PocketsPage/>;
    case "goals":return <GoalsPage/>;
    case "spending":return <SpendingPage/>;
    case "exchange":return <ExchangePage/>;
    case "investments":return <InvestmentPage/>;
    case "benefits":return <BenefitsPage/>;
    case "settings":return <SettingsPage/>;
    default:{const exhaustive:never=section;return exhaustive;}
  }
}
