"use client";
import {useCallback,useEffect,useRef,useState,type FormEvent} from "react";
import {ArrowLeftRight,ArrowDownUp,RefreshCw,Star,Bell,ChevronRight,Eye,EyeOff,Clock3,Search,ChartNoAxesCombined,ShieldCheck} from "lucide-react";
import {useDashboard} from "./dashboard-shell";
import {useLocale} from "../../lib/i18n/provider";
import {describeError,postBanking} from "../../lib/banking-client";
import {CURRENCIES,FLAGS,decodeMarket,decodeProfile,money,normalizedDecimal,parseMinor,quote,rateUnits,triggered,windowDays,type Currency,type Foreign,type Market,type Profile,type Watch} from "../../lib/exchange-model";
import common from "./debit-cards-page.module.css";
import styles from "./exchange-page.module.css";
const foreign=CURRENCIES.filter((v):v is Foreign=>v!=="EUR");
function Flag({code}:{code:Currency}){return <img className={styles.flag} src={"/flags/"+FLAGS[code]+".svg"} alt="" width={24} height={16}/>;}
export function ExchangePage(){
 const {t,locale}=useLocale(),{snapshot,visible,toggleVisibility}=useDashboard(),scope=snapshot.identity.scopeId;
 const [market,setMarket]=useState<Market|null>(null),[profile,setProfile]=useState<Profile|null>(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [source,setSource]=useState<Currency>("EUR"),[target,setTarget]=useState<Currency>("USD"),[input,setInput]=useState("100"),[selected,setSelected]=useState<Foreign>("USD"),[period,setPeriod]=useState(30),[search,setSearch]=useState(""),[favorites,setFavorites]=useState(false);
 const [alertCurrency,setAlertCurrency]=useState<Foreign>("USD"),[direction,setDirection]=useState<"ABOVE"|"BELOW">("ABOVE"),[threshold,setThreshold]=useState("");
 const pending=useRef<{id:string;fingerprint:string;payload:Record<string,string>}|null>(null),mounted=useRef(false),lock=useRef(false),generation=useRef(0);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;++generation.current;};},[]);
 const load=useCallback(async()=>{
  const g=++generation.current;setLoading(true);setError("");
  const results=await Promise.allSettled([postBanking("exchange/market",undefined,undefined,scope),postBanking("exchange/profile",undefined,undefined,scope)]);
  if(g!==generation.current||!mounted.current)return;
  try{setMarket(results[0].status==="fulfilled"?decodeMarket(results[0].value,scope):null);setProfile(results[1].status==="fulfilled"?decodeProfile(results[1].value,scope):null);if(results.some(r=>r.status==="rejected"))setError(t("Exchange data unavailable."));}
  catch{setMarket(null);setProfile(null);setError(t("Exchange data unavailable."));}
  finally{setLoading(false);}
 },[scope,t]);
 useEffect(()=>{void load();const interval=window.setInterval(()=>{if(!lock.current&&document.visibilityState==="visible")void load();},900000);return()=>{++generation.current;window.clearInterval(interval);};},[load]);
 const latest=market?.days[market.days.length-1],previous=market?.days[(market?.days.length??0)-2],usable=!!market?.usable&&!!latest;
 const known=profile?.watch??[],watch=(c:Foreign)=>known.find(w=>w.currency===c);
 const rate=(v:string|number)=>new Intl.NumberFormat(locale,{maximumFractionDigits:8}).format(Number(v));
 const fmt=(v:string,c:Currency)=>visible?money(v,c,locale):"••••";
 const date=(v:string)=>new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeZone:"UTC",calendar:"gregory"}).format(new Date(v));
 const items=foreign.filter(c=>(!favorites||watch(c)?.favorite)&&(!search||c.toLowerCase().includes(search.toLowerCase())||(new Intl.DisplayNames(locale,{type:"currency"}).of(c)??"").toLowerCase().includes(search.toLowerCase())));
 const amount=parseMinor(input,source),result=usable&&latest&&amount?quote(source,target,amount,latest.rates[source],latest.rates[target]):null;
 const chart=windowDays(market?.days??[],period),values=chart.map(d=>Number(d.rates[selected])),min=Math.min(...values),max=Math.max(...values),spread=max-min||max*.01||1;
 const points=chart.map((d,i)=>{const start=Date.parse(chart[0].day),end=Date.parse(chart[chart.length-1].day);return [20+(end===start?0:(Date.parse(d.day)-start)/(end-start))*560,20+(1-(values[i]-min)/spread)*128];});
 const frozen=loading||busy||!profile;
 const choose=(side:"source"|"target",v:Currency)=>{if(side==="source"){if(v===target)setTarget(source);setSource(v);}else{if(v===source)setSource(target);setTarget(v);}};
 async function mutate(fn:()=>Promise<unknown>,done:string){
  if(lock.current||frozen)return;lock.current=true;setBusy(true);setNotice("");
  try{await fn();if(mounted.current)setNotice(t(done));}
  catch(e){if(mounted.current)setNotice(describeError(e));}
  finally{if(mounted.current){await load();setBusy(false);}lock.current=false;}
 }
 function changeWatch(c:Foreign,update:Partial<Pick<Watch,"favorite"|"direction"|"threshold">>){
  const old=watch(c);void mutate(()=>postBanking("exchange/watch",{currency:c,favorite:old?.favorite??false,direction:old?.direction??null,threshold:old?.threshold??null,version:old?.version??0,...update},undefined,scope),"Preferences saved.");
 }
 function saveAlert(e:FormEvent){e.preventDefault();const v=normalizedDecimal(threshold);if(rateUnits(v)===null){setNotice(t("Enter a valid reference rate."));return;}changeWatch(alertCurrency,{direction,threshold:v});}
 function selectAlert(c:Foreign){setAlertCurrency(c);const w=watch(c);setDirection(w?.direction??"ABOVE");setThreshold(w?.threshold??"");}
 function saveQuote(e:FormEvent){
  e.preventDefault();if(!result||!latest||!amount||!visible||frozen)return;
  const payload={source,target,amountMinor:amount,day:latest.day,sourceRate:latest.rates[source],targetRate:latest.rates[target]},fingerprint=JSON.stringify(payload);
  if(!pending.current||pending.current.fingerprint!==fingerprint){pending.current={id:crypto.randomUUID(),fingerprint,payload};}
  const p=pending.current;void mutate(async()=>{await postBanking("exchange/simulate",{id:p.id,...p.payload},undefined,scope);pending.current=null;},"Simulation saved.");
 }
 return <div className={common.page}>
  <section className={styles.marketHeader}>
   <div><div className={styles.eyebrow}><Flag code="EUR"/> {t("EUR reference market")}</div><h2>{t("Currency exchange")}</h2><p>{t("Daily ECB references. Simulations only; no funds are exchanged.")}</p></div>
   <div className={styles.headerRight}><span className={styles.status}><i data-ready={usable}/>{loading?t("Updating…"):usable?market?.providerUnavailable?t("Cached reference"):t("Reference available"):t("Reference unavailable")}</span>{latest&&<small><Clock3 size={13}/> {date(latest.day)}</small>}<button className={common.secondary} onClick={()=>void load()} disabled={loading||busy}><RefreshCw size={15}/> {t("Refresh")}</button></div>
  </section>
  {error&&<p role="alert" className={styles.notice}>{error}</p>}{notice&&<p role="status" className={styles.notice}>{t(notice)}</p>}
  <div className={styles.topGrid}>
   <section className={"panel "+common.panel+" "+styles.converter}>
    <div className={common.heading}><div><h2>{t("Currency converter")}</h2><p>{t("Compare and simulate a conversion.")}</p></div><button className={common.inlineButton} onClick={toggleVisibility} aria-label={visible?t("Hide balance"):t("Show balance")}>{visible?<Eye size={18}/>:<EyeOff size={18}/>}</button></div>
    <form className={styles.form} onSubmit={saveQuote}>
     <label className={styles.exchangeField}><span>{t("You send")}</span><div><Flag code={source}/><select value={source} onChange={e=>choose("source",e.target.value as Currency)} aria-label={t("Source currency")} disabled={busy}>{CURRENCIES.map(c=><option key={c}>{c}</option>)}</select><input aria-label={t("Amount")} inputMode="decimal" value={visible?input:"••••"} onChange={e=>setInput(e.target.value)} disabled={!visible||busy} maxLength={12}/></div></label>
     <div className={styles.swapLine}><span>{latest&&usable?"1 "+source+" = "+rate(Number(latest.rates[target])/Number(latest.rates[source]))+" "+target:"—"}</span><button type="button" className={styles.iconButton} aria-label={t("Swap currencies")} onClick={()=>{setSource(target);setTarget(source);}} disabled={busy}><ArrowDownUp size={17}/></button></div>
     <label className={styles.exchangeField}><span>{t("You receive (estimated)")}</span><div><Flag code={target}/><select value={target} onChange={e=>choose("target",e.target.value as Currency)} aria-label={t("Target currency")} disabled={busy}>{CURRENCIES.map(c=><option key={c}>{c}</option>)}</select><output>{result?fmt(result.receivedMinor,target):"—"}</output></div></label>
     <div className={styles.fee}><span>{t("Simulated fee")} · 0.5%</span><strong>{result?fmt(result.feeMinor,source):"—"}</strong></div>
     <button className={common.primary} disabled={frozen||!visible||!result} type="submit">{t("Save simulation")} <ChevronRight size={16}/></button>
     <p className={common.footerNote}><ShieldCheck size={15}/><span>{t("Your bank balance will not change.")}</span></p>
    </form>
   </section>
   <section className={"panel "+common.panel+" "+styles.chart}>
    <div className={common.heading}><div><h2>{t("Reference rate history")}</h2><p><Flag code="EUR"/> EUR / <Flag code={selected}/> {selected}</p></div><div className={styles.periods}>{[7,30,90,365].map(n=><button key={n} aria-pressed={n===period} onClick={()=>setPeriod(n)}>{n}d</button>)}</div></div>
    <div className={styles.chartValue}><strong>{latest?rate(latest.rates[selected]):"—"}</strong><span>{t("per")} 1 EUR</span></div>
    {points.length>0?<><div className={styles.plot}><svg viewBox="0 0 600 170" role="img" aria-label={t("Reference rate history")} preserveAspectRatio="none">{[20,62,105,148].map(y=><line key={y} x1="20" x2="580" y1={y} y2={y} stroke="var(--line)"/>)}<polyline points={points.map(p=>p.join(",")).join(" ")} fill="none" stroke="var(--steel)" strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>{points.length===1&&<circle cx={points[0][0]} cy={points[0][1]} r="4" fill="var(--steel)"/>}</svg><div className={styles.axis}><span>{date(chart[0].day)}</span><span>{date(chart[chart.length-1].day)}</span></div></div><div className={styles.range}><span>{t("Low")} <strong>{rate(min)}</strong></span><span>{t("High")} <strong>{rate(max)}</strong></span><span>{chart.length} {t("observations")}</span></div></>:<div className={styles.empty}><ChartNoAxesCombined size={26}/>{t("No reference history available.")}</div>}
   </section>
  </div>
  <div className={styles.bottomGrid}>
   <section className={"panel "+common.panel}>
    <div className={common.heading}><div><h2>{t("Currency directory")}</h2><p>{t("Reference rates for 1 EUR")}</p></div><button className={common.secondary} aria-pressed={favorites} onClick={()=>setFavorites(v=>!v)}><Star size={15} fill={favorites?"currentColor":"none"}/>{t("Favorites")}</button></div>
    <label className={styles.search}><Search size={16}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder={t("Search currency")} aria-label={t("Search currency")}/></label>
    <div className={styles.tableHeader}><span>{t("Currency")}</span><span>{t("Rate")}</span><span>{t("Change")}</span><span/></div>
    <div className={styles.rows}>{items.map(c=>{const change=latest&&previous?(Number(latest.rates[c])/Number(previous.rates[c])-1)*100:null;return <div key={c} className={styles.rateRow} data-selected={c===selected}>
     <button className={styles.currencyName} onClick={()=>{setSelected(c);setTarget(source===c?"EUR":c);selectAlert(c);}}><Flag code={c}/><span><strong>{c}</strong><small>{new Intl.DisplayNames(locale,{type:"currency"}).of(c)}</small></span></button>
     <strong>{latest?rate(latest.rates[c]):"—"}</strong><span className={styles.change} data-direction={change===null?"none":change>=0?"up":"down"}>{change===null?"—":new Intl.NumberFormat(locale,{style:"percent",maximumFractionDigits:2,signDisplay:"exceptZero"}).format(change/100)}</span>
     <button className={styles.iconButton} disabled={frozen} aria-pressed={!!watch(c)?.favorite} aria-label={t("Favorites")+" "+c} onClick={()=>changeWatch(c,{favorite:!watch(c)?.favorite})}><Star size={17} fill={watch(c)?.favorite?"currentColor":"none"}/></button>
    </div>;})}{items.length===0&&<p className={styles.empty}>{t("No matching currencies.")}</p>}</div>
   </section>
   <div className={styles.side}>
    <section className={"panel "+common.panel}>
     <div className={common.heading}><div><h2>{t("Rate alerts")}</h2><p>{t("Thresholds are checked when reference rates are loaded.")}</p></div><Bell size={19}/></div>
     <form className={styles.form} onSubmit={saveAlert}><div className={styles.alertGrid}><label className={common.field}><span>{t("Currency")}</span><select value={alertCurrency} onChange={e=>selectAlert(e.target.value as Foreign)} disabled={frozen}>{foreign.map(c=><option key={c}>{c}</option>)}</select></label><label className={common.field}><span>{t("Condition")}</span><select value={direction} onChange={e=>setDirection(e.target.value as "ABOVE"|"BELOW")} disabled={frozen}><option value="ABOVE">{t("At or above")}</option><option value="BELOW">{t("At or below")}</option></select></label></div>
      <label className={common.field}><span>{t("Target rate")} · 1 EUR</span><div className={common.inputWrap}><input value={threshold} onChange={e=>setThreshold(e.target.value)} inputMode="decimal" maxLength={16} placeholder="1.10" disabled={frozen}/></div></label><button className={common.secondary} disabled={frozen||rateUnits(normalizedDecimal(threshold))===null}>{t("Save alert")}</button></form>
     {known.filter(w=>w.direction).map(w=><div key={w.currency} className={styles.alertRow}><div><strong><Flag code={w.currency}/> {w.currency} {w.direction==="ABOVE"?"≥":"≤"} {rate(w.threshold!)}</strong><small>{usable&&triggered(w,latest)?t("Threshold reached"):t("Monitoring")}</small></div><button className={common.inlineButton} disabled={frozen} onClick={()=>changeWatch(w.currency,{direction:null,threshold:null})}>{t("Remove")}</button></div>)}
    </section>
    <section className={"panel "+common.panel}>
     <div className={common.heading}><div><h2>{t("Simulation history")}</h2><p>{t("Last 50 saved simulations")}</p></div><ArrowLeftRight size={18}/></div>
     {profile?.simulations.length?profile.simulations.map(s=><div className={styles.historyRow} key={s.id}><div><strong><Flag code={s.source}/> {s.source} / <Flag code={s.target}/> {s.target}</strong><small>{date(s.day)} · {t("Simulated fee")} {fmt(s.feeMinor,s.source)}</small></div><div><strong>{fmt(s.receivedMinor,s.target)}</strong><small>{fmt(s.amountMinor,s.source)}</small></div></div>):<div className={styles.empty}>{t("No saved simulations.")}</div>}
    </section>
   </div>
  </div>
 </div>;
}
