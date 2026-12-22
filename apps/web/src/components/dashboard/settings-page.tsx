"use client";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {ArrowUpRight,Check,Copy,Download,Eye,EyeOff,Globe,KeyRound,LockKeyhole,LogOut,Monitor,Moon,RefreshCw,ShieldCheck,Sun,UserRound,History,Wallet} from "lucide-react";
import {useLocale} from "../../lib/i18n/provider";
import {LANGUAGES} from "../../lib/i18n/locale";
import {BankingError,describeError,postBanking} from "../../lib/banking-client";
import {decodeSettings,preferenceDraft,privateInitials,samePreferences,settingsExport,validName,validPassword,type EventKind,type Preferences} from "../../lib/settings-model";
import {useDashboard} from "./dashboard-shell";
import common from "./debit-cards-page.module.css";
import styles from "./settings-page.module.css";
const eventLabels:Record<EventKind,string>={PREFERENCES_UPDATED:"Preferences updated",PASSWORD_CHANGED:"Password changed",SESSIONS_REVOKED:"All sessions revoked"};
export function SettingsPage(){
 const {t,locale}=useLocale();
 const {snapshot,visible,toggleVisibility,settings,settingsLoading,settingsError,refreshSettings,applySettings,refreshSnapshot}=useDashboard();
 const {identity,account}=snapshot,scope=identity.scopeId,registered=identity.kind==="REGISTERED";
 const [draft,setDraft]=useState<Preferences|null>(settings?preferenceDraft(settings):null);
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(""),[error,setError]=useState("");
 const [security,setSecurity]=useState<"password"|"revoke"|"logout"|null>(null);
 const [current,setCurrent]=useState(""),[next,setNext]=useState(""),[confirm,setConfirm]=useState(""),[showPassword,setShowPassword]=useState(false);
 const [copied,setCopied]=useState(false),lock=useRef(false),mounted=useRef(false),securityRef=useRef<HTMLDivElement|null>(null);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{if(settings)setDraft(preferenceDraft(settings));},[settings]);
 useEffect(()=>{if(security)securityRef.current?.scrollIntoView({block:"nearest"});},[security]);
 const dirty=!!(settings&&draft&&!samePreferences(settings,draft));
 const disabled=busy||settingsLoading||!settings||!draft;
 const datetime=(s:string)=>new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeStyle:"short",timeZone:"UTC",calendar:"gregory"}).format(new Date(s))+" UTC";
 function edit(p:Partial<Preferences>){setDraft(old=>old?{...old,...p}:old);setMessage("");setError("");}
 function clearSecrets(){setCurrent("");setNext("");setConfirm("");setShowPassword(false);}
 function chooseSecurity(mode:typeof security){clearSecrets();setSecurity(mode);setMessage("");setError("");}
 async function save(){
  if(lock.current||disabled||!draft||!dirty||!validName(draft.displayName))return;
  lock.current=true;setBusy(true);setError("");setMessage("");
  const payload={...draft,displayName:draft.displayName.trim()};
  try{
   const result=decodeSettings(await postBanking("settings/save",payload,undefined,scope),scope,identity.kind);
   if(result.version!==payload.version+1||!samePreferences(result,payload))throw Error("Invalid settings receipt");
   if(mounted.current){applySettings(result);setMessage("Settings saved.");}
  }catch(e){if(mounted.current){setError(describeError(e));if(e instanceof BankingError&&e.status===401)void refreshSnapshot();}}
  finally{lock.current=false;if(mounted.current)setBusy(false);}
 }
 async function executeSecurity(){
  if(lock.current||!security)return;
  if(security!=="logout"&&(!registered||!validPassword(current)||security==="password"&&(!validPassword(next)||next!==confirm||next===current)))return;
  const mode=security,payload=mode==="password"?{currentPassword:current,newPassword:next}:mode==="revoke"?{currentPassword:current}:undefined;
  lock.current=true;setBusy(true);setError("");setMessage("");clearSecrets();
  try{
   await postBanking(mode==="logout"?"auth/logout":mode==="password"?"settings/password":"settings/revoke",payload,undefined,scope);
   if(mounted.current){setSecurity(null);await refreshSnapshot();}
  }catch(e){
   if(mounted.current){setError(describeError(e));if(!(e instanceof BankingError)||e.status===401||e.status>=500)await refreshSnapshot();}
  }finally{lock.current=false;if(mounted.current)setBusy(false);}
 }
 async function copyId(){if(!visible||!identity.customerId)return;try{await navigator.clipboard.writeText(identity.customerId);if(mounted.current)setCopied(true);}catch{setError("Could not copy WJ ID.");}}
 function exportData(){
  if(!visible||!settings)return;
  const blob=new Blob([JSON.stringify(settingsExport(settings),null,2)],{type:"application/json"});
  const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="WJ-BANK-settings-simulation.json";a.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 const securityValid=security==="logout"||validPassword(current)&&(security==="revoke"||validPassword(next)&&next===confirm&&next!==current);
 return <div className={common.page}>
  <header className={styles.header}><div><h2>{t("Manage your banking experience")}</h2><p>{t("Personal details, preferences and security in one place.")}</p></div><button className={common.secondary} disabled={busy||settingsLoading} onClick={()=>void refreshSettings()}><RefreshCw size={15}/> {t("Refresh")}</button></header>
  {(settingsError||error)&&<p role="alert" className={styles.notice}>{t(error||settingsError)}</p>}{message&&<p role="status" className={styles.notice}>{t(message)}</p>}
  <div className={styles.topGrid}>
   <section className={"panel "+common.panel+" "+styles.profile}>
    <div className={common.heading}><div><h2>{t("Personal profile")}</h2><p>{t("Private profile · simulation")}</p></div><UserRound size={21}/></div>
    <div className={styles.identity}><span className={styles.avatar}>{privateInitials(settings?.displayName??"",identity.kind)}</span><div><strong dir="auto">{settings?.displayName||t(registered?"Registered customer":"Demo customer")}</strong><span>{t(registered?"Registered customer":"Demo customer")}</span></div></div>
    <div className={styles.row}><span>WJ ID</span><div className={styles.inline}><strong dir="ltr">{registered?(visible?identity.customerId??"—":"••••••"):"—"}</strong>{registered&&identity.customerId&&<button className={common.inlineButton} disabled={!visible} onClick={()=>void copyId()} aria-label={t("Copiar WJ ID")}>{copied?<Check size={16}/>:<Copy size={16}/>}</button>}</div></div>
    <div className={styles.row}><span>{t("Conta")}</span><strong>{account?t(account.status==="ACTIVE"?"Ativa":account.status==="FROZEN"?"Frozen":"Closed"):t("Conta não aberta")}</strong></div>
    <div className={styles.row}><span>{t("Currency")}</span><strong>EUR</strong></div>
    <Link href="/dashboard/account" className={common.inlineButton}>{t("Account details")} <ArrowUpRight size={14}/></Link>
   </section>
   <section className={"panel "+common.panel+" "+styles.session}>
    <div className={common.heading}><div><h2>{t("Session security")}</h2><p>{t("Current signed-in session")}</p></div><ShieldCheck size={21}/></div>
    <div className={styles.sessionState}><span className={styles.dot}/><strong>{t("Active session")}</strong></div>
    <div className={styles.row}><span>{t("Session expires")}</span><strong>{datetime(identity.expiresAt)}</strong></div>
    <div className={styles.row}><span>{t("Authentication")}</span><strong>{t(registered?"Password":"Demo access")}</strong></div>
    <p className={styles.muted}>{t("Session cookies are HttpOnly and protected against cross-site requests.")}</p>
    <button className={common.secondary} disabled={busy} onClick={()=>chooseSecurity("logout")}><LogOut size={16}/> {t("Terminar sessão")}</button>
   </section>
  </div>
  <div className={styles.mainGrid}>
   <section className={"panel "+common.panel}>
    <div className={common.heading}><div><h2>{t("Personal preferences")}</h2><p>{t("Saved to your banking profile")}</p></div><Monitor size={21}/></div>
    {draft?<div className={styles.form}>
      <label className={styles.field}><span>{t("Display name")}</span><input value={draft.displayName} maxLength={96} dir="auto" autoComplete="off" onChange={e=>edit({displayName:e.target.value})} placeholder={t("Choose a fictional name")} disabled={disabled}/><small>{t("Private nickname, up to 48 characters. Do not enter real personal data.")}</small></label>
      <label className={styles.field}><span><Globe size={15}/> {t("Idioma")}</span><select value={draft.locale??""} onChange={e=>edit({locale:(e.target.value||null) as Preferences["locale"]})} disabled={disabled}><option value="">{t("Use device preference")}</option>{LANGUAGES.map(l=><option value={l.locale} key={l.locale} lang={l.locale}>{l.country} · {l.language}</option>)}</select></label>
      <div className={styles.field}><span>{t("Appearance")}</span><div className={styles.themeGrid}>{([{id:null,label:"Use device preference",Icon:Monitor},{id:"dark",label:"Tema escuro",Icon:Moon},{id:"light",label:"Tema claro",Icon:Sun}] as const).map(({id,label,Icon})=><button key={id??"device"} type="button" className={styles.themeChoice} aria-pressed={draft.theme===id} disabled={disabled} onClick={()=>edit({theme:id})}><Icon size={21}/><span>{t(label)}</span>{draft.theme===id&&<Check size={14}/>}</button>)}</div></div>
      <div className={styles.toggleRow}><div><strong>{t("Hide balances on sign-in")}</strong><small>{t("Start each session with financial amounts masked.")}</small></div><button type="button" role="switch" aria-label={t("Hide balances on sign-in")} aria-checked={draft.hideBalances} className={styles.switch} disabled={disabled} onClick={()=>edit({hideBalances:!draft.hideBalances})}><span/></button></div>
      <div className={styles.toggleRow}><div><strong>{t("Current screen privacy")}</strong><small>{t("Changes the current session only.")}</small></div><button className={common.secondary} onClick={toggleVisibility}>{visible?<EyeOff size={15}/>:<Eye size={15}/>} {t(visible?"Ocultar valores":"Mostrar valores")}</button></div>
      <div className={styles.saveRow}><small>{settings?.updatedAt?datetime(settings.updatedAt):t("No preferences saved yet.")}</small><button className={common.secondary} disabled={disabled||!dirty} onClick={()=>settings&&setDraft(preferenceDraft(settings))}>{t("Cancel")}</button><button className={common.primary} disabled={disabled||!dirty||!validName(draft.displayName)} onClick={()=>void save()}><Check size={15}/> {t("Save preferences")}</button></div>
      <p className={styles.muted}>{t("Header language and theme controls change the device view; saved defaults apply again at sign-in.")}</p>
    </div>:<p className={styles.empty}>{t(settingsLoading?"Updating…":"Settings unavailable. Refresh to try again.")}</p>}
   </section>
   <div className={styles.stack}>
    <section className={"panel "+common.panel}>
     <div className={common.heading}><div><h2>{t("Access and security")}</h2><p>{t("Protect your simulated account")}</p></div><LockKeyhole size={21}/></div>
     <div className={styles.securityRow}><span className={styles.icon}><KeyRound size={20}/></span><div><strong>{t("Change password")}</strong><small>{t("Requires your current password and signs out every session.")}</small></div><button className={common.secondary} disabled={!registered||busy} onClick={()=>chooseSecurity("password")}>{t("Change")}</button></div>
     <div className={styles.securityRow}><span className={styles.icon}><ShieldCheck size={20}/></span><div><strong>{t("Sign out all sessions")}</strong><small>{t("Revoke all registered sessions, including this one.")}</small></div><button className={common.secondary} disabled={!registered||busy} onClick={()=>chooseSecurity("revoke")}>{t("Revoke")}</button></div>
     {!registered&&<p className={styles.muted}>{t("Available to registered customers only.")}</p>}
     {security&&<div ref={securityRef} className={styles.securityForm}>
      <h3>{t(security==="password"?"Change password":security==="revoke"?"Sign out all sessions":"Terminar sessão")}</h3>
      <p className={styles.muted}>{t(security==="logout"?"End this session?":"You will need to sign in again.")}</p>
      <form className={styles.form} onSubmit={e=>{e.preventDefault();void executeSecurity();}}>
       {security!=="logout"&&<><label className={styles.field}><span>{t("Current password")}</span><input type={showPassword?"text":"password"} autoComplete="current-password" maxLength={72} value={current} onChange={e=>setCurrent(e.target.value)} required disabled={busy}/></label>
       {security==="password"&&<><label className={styles.field}><span>{t("New password")}</span><input type={showPassword?"text":"password"} autoComplete="new-password" maxLength={72} value={next} onChange={e=>setNext(e.target.value)} required disabled={busy}/><small>{t("12 characters minimum, at most 72 UTF-8 bytes.")}</small></label><label className={styles.field}><span>{t("Confirm new password")}</span><input type={showPassword?"text":"password"} autoComplete="new-password" maxLength={72} value={confirm} onChange={e=>setConfirm(e.target.value)} required disabled={busy}/></label></>}
       <label className={styles.check}><input type="checkbox" checked={showPassword} onChange={e=>setShowPassword(e.target.checked)}/>{t("Show passwords")}</label></>}
       <div className={styles.actions}><button type="button" className={common.secondary} disabled={busy} onClick={()=>chooseSecurity(null)}>{t("Cancel")}</button><button type="submit" className={common.primary} disabled={busy||!securityValid}>{t("Confirm")}</button></div>
      </form>
     </div>}
    </section>
    <section className={"panel "+common.panel}>
     <div className={common.heading}><div><h2>{t("Privacy and data")}</h2><p>{t("Only fictional banking data")}</p></div><Download size={21}/></div>
     <p className={styles.muted}>{t("Download your saved preferences and recent settings activity. This is not a full account data export.")}</p>
     <button className={common.secondary} disabled={!visible||!settings||busy} onClick={exportData}><Download size={16}/> {t("Export settings")}</button>
     <Link href="/dashboard/statement" className={common.inlineButton}><Wallet size={16}/> {t("Extrato")} <ArrowUpRight size={14}/></Link>
    </section>
   </div>
  </div>
  <section className={"panel "+common.panel}>
   <div className={common.heading}><div><h2>{t("Settings activity")}</h2><p>{t("Latest 20 confirmed changes")}</p></div><History size={20}/></div>
   {settings?.events.length?settings.events.map(e=><div className={styles.event} key={e.id}><span className={styles.icon}><ShieldCheck size={17}/></span><strong>{t(eventLabels[e.kind])}</strong><small>{datetime(e.recordedAt)}</small></div>):<p className={styles.empty}>{t(settingsLoading?"Updating…":"No settings activity yet.")}</p>}
  </section>
 </div>;
}
