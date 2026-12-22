"use client";
import {useEffect,useRef,useState,type ReactNode} from "react";
import Image from "next/image";
import {ArrowDown,ArrowRight,ChevronRight,Menu,Nfc,X} from "lucide-react";
import {BankBrand} from "./bank-brand";
import {LanguageMenu} from "./language-menu";
import {useLocale} from "../lib/i18n/provider";
import {postBanking,describeError,type Banking} from "../lib/banking-client";
import styles from "./marketing-landing.module.css";

const sections=[
  {id:"business",label:"Empresas"},
  {id:"personal",label:"Pessoal"},
  {id:"payments",label:"Pagamentos"},
  {id:"cards",label:"Cartões"},
  {id:"exchange",label:"Câmbio"}
] as const;
type SectionId=typeof sections[number]["id"];
type Access="login"|"register";
const rates=[
  [{code:"USD",flag:"us",value:1.08},{code:"GBP",flag:"gb",value:.85},{code:"BRL",flag:"br",value:6.10},{code:"CHF",flag:"ch",value:.94},{code:"JPY",flag:"jp",value:166}],
  [{code:"CAD",flag:"ca",value:1.47},{code:"AUD",flag:"au",value:1.65},{code:"CNY",flag:"cn",value:7.82},{code:"SEK",flag:"se",value:11.29},{code:"NOK",flag:"no",value:11.70}]
];
function DemoRates(){
  const {locale,t}=useLocale();
  const [group,setGroup]=useState(0);
  const [hover,setHover]=useState(false);
  const [focus,setFocus]=useState(false);
  useEffect(()=>{
    if(hover||focus||window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;
    const timer=window.setInterval(()=>{if(document.visibilityState==="visible")setGroup(g=>(g+1)%rates.length);},7000);
    return()=>clearInterval(timer);
  },[hover,focus]);
  const number=new Intl.NumberFormat(locale,{minimumFractionDigits:2,maximumFractionDigits:2});
  return <div className={styles.fxBoard} onMouseEnter={()=>setHover(true)} onMouseLeave={()=>setHover(false)} onFocusCapture={()=>setFocus(true)} onBlurCapture={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setFocus(false);}}>
    <div className={styles.fxHeader}><span>{t("Cotações simuladas")}</span><strong dir="ltr"><Image src="/flags/eu.svg" alt="" width={23} height={17} unoptimized/> 1 EUR</strong></div>
    <div className={styles.fxRows} key={group} aria-live="off">
      {rates[group].map(rate=><div key={rate.code} className={styles.fxRow}><span dir="ltr"><Image src={"/flags/"+rate.flag+".svg"} alt="" width={25} height={18} unoptimized/>{rate.code}</span><strong>{number.format(rate.value)}</strong></div>)}
    </div>
    <div className={styles.fxFooter}><span>{t("Valores ilustrativos, não são taxas de mercado.")}</span><div><button aria-label={t("Próximo grupo")} onClick={()=>setGroup(g=>(g+1)%rates.length)}><ChevronRight size={17}/></button></div></div>
  </div>;
}
function Cards(){
  return <div className={styles.cardScene} aria-hidden="true" dir="ltr">
    {(["credit","debit"] as const).map((type,index)=><div key={type} className={styles.productCard+" "+(index===0?styles.creditCard:styles.debitCard)}><div className={styles.cardTop}><BankBrand/><span>{type.toUpperCase()}</span></div><div className={styles.chipLine}><span className={styles.chip}/><Nfc size={25} strokeWidth={1.5}/></div><div className={styles.cardBottom}><span>•••• {index===0?"9156":"7843"}</span><span>DEMO</span></div></div>)}
  </div>;
}
function Photo({name,alt,hero=false}:{name:string;alt:string;hero?:boolean}){
  return <div className={styles.photo}><Image src={"/marketing/"+name+".jpg"} fill sizes="100vw" alt={alt} priority={hero} className={styles.image}/><div className={styles.shade}/></div>;
}
export function MarketingLanding({banking,onAccess}:{banking:Banking;onAccess:(mode:Access)=>void}){
  const {t}=useLocale();
  const [active,setActive]=useState<SectionId>("business");
  const [navOpen,setNavOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const lock=useRef(false);
  const scroll=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const root=scroll.current;if(!root)return;
    const observer=new IntersectionObserver(entries=>{
      const best=entries.filter(e=>e.isIntersecting).sort((a,b)=>b.intersectionRatio-a.intersectionRatio)[0];
      if(best&&sections.some(s=>s.id===best.target.id))setActive(best.target.id as SectionId);
    },{root,threshold:[.4,.55,.75]});
    root.querySelectorAll("section[data-scene]").forEach(el=>observer.observe(el));
    return()=>observer.disconnect();
  },[]);
  async function demo(){
    if(lock.current)return;
    lock.current=true;setBusy(true);setMessage("");
    try{
      if(banking.state.status==="offline"){const current=await banking.refresh();if(current)return;}
      await banking.mutate(async()=>{const session=await postBanking("auth/demo") as {scopeId:string};await postBanking("accounts/primary",undefined,undefined,session.scopeId);});
    }catch(e){setMessage(describeError(e));}
    finally{lock.current=false;setBusy(false);}
  }
  const buttons=<div className={styles.ctas}><button className={styles.primary} onClick={()=>onAccess("register")}>{t("Criar conta")}<ArrowRight size={17}/></button><button className={styles.secondary} disabled={busy||banking.state.status==="loading"} onClick={()=>void demo()}>{t(busy?"A processar…":"Experimentar a demo")}</button></div>;
  function scene(id:SectionId,photo:string,alt:string,title:string,description:string,actions:ReactNode,extra?:ReactNode){
    return <section id={id} data-scene className={styles.scene} aria-labelledby={id+"-title"}>
      <Photo name={photo} alt={t(alt)} hero={id==="business"}/>
      <div className={styles.sceneInner}><div className={styles.copy}>{id==="business"?<h1 id={id+"-title"}>{t(title)}</h1>:<h2 id={id+"-title"}>{t(title)}</h2>}<p>{t(description)}</p>{actions}{extra}</div></div>
      <a className={styles.next} href={"#"+sections[(sections.findIndex(s=>s.id===id)+1)%sections.length].id} aria-label={t("Próxima secção")}><ArrowDown size={20} strokeWidth={1.6}/></a>
    </section>;
  }
  return <div ref={scroll} className={styles.landing} data-wj-view="marketing">
    <header className={styles.header}>
      <a className={styles.brand} href="#business" aria-label="WJ BANK"><BankBrand/></a>
      <button className={styles.mobileMenu} aria-label={t("Menu principal")} aria-expanded={navOpen} onClick={()=>setNavOpen(open=>!open)}>{navOpen?<X size={23}/>:<Menu size={23}/>}</button>
      <nav className={styles.nav+(navOpen?" "+styles.open:"")} aria-label={t("Menu principal")}>
        {sections.map(s=><a key={s.id} href={"#"+s.id} aria-current={active===s.id?"location":undefined} onClick={()=>setNavOpen(false)}>{t(s.label)}</a>)}
      <div className={styles.mobileAccess}><button className={styles.register} onClick={()=>onAccess("register")}>{t("Criar conta")}</button><button className={styles.secondary} disabled={busy||banking.state.status==="loading"} onClick={()=>void demo()}>{t("Demo")}</button></div>
      </nav>
      <div className={styles.headerActions}><LanguageMenu/><button className={styles.login} onClick={()=>onAccess("login")}>{t("Entrar")}</button><button className={styles.register} onClick={()=>onAccess("register")}>{t("Criar conta")}</button><button className={styles.headerDemo} disabled={busy||banking.state.status==="loading"} onClick={()=>void demo()}>{t("Demo")}</button></div>
    </header>
    <div className={styles.slides} role="main">
      {scene("business","business","Homem a trabalhar num escritório","A banca para o seu negócio.","Uma visão mais clara das finanças do seu negócio, reunida num só lugar. Explore saldos, acompanhe movimentos e experimente transferências em euros numa experiência bancária simulada, sem movimentar dinheiro real.",buttons,<span className={styles.disclaimer}>{t("Ambiente simulado · sem dinheiro real")}</span>)}
      {scene("personal","personal","Mulher no banco traseiro de um carro a utilizar o telemóvel","O seu banco, onde estiver.","No caminho para o trabalho ou entre compromissos, tenha a sua conta sempre à mão. Consulte o saldo, acompanhe os movimentos e simule transferências em euros diretamente no seu navegador, com fundos fictícios.",buttons)}
      {scene("payments","payments","Pagamento por aproximação numa cafetaria","Pague por aproximação.","Do café da manhã às pequenas compras do quotidiano, imagine a simplicidade de pagar com um gesto. Este conceito demonstra como uma carteira digital poderia tornar os pagamentos mais naturais, sem realizar transações reais.",<div className={styles.walletNote}><strong>Apple Pay / Google Pay</strong><span>{t("Conceito ilustrativo · não integrado")}</span></div>)}
      <section id="cards" data-scene className={styles.scene+" "+styles.cardSlide} aria-labelledby="cards-title"><div className={styles.sceneInner+" "+styles.split}><div className={styles.copy}><h2 id="cards-title">{t("Os cartões WJ.")}</h2><p>{t("Dois cartões, uma identidade distinta. Descubra como o débito e a gestão de um limite de crédito demonstrativo se poderiam integrar na sua conta em euros, sem emissão de cartões, concessão de crédito ou cobranças reais.")}</p>{buttons}</div><Cards/></div><a className={styles.next} href="#exchange" aria-label={t("Próxima secção")}><ArrowDown size={20}/></a></section>
      <section id="exchange" data-scene className={styles.scene+" "+styles.exchangeSlide} aria-labelledby="exchange-title"><Photo name="exchange" alt={t("Terminal de aeroporto internacional")}/><div className={styles.sceneInner+" "+styles.split}><div className={styles.copy}><h2 id="exchange-title">{t("O mundo em euros.")}</h2><p>{t("Viajar, comprar ou compreender o valor do seu dinheiro além-fronteiras começa pela moeda. Compare as principais divisas internacionais a partir do euro, num painel dinâmico com taxas ilustrativas para explorar o câmbio sem risco financeiro.")}</p><div className={styles.ctas}><button className={styles.primary} onClick={()=>onAccess("login")}>{t("Entrar")}<ArrowRight size={17}/></button><button className={styles.secondary} onClick={()=>onAccess("register")}>{t("Criar conta")}</button><button className={styles.secondary} disabled={busy} onClick={()=>void demo()}>{t("Demo")}</button></div></div><DemoRates/></div><footer className={styles.footer}><BankBrand/><span>{t("Ambiente simulado · sem dinheiro real")}</span></footer></section>
    </div>
    {message&&<div className={styles.error} role="alert"><span>{t(message)}</span><button onClick={()=>setMessage("")} aria-label={t("Fechar")}><X size={19}/></button></div>}
  </div>;
}
