"use client";
import {createContext,useContext,useEffect,useRef,useState,useReducer,useCallback,type Dispatch,type SetStateAction,type ReactNode} from "react";
import Link from "next/link";
import {usePathname,useRouter} from "next/navigation";
import {ArrowLeftRight,ChartNoAxesCombined,ChevronDown,CreditCard,Gift,House,Menu,PiggyBank,ReceiptText,Search,Settings,Target,Users,Wallet,X,type LucideIcon} from "lucide-react";
import {useBanking,postBanking,describeError,type Banking} from "../../lib/banking-client";
import {decodeTransferReceipt,type PendingTransfer,type TransferReceipt,type Snapshot} from "../../lib/banking-model";
import {DASHBOARD_GROUPS,SETTINGS,dashboardPath,sectionFromPath,sectionTitle,type DashboardSectionId} from "../../lib/dashboard-navigation";
import {usePockets} from "../../lib/pocket-client";
import {initialCreditDemo,creditDemoReducer,creditUsedMinor,type CreditState,type CreditAction} from "../../lib/credit-card-demo";
import {initialDebitDemo,debitDemoReducer,type DebitDemoState,type DebitDemoAction} from "../../lib/debit-card-demo";
import {CREDIT_LIMIT,INITIAL_CREDIT_USED} from "../../lib/services-model";
import {useLocale} from "../../lib/i18n/provider";
import {decodeSettings,privateInitials,type SettingsProfile} from "../../lib/settings-model";
import {BankBrand} from "../bank-brand";
import {ExchangeBoard} from "../exchange-board";
import {ThemeToggle} from "../theme-toggle";
import {LanguageMenu} from "../language-menu";
import {ProfileDialog} from "../banking-dialogs";
import {useDashboardMotion} from "../dashboard-motion";
import {SessionGate} from "./session-gate";

