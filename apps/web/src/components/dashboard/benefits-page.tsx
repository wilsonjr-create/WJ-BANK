"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import {ArrowUpRight,ChevronRight,Gift,Plane,Ticket,ShoppingBag,Coffee,Car,Headphones,Heart,BookOpen,ShieldCheck,Eye,EyeOff,RefreshCw,Search,Copy,Check,Clock3,Wallet,X} from "lucide-react";
import Link from "next/link";
import {useDashboard} from "./dashboard-shell";
import {useLocale} from "../../lib/i18n/provider";
import {BankingError,describeError,postBanking} from "../../lib/banking-client";
import {currencyMinor} from "../../lib/statement-model";
import {CATEGORIES,activity,decodeGrant,decodeProfile,decodeRedemption,definitiveRejection,eligibility,tierProgress,validRedeem,type Category,type GrantKind,type Offer,type OfferCode,type Profile,type RedeemRequest,type Redemption,type Tier,type VoucherStatus} from "../../lib/benefit-model";
import common from "./debit-cards-page.module.css";
import styles from "./benefits-page.module.css";
const offers={
 "WJ-CAF":{name:"Coffee experience",detail:"A fictional café voucher.",icon:Coffee},
 "WJ-RST":{name:"Dining experience",detail:"A fictional restaurant voucher.",icon:Ticket},
 "WJ-MOB":{name:"City mobility",detail:"A fictional local transport voucher.",icon:Car},
 "WJ-BOK":{name:"Reading & lifestyle",detail:"A fictional bookstore voucher.",icon:BookOpen},
 "WJ-DIG":{name:"Digital entertainment",detail:"A fictional entertainment voucher.",icon:Headphones},
 "WJ-LNG":{name:"Airport lounge experience",detail:"A fictional airport lounge voucher.",icon:Plane},
 "WJ-BAG":{name:"Travel essentials",detail:"A fictional travel accessory voucher.",icon:ShoppingBag},
 "WJ-WEL":{name:"Wellbeing experience",detail:"A fictional wellness voucher.",icon:Heart}
} as const;
const categoryNames:Record<Category,string>={TRAVEL:"Travel",DINING:"Dining",SHOPPING:"Shopping",MOBILITY:"Mobility",DIGITAL:"Digital",LIFESTYLE:"Lifestyle"};
const tiers:Record<Tier,string>={1:"Essential",2:"Select",3:"Signature"};
const availabilityText={AVAILABLE:"Redeem",ACCOUNT:"Active account required",ENROLL:"Join WJ Rewards first.",REDEEMED:"Redeemed this month",TIER:"Tier required",POINTS:"Not enough points",LIMIT:"Reward redemption limit reached."};
const statusText:Record<VoucherStatus,string>={ACTIVE:"Active",USED:"Used",EXPIRED:"Expired"};
const keyFor=(scope:string)=>"wjbank.benefits.pending.v1:"+scope;
function readPending(scope:string){try{const p:unknown=JSON.parse(sessionStorage.getItem(keyFor(scope))??"null");return validRedeem(p)?p:null;}catch{return null;}}
function savePending(scope:string,p:RedeemRequest|null){try{if(p)sessionStorage.setItem(keyFor(scope),JSON.stringify(p));else sessionStorage.removeItem(keyFor(scope));return true;}catch{return false;}}
export function BenefitsPage(){
 const {t,locale}=useLocale(),{snapshot,visible,toggleVisibility}=useDashboard(),scope=snapshot.identity.scopeId;
 const [p,setProfile]=useState<Profile|null>(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
 const [category,setCategory]=useState<Category|"ALL">("ALL"),[search,setSearch]=useState(""),[availableOnly,setAvailableOnly]=useState(false),[statusFilter,setStatusFilter]=useState<VoucherStatus|"ALL">("ALL"),[activityFilter,setActivityFilter]=useState<"ALL"|"EARN"|"REDEEM">("ALL");
 const [review,setReview]=useState<Offer|null>(null),[pending,setPending]=useState<RedeemRequest|null>(null),[voucher,setVoucher]=useState<Redemption|null>(null),[useReview,setUseReview]=useState<Redemption|null>(null),[copied,setCopied]=useState<string|null>(null);
 const mounted=useRef(false),generation=useRef(0),lock=useRef(false),reviewRef=useRef<HTMLElement|null>(null),voucherRef=useRef<HTMLDivElement|null>(null);
 useEffect(()=>{if(review)reviewRef.current?.scrollIntoView({block:"nearest",behavior:"auto"});},[review]);
 useEffect(()=>{if(voucher?.id)voucherRef.current?.scrollIntoView({block:"nearest",behavior:"auto"});},[voucher?.id]);
 useEffect(()=>{mounted.current=true;setPending(readPending(scope));return()=>{mounted.current=false;++generation.current;};},[scope]);
 const load=useCallback(async()=>{
  const rev=++generation.current;setLoading(true);setError("");
  try{const data=decodeProfile(await postBanking("benefits/profile",undefined,undefined,scope),scope);if(mounted.current&&rev===generation.current){setProfile(data);setVoucher(old=>old?data.redemptions.find(x=>x.id===old.id)??null:null);}}
  catch(e){if(mounted.current&&rev===generation.current){setProfile(null);setError(describeError(e));}}
  finally{if(mounted.current&&rev===generation.current)setLoading(false);}
 },[scope]);
 useEffect(()=>{void load();const timer=window.setInterval(()=>{if(!lock.current&&document.visibilityState==="visible")void load();},60000);return()=>{++generation.current;window.clearInterval(timer);};},[load,snapshot.capturedAt]);
 const fmt=(n:number)=>new Intl.NumberFormat(locale).format(n),pts=(n:number)=>visible?fmt(n):"••••";
 const date=(v:string)=>new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeZone:"UTC",calendar:"gregory"}).format(new Date(v));
 const dateTime=(v:string)=>new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeStyle:"short",timeZone:"UTC",calendar:"gregory"}).format(new Date(v));
 const progress=p?tierProgress(p.earned):null,disabled=loading||busy||!p||!visible;
 const items=p?.offers.filter(o=>(category==="ALL"||o.category===category)&&(!availableOnly||eligibility(p,o)==="AVAILABLE")&&(!search||[t(offers[o.code].name),o.code,t(categoryNames[o.category])].some(v=>v.toLowerCase().includes(search.toLowerCase()))))??[];
 const vouchers=p?.redemptions.filter(r=>statusFilter==="ALL"||r.status===statusFilter)??[];
 const events=p?activity(p).filter(e=>activityFilter==="ALL"||(activityFilter==="EARN"?e.points>0:e.points<0)):[];
 async function mutate(fn:()=>Promise<void>){
  if(lock.current||!visible)return;lock.current=true;setBusy(true);setMessage("");
  try{await fn();}catch(e){if(mounted.current)setMessage(describeError(e));}
  finally{if(mounted.current){await load();setBusy(false);}lock.current=false;}
 }
 function claim(kind:GrantKind){if(disabled||!p||p.accountStatus!=="ACTIVE"||pending)return;const payload={kind,period:kind==="WELCOME"?null:p.period};void mutate(async()=>{decodeGrant(await postBanking("benefits/claim",payload,undefined,scope),payload);if(mounted.current)setMessage(kind==="WELCOME"?"Welcome points credited.":"Monthly points credited.");});}
 function redeem(req:RedeemRequest){
  if(lock.current||!visible||!validRedeem(req)||pending&&pending.key!==req.key)return;
  if(!savePending(scope,req)){setMessage("Could not secure the pending redemption.");return;}
  setPending(req);setReview(null);
  void mutate(async()=>{
   try{const result=decodeRedemption(await postBanking("benefits/redeem",{...req,points:String(req.points)},undefined,scope),req);savePending(scope,null);if(mounted.current){setPending(null);setVoucher(result);setMessage("Reward redeemed.");}}
   catch(e){if(e instanceof BankingError&&definitiveRejection(e.status,e.code)){savePending(scope,null);if(mounted.current)setPending(null);}throw e;}
  });
 }
 function useVoucher(r:Redemption){if(disabled||r.status!=="ACTIVE"||pending)return;setUseReview(null);void mutate(async()=>{const result=decodeRedemption(await postBanking("benefits/use",{id:r.id},undefined,scope));if(result.id!==r.id||result.key!==r.key||result.status!=="USED")throw Error("Invalid voucher receipt");if(mounted.current){setVoucher(result);setMessage("Demo voucher marked as used.");}});}
 async function copy(r:Redemption){if(!visible||r.status!=="ACTIVE")return;try{await navigator.clipboard.writeText(r.coupon);if(mounted.current)setCopied(r.id);}catch{if(mounted.current)setMessage("Could not copy the demo code.");}}
 function showVoucher(r:Redemption){setVoucher(r);setUseReview(null);setCopied(null);}
 return <div className={common.page}>
  <header className={styles.header}><div><div className={styles.eyebrow}><span/> WJ Rewards</div><h2>{t("Your benefits")}</h2><p>{t("Discover experiences and redeem fictional rewards with loyalty points.")}</p></div><div className={styles.tools}>{p&&<span>{t("Program period")} · {p.period} UTC</span>}<button className={common.secondary} onClick={()=>void load()} disabled={loading||busy}><RefreshCw size={15}/> {t("Refresh")}</button><button className={styles.iconButton} aria-label={visible?t("Hide balance"):t("Show balance")} onClick={()=>{toggleVisibility();setReview(null);setUseReview(null);setVoucher(null);}}>{visible?<Eye size={18}/>:<EyeOff size={18}/>}</button></div></header>
  {error&&<p role="alert" className={styles.notice}>{t(error)}</p>}{message&&<p role="status" className={styles.notice}>{t(message)}</p>}
  {pending&&<section className={"panel "+common.panel+" "+styles.pending}><div><strong>{t("Reward awaiting confirmation")}</strong><p>{t("Retry the same redemption without spending points twice.")}</p>{visible&&<small>{t(offers[pending.offerCode].name)} · {fmt(pending.points)} {t("points")}</small>}</div><button className={common.primary} disabled={busy||!visible} onClick={()=>redeem(pending)}>{t("Confirm pending redemption")}</button></section>}
  <div className={styles.topGrid}>
   <section className={"panel "+common.panel+" "+styles.hero}>
    <div className={styles.membership}><span className={styles.brand}>WJ <b>REWARDS</b></span><span>{p?t(tiers[p.tier]):"—"}</span></div>
    <div className={styles.heroValue}><span>{t("Available points")}</span><strong>{p?pts(p.points):"—"} <small>{t("points")}</small></strong></div>
    <div className={styles.heroMetrics}><div><span>{t("Lifetime earned")}</span><strong>{p?pts(p.earned):"—"}</strong></div><div><span>{t("Points redeemed")}</span><strong>{p?pts(p.spent):"—"}</strong></div><div><span>{t("Active vouchers")}</span><strong>{p?pts(p.activeCount):"—"}</strong></div></div>
    <p><ShieldCheck size={15}/> {t("Points have no cash value and do not affect your account balance.")}</p>
   </section>
   <section className={"panel "+common.panel+" "+styles.tierPanel}>
    <div className={common.heading}><div><h2>{t("Membership tier")}</h2><p>{t("Based on total points earned")}</p></div><Gift size={21}/></div>
    <div className={styles.tierName}><strong>{p?t(tiers[p.tier]):"—"}</strong>{p&&<span>{t("Tier")} {p.tier}/3</span>}</div>
    <div className={styles.track}><span style={{width:(visible&&progress?progress.percent:0)+"%"}}/></div>
    <div className={styles.tierSteps}>{([1,2,3] as const).map(n=><span key={n} data-current={p?.tier===n}>{t(tiers[n])}</span>)}</div>
    <p className={styles.muted}>{progress&&visible?(progress.next===null?t("Highest tier unlocked."):`${fmt(progress.remaining)} ${t("points to the next tier")}`):"—"}</p>
    <details className={styles.terms}><summary>{t("Tier thresholds")}</summary><p>{t("Essential")} · 0<br/>{t("Select")} · {fmt(1600)}<br/>{t("Signature")} · {fmt(2800)} {t("points")}</p></details>
   </section>
   <section className={"panel "+common.panel+" "+styles.earnPanel}>
    <div className={common.heading}><div><h2>{t("Earn points")}</h2><p>{t("Program credits, not cashback")}</p></div><Wallet size={20}/></div>
    <div className={styles.earnRow}><div><strong>{t("Welcome reward")}</strong><small>{t("Once per membership")}</small></div><strong>{fmt(1200)}</strong><button className={common.secondary} disabled={disabled||!!pending||p?.accountStatus!=="ACTIVE"||p?.enrolled} onClick={()=>claim("WELCOME")}>{t(p?.enrolled?"Claimed":"Join")}</button></div>
    <div className={styles.earnRow}><div><strong>{t("Monthly reward")}</strong><small>{p?t("Next period")+" · "+date(p.nextMonthlyAt):"—"}</small></div><strong>{fmt(400)}</strong><button className={common.secondary} disabled={disabled||!!pending||p?.accountStatus!=="ACTIVE"||!p?.enrolled||p?.monthlyClaimed} onClick={()=>claim("MONTHLY")}>{t(p?.monthlyClaimed?"Claimed":"Claim")}</button></div>
    {p?.accountStatus==="NOT_OPEN"&&<Link className={common.inlineButton} href="/dashboard/account">{t("Open account")} <ArrowUpRight size={14}/></Link>}
    {p&&p.accountStatus!=="NOT_OPEN"&&p.accountStatus!=="ACTIVE"&&<p className={styles.muted}>{t("Active account required")}</p>}
    <p className={styles.muted}>{t("One monthly credit per UTC month. No retroactive credits.")}</p>
   </section>
  </div>
  <section className={"panel "+common.panel+" "+styles.catalog}>
   <div className={common.heading}><div><h2>{t("Explore rewards")}</h2><p>{t("All offers are fictional and cannot be used with real merchants.")}</p></div><Gift size={22}/></div>
   <div className={styles.catalogControls}><label className={styles.search}><Search size={16}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder={t("Search rewards")} aria-label={t("Search rewards")}/></label><label className={styles.filterToggle}><input type="checkbox" checked={availableOnly} onChange={e=>setAvailableOnly(e.target.checked)}/>{t("Available to redeem")}</label></div>
   <div className={styles.categories}><button aria-pressed={category==="ALL"} onClick={()=>setCategory("ALL")}>{t("All rewards")}</button>{CATEGORIES.map(c=><button key={c} aria-pressed={category===c} onClick={()=>setCategory(c)}>{t(categoryNames[c])}</button>)}</div>
   <div className={styles.offerGrid}>{items.map(o=>{const Icon=offers[o.code].icon,eligible=p?eligibility(p,o):"ACCOUNT";return <article key={o.code} className={styles.offerCard}>
    <div className={styles.offerTop}><span className={styles.offerIcon}><Icon size={22}/></span><span className={styles.offerCategory}>{t(categoryNames[o.category])}{o.featured&&<span> · {t("Featured")}</span>}</span></div>
    <h3>{t(offers[o.code].name)}</h3><p>{t(offers[o.code].detail)}</p>
    <div className={styles.offerValue}><div><span>{t("Illustrative value")}</span><strong>{currencyMinor(o.valueMinor,locale)}</strong></div><div><span>{t("Points required")}</span><strong>{fmt(o.points)}</strong></div></div>
    <div className={styles.offerFoot}><span>{t(tiers[o.minTier])} · {o.validDays} {t("days")}</span><button className={eligible==="AVAILABLE"?common.primary:common.secondary} disabled={disabled||!!pending||eligible!=="AVAILABLE"} onClick={()=>{setReview(o);setVoucher(null);setUseReview(null);}}>{t(availabilityText[eligible])}{eligible==="AVAILABLE"&&<ChevronRight size={15}/>}</button></div>
   </article>;})}</div>
   {!items.length&&<div className={styles.empty}>{t(loading?"Updating…":"No matching rewards.")}</div>}
  </section>
  {review&&p&&visible&&<section ref={reviewRef} className={"panel "+common.panel+" "+styles.review} aria-label={t("Confirm redemption")}>
   <div className={common.heading}><h2>{t("Confirm redemption")}</h2><button className={common.inlineButton} onClick={()=>setReview(null)} aria-label={t("Cancel")}><X size={16}/></button></div>
   <div><strong>{t(offers[review.code].name)}</strong><p className={styles.muted}>{fmt(review.points)} {t("points")} · {review.validDays} {t("days")} · {t("Fictional voucher")}</p></div>
   <div className={styles.reviewTotals}><span>{t("Points after redemption")}</span><strong>{pts(Math.max(0,p.points-review.points))}</strong></div>
   <button className={common.primary} disabled={disabled||!!pending||eligibility(p,review)!=="AVAILABLE"} onClick={()=>redeem({key:crypto.randomUUID(),offerCode:review.code,points:review.points,period:p.period})}>{t("Confirm simulated redemption")}</button>
  </section>}
  <div className={styles.lowerGrid}>
   <section className={"panel "+common.panel}>
    <div className={common.heading}><div><h2>{t("My vouchers")}</h2><p>{t("Latest 50 redemptions")}</p></div><Ticket size={20}/></div>
    <div className={styles.categories}>{(["ALL","ACTIVE","USED","EXPIRED"] as const).map(x=><button key={x} aria-pressed={statusFilter===x} onClick={()=>setStatusFilter(x)}>{t(x==="ALL"?"All vouchers":statusText[x])}</button>)}</div>
    <div className={styles.voucherList}>{vouchers.map(r=>{const Icon=offers[r.offerCode].icon;return <button key={r.id} className={styles.voucherRow} disabled={!visible} aria-pressed={voucher?.id===r.id} onClick={()=>showVoucher(r)}><span className={styles.offerIcon}><Icon size={18}/></span><span><strong>{t(offers[r.offerCode].name)}</strong><small>{t("Expires")} · {date(r.expiresAt)}</small></span><span className={styles.status} data-status={r.status}>{t(statusText[r.status])}</span><ChevronRight size={15}/></button>;})}</div>
    {!vouchers.length&&<div className={styles.empty}>{t("No vouchers to display.")}</div>}
    {voucher&&visible&&<div ref={voucherRef} className={styles.voucherDetail}>
     <div className={common.heading}><div><h2>{t(offers[voucher.offerCode].name)}</h2><p>{t("Fictional voucher")} · {t(statusText[voucher.status])}</p></div><button className={common.inlineButton} onClick={()=>{setVoucher(null);setUseReview(null);}} aria-label={t("Close")}><X size={16}/></button></div>
     <div className={styles.code} dir="ltr">{voucher.coupon}</div><p className={styles.muted}>{t("Expires")} · {dateTime(voucher.expiresAt)} UTC</p>
     {voucher.status==="ACTIVE"&&<div className={styles.voucherActions}><button className={common.secondary} onClick={()=>void copy(voucher)}>{copied===voucher.id?<Check size={15}/>:<Copy size={15}/>} {t(copied===voucher.id?"Copied":"Copy demo code")}</button><button className={common.primary} disabled={disabled||!!pending} onClick={()=>setUseReview(voucher)}>{t("Mark demo voucher used")}</button></div>}
     {useReview?.id===voucher.id&&<div className={styles.useReview}><span>{t("Mark this fictional voucher as used? This cannot be undone.")}</span><button className={common.primary} disabled={disabled||!!pending} onClick={()=>useVoucher(useReview)}>{t("Confirm use")}</button><button className={common.inlineButton} onClick={()=>setUseReview(null)}>{t("Cancel")}</button></div>}
    </div>}
   </section>
   <section className={"panel "+common.panel}>
    <div className={common.heading}><div><h2>{t("Points activity")}</h2><p>{t("Recent credits and redemptions")}</p></div><Clock3 size={20}/></div>
    <div className={styles.categories}>{(["ALL","EARN","REDEEM"] as const).map(f=><button key={f} aria-pressed={activityFilter===f} onClick={()=>setActivityFilter(f)}>{t(f==="ALL"?"All activity":f==="EARN"?"Points earned":"Points spent")}</button>)}</div>
    {events.map(e=><div className={styles.event} key={e.id}><span className={styles.eventIcon}>{e.points>0?<Gift size={17}/>:<Ticket size={17}/>}</span><div><strong>{e.code?t(offers[e.code as OfferCode].name):t(e.kind==="WELCOME"?"Welcome reward":"Monthly reward")}</strong><small>{date(e.at)}</small></div><strong data-positive={e.points>0}>{visible?(e.points>0?"+":"−")+fmt(Math.abs(e.points)):"••••"}</strong></div>)}
    {!events.length&&<div className={styles.empty}>{t("No activity yet.")}</div>}
   </section>
  </div>
  <section className={"panel "+common.panel}><div className={common.heading}><h2>{t("Program rules")}</h2><ShieldCheck size={20}/></div><div className={styles.rules}><details><summary>{t("How points work")}</summary><p>{t("Earn 1,200 points once, then claim 400 per UTC month. Points never become cash; no points are awarded for transfers or deposits.")}</p></details><details><summary>{t("Voucher conditions")}</summary><p>{t("Each offer can be redeemed once per UTC month. Vouchers expire after their stated validity, are single-use and are not refundable.")}</p></details><details><summary>{t("Simulation only")}</summary><p>{t("No actual partnerships, services, discounts or payouts. All offers and euro values are illustrative.")}</p></details></div></section>
 </div>;
}
