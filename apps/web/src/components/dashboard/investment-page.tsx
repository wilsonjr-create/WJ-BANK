"use client";
import {useCallback,useEffect,useRef,useState,type FormEvent} from "react";
import {ArrowDownLeft,ArrowUpRight,ChartNoAxesCombined,Eye,EyeOff,RefreshCw,Search,ShieldCheck,Wallet,ChevronRight,Layers,Globe2,Landmark,Cpu,Coins,TrendingUp,CheckCircle2,X} from "lucide-react";
import {useDashboard} from "./dashboard-shell";
import {useLocale} from "../../lib/i18n/provider";
import {BankingError,describeError,postBanking} from "../../lib/banking-client";
import {currencyMinor} from "../../lib/statement-model";
import {ASSETS,CATEGORIES,allocation,decodePortfolio,decodeTrade,definitiveRejection,orderPreview,periodPoints,riskScore,validOrder,type AssetCode,type Category,type Order,type Portfolio,type Point,type Side,type Trade} from "../../lib/investment-model";
import common from "./debit-cards-page.module.css";
import styles from "./investment-page.module.css";
const assets={ "SIM-GLB":{name:"Global Equity Tracker",icon:Globe2}, "SIM-EUR":{name:"European Equity Tracker",icon:Layers},"SIM-BND":{name:"Euro Bond Basket",icon:Landmark},"SIM-TEC":{name:"Technology Basket",icon:Cpu},"SIM-GLD":{name:"Gold Reference Basket",icon:Coins},"SIM-LIQ":{name:"Euro Liquidity Basket",icon:Wallet} } as const;
const categoryNames:Record<Category,string>={ETF:"ETFs",EQUITY:"Equities",BOND:"Bonds",COMMODITY:"Commodities",CASH:"Liquidity"};
const colors:Record<Category,string>={ETF:"#a3c2d2",EQUITY:"#638ea8",BOND:"#8eaea5",COMMODITY:"#a5a3bd",CASH:"#738491"};
function storageKey(scope:string){return "wjbank.investment.pending.v1:"+scope;}
function readPending(scope:string){try{const raw=sessionStorage.getItem(storageKey(scope));if(!raw)return null;const p:unknown=JSON.parse(raw);return validOrder(p)?p:null;}catch{return null;}}
function persistPending(scope:string,p:Order|null){try{if(p)sessionStorage.setItem(storageKey(scope),JSON.stringify(p));else sessionStorage.removeItem(storageKey(scope));return true;}catch{return false;}}
function Plot({points,visible,label,empty,locale}:{points:Point[];visible:boolean;label:string;empty:string;locale:string}){
 const [hover,setHover]=useState<number|null>(null);
 useEffect(()=>{setHover(null);},[points.length,points[0]?.day,points[points.length-1]?.day,label]);
 if(!visible||!points.length)return <div className={styles.empty}><ChartNoAxesCombined size={25}/>{empty}</div>;
 const values=points.map(p=>Number(p.minor)),min=Math.min(...values),max=Math.max(...values),span=max-min||Math.max(max*.01,1);
 const xy=values.map((v,i)=>[16+(points.length===1 ? .5 : i/(points.length-1))*568,16+(1-(v-min)/span)*126]);
 const active=hover===null?xy.length-1:Math.min(hover,xy.length-1);
 const dt=(v:string)=>new Intl.DateTimeFormat(locale,{month:"short",day:"numeric",timeZone:"UTC"}).format(new Date(v));
 return <div className={styles.plot}>
  <div className={styles.plotReadout}><strong>{currencyMinor(points[active].minor,locale)}</strong><span>{dt(points[active].day)}</span></div>
  <svg viewBox="0 0 600 160" preserveAspectRatio="none" role="img" aria-label={label} onPointerMove={e=>{const r=e.currentTarget.getBoundingClientRect();if(r.width)setHover(Math.max(0,Math.min(points.length-1,Math.round(((e.clientX-r.left)/r.width*600-16)/568*(points.length-1)))));}} onPointerLeave={()=>setHover(null)}>
   {[16,58,100,142].map(y=><line key={y} x1="16" x2="584" y1={y} y2={y} stroke="var(--line)"/>)}
   {xy.length>1&&<><polygon points={"16,142 "+xy.map(p=>p.join(",")).join(" ")+" 584,142"} fill="var(--steel)" opacity=".07"/><polyline points={xy.map(p=>p.join(",")).join(" ")} fill="none" stroke="var(--steel)" strokeWidth="2.3" vectorEffect="non-scaling-stroke"/></>}
   <line x1={xy[active][0]} x2={xy[active][0]} y1="16" y2="142" stroke="var(--muted)" strokeDasharray="3 4"/><circle cx={xy[active][0]} cy={xy[active][1]} r="4" fill="var(--steel)"/>
  </svg>
  <div className={styles.axis}><span>{dt(points[0].day)}</span><span>{dt(points[points.length-1].day)}</span></div>
 </div>;
}
export function InvestmentPage(){
 const {t,locale}=useLocale(),{snapshot,visible,toggleVisibility,refreshSnapshot}=useDashboard(),scope=snapshot.identity.scopeId;
 const [data,setData]=useState<Portfolio|null>(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [selected,setSelected]=useState<AssetCode>("SIM-GLB"),[period,setPeriod]=useState(30),[mode,setMode]=useState<"portfolio"|"market">("portfolio"),[filter,setFilter]=useState<Category|"ALL">("ALL"),[search,setSearch]=useState("");
 const [side,setSide]=useState<Side>("BUY"),[quantity,setQuantity]=useState("1"),[review,setReview]=useState<Order|null>(null),[pending,setPending]=useState<Order|null>(null),[receipt,setReceipt]=useState<Trade|null>(null),[historyFilter,setHistoryFilter]=useState<"ALL"|Side>("ALL");
 const lock=useRef(false),gen=useRef(0),mounted=useRef(false);
 useEffect(()=>{mounted.current=true;setPending(readPending(scope));return()=>{mounted.current=false;++gen.current;};},[scope]);
 const load=useCallback(async()=>{
  const g=++gen.current;setLoading(true);setError("");
  try{const p=decodePortfolio(await postBanking("investments/portfolio",undefined,undefined,scope),scope);if(g===gen.current&&mounted.current)setData(p);}
  catch(e){if(g===gen.current&&mounted.current){setError(describeError(e));setData(null);}}
  finally{if(g===gen.current&&mounted.current)setLoading(false);}
 },[scope]);
 useEffect(()=>{void load();const timer=window.setInterval(()=>{if(!lock.current&&document.visibilityState==="visible")void load();},60000);return()=>{++gen.current;window.clearInterval(timer);};},[load,snapshot.capturedAt]);
 const fmt=(v:string)=>visible?currencyMinor(v,locale):"••••";
 const date=(v:string)=>new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeZone:"UTC",calendar:"gregory"}).format(new Date(v));
 const number=(n:number)=>new Intl.NumberFormat(locale,{maximumFractionDigits:1}).format(n);
 const percentage=(v:number)=>new Intl.NumberFormat(locale,{style:"percent",maximumFractionDigits:2,signDisplay:"exceptZero"}).format(v);
 const asset=data?.assets.find(a=>a.code===selected),profile=data?allocation(data):[],risk=data?riskScore(data):null;
 const preview=data&&asset?orderPreview(data,asset,side,quantity):null;
 const disabled=busy||loading||!visible||!!pending||!data;
 const select=(code:AssetCode)=>{setSelected(code);setMode("market");setReview(null);setNotice("");};
 function prepare(e:FormEvent){e.preventDefault();if(disabled||!asset||!data||!preview)return;setReview({key:crypto.randomUUID(),code:asset.code,side,units:preview.units,quoteDay:data.quoteDay,priceMinor:asset.priceMinor});setReceipt(null);setNotice("");}
 async function execute(order:Order){
  if(lock.current||!visible||!validOrder(order))return;
  if(pending&&pending.key!==order.key)return;
  if(!persistPending(scope,order)){setNotice("Could not secure the pending order. Enable session storage and retry.");return;}
  lock.current=true;setBusy(true);setPending(order);setReview(null);setNotice("");setReceipt(null);
  try{
   const r=decodeTrade(await postBanking("investments/order",{...order,units:String(order.units)},undefined,scope),order);
   persistPending(scope,null);if(mounted.current){setPending(null);setReceipt(r);setNotice("Order executed.");}
   await refreshSnapshot();
  }catch(e){
   if(e instanceof BankingError&&definitiveRejection(e.status,e.code)){persistPending(scope,null);if(mounted.current)setPending(null);}
   if(mounted.current)setNotice(describeError(e));
  }finally{if(mounted.current){await load();setBusy(false);}lock.current=false;}
 }
 const items=data?.assets.filter(a=>(filter==="ALL"||a.category===filter)&&(!search||[a.code,t(assets[a.code].name),t(categoryNames[a.category])].some(s=>s.toLowerCase().includes(search.toLowerCase()))))??[];
 const positions=data?.assets.filter(a=>a.units>0)??[];
 const chartPoints=periodPoints(mode==="portfolio"?data?.history??[]:asset?.history??[],period);
 return <div className={common.page}>
  <header className={styles.header}><div><div className={styles.kicker}><span/> {t("Investment sandbox")}</div><h2>{t("Your investment portfolio")}</h2><p>{t("Manage a simulated portfolio in euros. Assets and prices are fictional.")}</p></div><div className={styles.actions}>{data&&<span>{t("Quote date")} · {date(data.quoteDay)} UTC</span>}<button className={common.secondary} onClick={()=>void load()} disabled={loading||busy}><RefreshCw size={15}/> {t("Refresh")}</button><button className={styles.iconButton} aria-label={visible?t("Hide balance"):t("Show balance")} onClick={()=>{toggleVisibility();setReview(null);}}>{visible?<Eye size={18}/>:<EyeOff size={18}/>}</button></div></header>
  {error&&<div role="alert" className={styles.notice}>{t(error)}</div>}{notice&&<div role="status" className={styles.notice}>{t(notice)}</div>}
  {pending&&<section className={"panel "+common.panel+" "+styles.pending}><div><strong>{t("Order awaiting confirmation")}</strong><p>{t("Retry the same order safely. No second debit will be made.")}</p>{visible&&<span>{t(assets[pending.code].name)} · {t(pending.side==="BUY"?"Buy":"Sell")} · {number(pending.units)} {t("units")}</span>}</div><button className={common.primary} disabled={busy||!visible} onClick={()=>void execute(pending)}>{t("Confirm pending order")}</button></section>}
  <div className={styles.summary}>
   <section className={"panel "+common.panel+" "+styles.hero}><div className={common.heading}><div><span>{t("Portfolio value")}</span><strong className={styles.big}>{data?fmt(data.valueMinor):"—"}</strong></div><TrendingUp size={25}/></div><div className={styles.summaryLine}><span>{t("Invested cost")}</span><strong>{data?fmt(data.basisMinor):"—"}</strong></div><div className={styles.summaryLine}><span>{t("Available cash")}</span><strong>{data?fmt(data.availableMinor):"—"}</strong></div></section>
   <section className={"panel "+common.panel+" "+styles.stat}><span>{t("Unrealized return")}</span><strong data-sign={data&&Number(data.unrealizedMinor)<0?"loss":"gain"}>{data?fmt(data.unrealizedMinor):"—"}</strong><small>{data&&visible&&Number(data.basisMinor)>0?percentage(Number(data.unrealizedMinor)/Number(data.basisMinor)):"—"} · {t("Open positions")}</small></section>
   <section className={"panel "+common.panel+" "+styles.stat}><span>{t("Realized return")}</span><strong data-sign={data&&Number(data.realizedMinor)<0?"loss":"gain"}>{data?fmt(data.realizedMinor):"—"}</strong><small>{t("Closed units, net of cost basis")}</small></section>
   <section className={"panel "+common.panel+" "+styles.stat}><span>{t("Portfolio risk")}</span><strong>{visible&&risk!==null?number(risk)+" / 5":"—"}</strong><div className={styles.riskTrack}>{[1,2,3,4,5].map(n=><i key={n} data-active={visible&&risk!==null&&n<=Math.ceil(risk)}/>)}</div><small>{t("Illustrative weighted score")}</small></section>
  </div>
  <div className={styles.analytics}>
   <section className={"panel "+common.panel+" "+styles.chartPanel}>
    <div className={common.heading}><div><h2>{mode==="portfolio"?t("Portfolio evolution"):asset?t(assets[asset.code].name):t("Asset price")}</h2><p>{mode==="portfolio"?t("Daily position value, including purchases and sales."):t("Fictional daily reference price")}</p></div><div className={styles.tabs}>{[7,30,90].map(d=><button key={d} aria-pressed={period===d} onClick={()=>setPeriod(d)}>{d}d</button>)}</div></div>
    <div className={styles.switchTabs}><button aria-pressed={mode==="portfolio"} onClick={()=>setMode("portfolio")}>{t("Portfolio")}</button><button aria-pressed={mode==="market"} onClick={()=>setMode("market")}>{t("Asset price")}</button></div>
    <Plot points={chartPoints} visible={mode==="market"||visible} label={t(mode==="portfolio"?"Portfolio evolution":"Asset price")} empty={t(chartPoints.length?"Value hidden":"No portfolio history yet.")} locale={locale}/>
   </section>
   <section className={"panel "+common.panel+" "+styles.allocation}>
    <div className={common.heading}><div><h2>{t("Asset allocation")}</h2><p>{t("Current portfolio composition")}</p></div><Layers size={20}/></div>
    {data&&profile.length&&visible?<><div className={styles.bar} role="img" aria-label={t("Asset allocation")}>{profile.map(a=><i key={a.category} style={{background:colors[a.category],width:(Number(a.minor)/Number(data.valueMinor)*100)+"%"}}/>)}</div>{profile.map(a=><div key={a.category} className={styles.allocationRow}><span><i style={{background:colors[a.category]}}/>{t(categoryNames[a.category])}</span><div><strong>{fmt(a.minor)}</strong><small>{percentage(Number(a.minor)/Number(data.valueMinor)).replace(/^\+/,"")}</small></div></div>)}</>:<div className={styles.empty}>{t(visible?"No open positions.":"Value hidden")}</div>}
   </section>
  </div>
  <div className={styles.marketGrid}>
   <section className={"panel "+common.panel}>
    <div className={common.heading}><div><h2>{t("Explore assets")}</h2><p>{t("Six fictional instruments across five asset classes.")}</p></div><ChartNoAxesCombined size={20}/></div>
    <div className={styles.filters}><label className={styles.search}><Search size={15}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder={t("Search assets")} aria-label={t("Search assets")}/></label><select aria-label={t("Category")} value={filter} onChange={e=>setFilter(e.target.value as Category|"ALL")}><option value="ALL">{t("All assets")}</option>{CATEGORIES.map(c=><option key={c} value={c}>{t(categoryNames[c])}</option>)}</select></div>
    <div className={styles.marketHead}><span>{t("Asset")}</span><span>{t("Price")}</span><span>{t("Change")}</span><span/></div>
    {items.map(a=>{const Icon=assets[a.code].icon,change=Number(a.priceMinor)/Number(a.previousMinor)-1;return <button key={a.code} className={styles.assetRow} aria-pressed={selected===a.code} onClick={()=>select(a.code)}><span className={styles.assetName}><span className={styles.assetIcon}><Icon size={20}/></span><span><strong>{t(assets[a.code].name)}</strong><small>{a.code} · {t(categoryNames[a.category])}</small></span></span><strong>{currencyMinor(a.priceMinor,locale)}</strong><span data-sign={change<0?"loss":"gain"}>{percentage(change)}</span><ChevronRight size={15}/></button>;})}
    {!items.length&&<div className={styles.empty}>{t(loading?"Updating…":"No matching assets.")}</div>}
   </section>
   <section id="investment-order" className={"panel "+common.panel+" "+styles.ticket}>
    <div className={common.heading}><div><h2>{t("Order ticket")}</h2><p>{asset?t(assets[asset.code].name):"—"}</p></div><ShieldCheck size={20}/></div>
    <div className={styles.switchTabs}><button aria-pressed={side==="BUY"} onClick={()=>{setSide("BUY");setReview(null);}} disabled={busy||!!pending}>{t("Buy")}</button><button aria-pressed={side==="SELL"} onClick={()=>{setSide("SELL");setReview(null);}} disabled={busy||!!pending}>{t("Sell")}</button></div>
    <form className={styles.form} onSubmit={prepare}><label className={common.field}><span>{t("Asset")}</span><select value={selected} onChange={e=>select(e.target.value as AssetCode)} disabled={busy||!!pending}>{ASSETS.map(c=><option key={c} value={c}>{t(assets[c].name)}</option>)}</select></label><div className={styles.summaryLine}><span>{t("Price per unit")}</span><strong>{asset?currencyMinor(asset.priceMinor,locale):"—"}</strong></div>
     <label className={common.field}><span>{t("Quantity (whole units)")}</span><div className={common.inputWrap}><input inputMode="numeric" maxLength={5} value={visible?quantity:"••••"} onChange={e=>{setQuantity(e.target.value);setReview(null);}} disabled={disabled}/><button type="button" className={common.inlineButton} disabled={disabled||!asset||!data} onClick={()=>{if(!asset||!data)return;const maxUnits=Math.floor(100000000/Number(asset.priceMinor));setQuantity(String(Math.min(10000,maxUnits,side==="SELL"?asset.units:Math.floor(Number(data.availableMinor)/Number(asset.priceMinor)))));setReview(null);}}>{t("Max")}</button></div></label>
     <div className={styles.summaryLine}><span>{t("Units held")}</span><strong>{asset&&visible?number(asset.units):"—"}</strong></div><div className={styles.summaryLine}><span>{t("Order total")}</span><strong>{preview?fmt(preview.grossMinor):"—"}</strong></div><div className={styles.summaryLine}><span>{t("Commission")}</span><strong>{currencyMinor("0",locale)}</strong></div><div className={styles.summaryLine}><span>{t("Cash after order")}</span><strong>{preview?fmt(preview.cashAfterMinor):"—"}</strong></div>
     {side==="SELL"&&preview&&<div className={styles.summaryLine}><span>{t("Estimated realized return")}</span><strong>{fmt(preview.realizedMinor)}</strong></div>}
     <button className={common.primary} disabled={disabled||!preview}>{t("Review order")} <ArrowUpRight size={16}/></button>
     <p className={common.footerNote}><ShieldCheck size={15}/><span>{t("Orders use simulated account funds only.")}</span></p>
     {!preview&&data&&visible&&<small className={styles.muted}>{t("Check your cash, units and order limits.")}</small>}
    </form>
    {review&&visible&&<div className={styles.review} role="region" aria-label={t("Confirm order")}><div className={common.heading}><h2>{t("Confirm order")}</h2><button className={common.inlineButton} onClick={()=>setReview(null)} aria-label={t("Cancel")}><X size={16}/></button></div><strong>{t(review.side==="BUY"?"Buy":"Sell")} · {t(assets[review.code].name)}</strong><span>{number(review.units)} {t("units")} × {currencyMinor(review.priceMinor,locale)} · {date(review.quoteDay)}</span><strong>{fmt(String(BigInt(review.priceMinor)*BigInt(review.units)))}</strong><button className={common.primary} disabled={busy||loading||!!pending} onClick={()=>void execute(review)}>{t("Confirm simulated order")}</button></div>}
    {receipt&&visible&&<div className={styles.review}><CheckCircle2 size={18}/><strong>{t("Order executed.")}</strong><span>{t(receipt.side==="BUY"?"Buy":"Sell")} · {receipt.code} · {number(receipt.units)} {t("units")}</span><strong>{fmt(receipt.grossMinor)}</strong><small>{receipt.id}</small></div>}
   </section>
  </div>
  <section className={"panel "+common.panel}>
   <div className={common.heading}><div><h2>{t("My positions")}</h2><p>{t("Holdings, cost basis and current valuation.")}</p></div><Wallet size={20}/></div>
   <div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>{t("Asset")}</th><th>{t("Units")}</th><th>{t("Average cost")}</th><th>{t("Market value")}</th><th>{t("Unrealized return")}</th><th/></tr></thead><tbody>{positions.map(a=>{const pnl=BigInt(a.valueMinor)-BigInt(a.basisMinor);return <tr key={a.code}><td><strong>{t(assets[a.code].name)}</strong><small>{a.code} · {t("Risk")} {a.risk}/5</small></td><td>{visible?number(a.units):"••••"}</td><td>{fmt(String((BigInt(a.basisMinor)*BigInt(2)+BigInt(a.units))/(BigInt(a.units)*BigInt(2))))}</td><td>{fmt(a.valueMinor)}</td><td data-sign={pnl<BigInt(0)?"loss":"gain"}>{fmt(String(pnl))}</td><td><button className={common.inlineButton} disabled={!visible||busy||!!pending} onClick={()=>{select(a.code);setSide("SELL");setQuantity("1");document.getElementById("investment-order")?.scrollIntoView({behavior:"smooth",block:"nearest"});}}>{t("Sell")}</button></td></tr>;})}</tbody></table></div>
   {!positions.length&&<div className={styles.empty}>{t("No open positions.")}</div>}
  </section>
  <section className={"panel "+common.panel}>
   <div className={common.heading}><div><h2>{t("Order history")}</h2><p>{t("Latest 50 orders")} · {data?data.totalTrades:"—"}</p></div><div className={styles.tabs}>{(["ALL","BUY","SELL"] as const).map(s=><button key={s} aria-pressed={historyFilter===s} onClick={()=>setHistoryFilter(s)}>{t(s==="ALL"?"All orders":s==="BUY"?"Buy":"Sell")}</button>)}</div></div>
   <div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>{t("Asset")}</th><th>{t("Order")}</th><th>{t("Units")}</th><th>{t("Total")}</th><th>{t("Date")}</th></tr></thead><tbody>{data?.trades.filter(x=>historyFilter==="ALL"||x.side===historyFilter).map(x=><tr key={x.id}><td><strong>{t(assets[x.code].name)}</strong><small>{visible?x.id.slice(0,8):"••••"}</small></td><td className={styles.sideLabel}>{x.side==="BUY"?<ArrowUpRight size={15}/>:<ArrowDownLeft size={15}/>} {t(x.side==="BUY"?"Buy":"Sell")}</td><td>{visible?number(x.units):"••••"}</td><td>{fmt(x.grossMinor)}</td><td>{date(x.recordedAt)}</td></tr>)}</tbody></table></div>
   {!data?.trades.some(x=>historyFilter==="ALL"||x.side===historyFilter)&&<div className={styles.empty}>{t("No orders to display.")}</div>}
  </section>
 </div>;
}