const icons:Record<DashboardSectionId,LucideIcon>={
  overview:House,account:Wallet,"debit-cards":CreditCard,credit:CreditCard,
  transfers:ArrowLeftRight,recipients:Users,statement:ReceiptText,pockets:PiggyBank,
  goals:Target,spending:ChartNoAxesCombined,exchange:ArrowLeftRight,investments:ChartNoAxesCombined,
  benefits:Gift,settings:Settings
};
type DashboardContextValue={
  snapshot:Snapshot;
  refreshSnapshot:()=>Promise<Snapshot|null>;
  visible:boolean;toggleVisibility:()=>void;
  settings:SettingsProfile|null;settingsLoading:boolean;settingsError:string;refreshSettings:()=>Promise<void>;applySettings:(profile:SettingsProfile)=>void;
  creditUsed:number;creditDemo:CreditState;dispatchCredit:Dispatch<CreditAction>;
  pocketDirectory:ReturnType<typeof usePockets>;
  debitDemo:DebitDemoState;dispatchDebit:Dispatch<DebitDemoAction>;
  openProfile:(mode?:"profile"|"receive")=>void;
  openTransfer:(reference?:string)=>void;
  transferSelection:{reference:string;sequence:number}|null;consumeTransferSelection:(sequence:number)=>void;
  executeTransfer:(operation:PendingTransfer)=>Promise<TransferReceipt>;
  notify:(message:string)=>void;
};
const DashboardContext=createContext<DashboardContextValue|null>(null);
export function useDashboard(){
  const context=useContext(DashboardContext);
  if(!context)throw Error("Dashboard context unavailable");
  return context;
}
export function DashboardGate({children}:{children:ReactNode}){
  const banking=useBanking();
  const router=useRouter();
  useEffect(()=>{if(banking.state.status==="guest")router.replace("/");},[banking.state.status,router]);
  if(banking.state.status!=="ready"||!banking.state.snapshot)
    return <SessionGate offline={banking.state.status==="offline"} onRetry={()=>void banking.refresh()}/>;
  // The keyed scope clears all account-local presentation state on identity changes.
  return <DashboardShell key={banking.state.snapshot.identity.scopeId} banking={banking} snapshot={banking.state.snapshot}>{children}</DashboardShell>;
}
function DashboardShell({banking,snapshot,children}:{banking:Banking;snapshot:Snapshot;children:ReactNode}){
  const {t,setLocale}=useLocale();
  const pathname=usePathname();
  const section=sectionFromPath(pathname);
  // Mask values until this identity's stored privacy default has been fetched.
  const [visible,setVisible]=useState(false);
  const [settings,setSettings]=useState<SettingsProfile|null>(null);
  const [settingsLoading,setSettingsLoading]=useState(true),[settingsError,setSettingsError]=useState("");
  const settingsGeneration=useRef(0),settingsMounted=useRef(false),initialSettings=useRef(false);
  const localeSetter=useRef(setLocale);localeSetter.current=setLocale;
  const scope=snapshot.identity.scopeId,kind=snapshot.identity.kind;
  const applySettings=useCallback((profile:SettingsProfile)=>{
    if(!settingsMounted.current||profile.scopeId!==scope||profile.kind!==kind)return;
    setSettings(profile);setSettingsError("");setVisible(!profile.hideBalances);
    if(profile.locale)localeSetter.current(profile.locale);
    if(profile.theme)document.documentElement.dataset.theme=profile.theme;
  },[scope,kind]);
  const refreshSettings=useCallback(async()=>{
    const rev=++settingsGeneration.current;setSettingsLoading(true);setSettingsError("");
    try{
      const result=decodeSettings(await postBanking("settings/profile",undefined,undefined,scope),scope,kind);
      if(!settingsMounted.current||rev!==settingsGeneration.current)return;
      if(!initialSettings.current){initialSettings.current=true;applySettings(result);}else setSettings(result);
    }catch(e){if(settingsMounted.current&&rev===settingsGeneration.current)setSettingsError(describeError(e));}
    finally{if(settingsMounted.current&&rev===settingsGeneration.current)setSettingsLoading(false);}
  },[scope,kind,applySettings]);
  useEffect(()=>{settingsMounted.current=true;void refreshSettings();return()=>{settingsMounted.current=false;++settingsGeneration.current;};},[refreshSettings]);
  const [creditDemo,dispatchCredit]=useReducer(creditDemoReducer,snapshot.capturedAt,date=>initialCreditDemo(date,CREDIT_LIMIT,INITIAL_CREDIT_USED));
  const creditUsed=creditUsedMinor(creditDemo);
  const pocketDirectory=usePockets(snapshot.identity.scopeId,snapshot.account?.accountId,snapshot.capturedAt);
  const [debitDemo,dispatchDebit]=useReducer(debitDemoReducer,undefined,initialDebitDemo);
  const [menuOpen,setMenuOpen]=useState(false);
  const [notice,setNotice]=useState("");
  const [profile,setProfile]=useState<"profile"|"receive"|null>(null);
  const [transferSelection,setTransferSelection]=useState<{reference:string;sequence:number}|null>(null);
  const transferSequence=useRef(0);
  const router=useRouter();
  const contentRef=useRef<HTMLDivElement>(null);
  const account=snapshot.account;
  useDashboardMotion(contentRef);
  function openProfile(mode:"profile"|"receive"="profile"){setMenuOpen(false);setProfile(mode);}
  function openTransfer(reference=""){
    setMenuOpen(false);
    setTransferSelection({reference,sequence:++transferSequence.current});
    if(section!=="transfers")router.push("/dashboard/transfers");
  }
  function consumeTransferSelection(sequence:number){setTransferSelection(current=>current?.sequence===sequence?null:current);}
  async function executeTransfer(operation:PendingTransfer){
    const scope=snapshot.identity.scopeId;
    return banking.mutate(async()=>decodeTransferReceipt(await postBanking("transfers",{recipientRef:operation.recipientRef,amountMinor:operation.amountMinor},operation.key,scope),operation));
  }
  useEffect(()=>{setMenuOpen(false);setProfile(null);setNotice("");},[pathname]);
  useEffect(()=>{
    if(!notice)return;
    const timer=window.setTimeout(()=>setNotice(""),4500);
    return()=>window.clearTimeout(timer);
  },[notice]);
  useEffect(()=>{
    if(!menuOpen)return;
    const escape=(event:KeyboardEvent)=>{if(event.key==="Escape")setMenuOpen(false);};
    window.addEventListener("keydown",escape);
    return()=>window.removeEventListener("keydown",escape);
  },[menuOpen]);
  useEffect(()=>{
    const shortcut=(event:KeyboardEvent)=>{
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="k"&&!document.querySelector("dialog[open]")){
        event.preventDefault();
        if(!profile){setMenuOpen(false);router.push("/dashboard/recipients");}
      }
    };
    window.addEventListener("keydown",shortcut);
    return()=>window.removeEventListener("keydown",shortcut);
  },[profile,section,snapshot,account]);
  const context:DashboardContextValue={snapshot,refreshSnapshot:banking.refresh,visible,toggleVisibility:()=>setVisible(value=>!value),settings,settingsLoading,settingsError,refreshSettings,applySettings,creditUsed,creditDemo,dispatchCredit,pocketDirectory,debitDemo,dispatchDebit,openProfile,openTransfer,transferSelection,consumeTransferSelection,executeTransfer,notify:setNotice};
  const title=t(section?sectionTitle(section):"A sua conta");
  function navLink(item:{id:DashboardSectionId;label:string}){
    const Icon=icons[item.id];
    return <Link key={item.id} href={dashboardPath(item.id)} className={section===item.id?"active":undefined} aria-current={section===item.id?"page":undefined} onClick={()=>setMenuOpen(false)}><Icon size={18} strokeWidth={1.75}/><span>{t(item.label)}</span></Link>;
  }
  return <DashboardContext.Provider value={context}>
    <div className="shell" data-wj-view="dashboard" data-wj-section={section??"unknown"}>
      {menuOpen&&<button className="overlay" aria-label={t("Fechar menu")} onClick={()=>setMenuOpen(false)}/>}
      <aside className={"sidebar"+(menuOpen?" open":"")} aria-label={t("Menu principal")}>
        <Link className="brand-link" href="/dashboard" aria-label={t("WJ Bank — Visão geral")} onClick={()=>setMenuOpen(false)}><BankBrand/></Link>
        <nav className="grouped-nav">
          {DASHBOARD_GROUPS.map(group=><div className="nav-group" key={group.label}><div className="nav-group-label">{t(group.label)}</div>{group.sections.map(navLink)}</div>)}
        </nav>
        <Link className={"sidebar-settings"+(section==="settings"?" active":"")} href={dashboardPath(SETTINGS.id)} aria-current={section==="settings"?"page":undefined} onClick={()=>setMenuOpen(false)}><Settings size={20} strokeWidth={1.6}/> {t(SETTINGS.label)}</Link>
      </aside>
      <main id="dashboard-main">
        <header className="topbar">
          <div className="mobile-brand"><button className="icon-button" aria-label={t("Abrir menu")} aria-expanded={menuOpen} onClick={()=>setMenuOpen(true)}><Menu size={22}/></button><BankBrand/></div>
          <h1>{title}</h1>
          <div className="header-tools">
            <button className="header-search" aria-label={t("Pesquisar utilizador")} onClick={()=>{setMenuOpen(false);router.push("/dashboard/recipients");}}><Search size={19} strokeWidth={1.7}/><span>{t("Pesquisar utilizador")}</span><kbd>Ctrl K</kbd></button>
            <Link className="header-shortcut" href="/dashboard/pockets"><PiggyBank size={18} strokeWidth={1.7}/> <span>{t("Cofrinhos")}</span></Link>
            <Link className="header-shortcut" href="/dashboard/credit"><CreditCard size={18} strokeWidth={1.7}/> <span>{t("Crédito")}</span></Link>
          </div>
          <ExchangeBoard/>
          <div className="topbar-controls"><button className="theme-toggle mobile-search" aria-label={t("Pesquisar utilizador")} onClick={()=>{setMenuOpen(false);router.push("/dashboard/recipients");}}><Search size={18} strokeWidth={1.7}/></button><LanguageMenu compact/><ThemeToggle/><button className="profile" aria-label={t("Perfil")} onClick={()=>openProfile()}><span>{privateInitials(settings?.displayName??"",snapshot.identity.kind)}</span><ChevronDown size={16}/></button></div>
        </header>
        <div className={"content"+(section==="overview"?"":" dashboard-module")} ref={contentRef}>
          <h1 className="mobile-title">{title}</h1>
          <div className="simulation" role="status"><span className="simulation-dot" aria-hidden="true"/>{t("Simulação bancária")} · {t(snapshot.identity.kind==="DEMO"?"sessão demo":"cliente registado")} · {t("sem dinheiro real")}</div>
          {children}
        </div>
      </main>
      {profile&&<ProfileDialog banking={banking} receive={profile==="receive"} onClose={()=>setProfile(null)}/>}
      {notice&&<div className="notification" role="status"><span>{t(notice)}</span><button className="icon-button" aria-label={t("Fechar aviso")} onClick={()=>setNotice("")}><X size={18}/></button></div>}
    </div>
  </DashboardContext.Provider>;
}
