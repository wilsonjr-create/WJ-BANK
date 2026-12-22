"use client";
import {useEffect,useRef,useState} from "react";
import Image from "next/image";
import {Check,ChevronDown} from "lucide-react";
import {LANGUAGES} from "../lib/i18n/locale";
import {useLocale} from "../lib/i18n/provider";
import styles from "./language-menu.module.css";
export function LanguageMenu({compact=false}:{compact?:boolean}){
  const {locale,setLocale,t}=useLocale();
  const active=LANGUAGES.find(item=>item.locale===locale)!;
  const [open,setOpen]=useState(false);
  const ref=useRef<HTMLDivElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(!open)return;
    const outside=(e:PointerEvent)=>{if(e.target instanceof Node&&!ref.current?.contains(e.target))setOpen(false);};
    const escape=(e:KeyboardEvent)=>{if(e.key==="Escape"){setOpen(false);trigger.current?.focus({preventScroll:true});}};
    document.addEventListener("pointerdown",outside);document.addEventListener("keydown",escape);
    return()=>{document.removeEventListener("pointerdown",outside);document.removeEventListener("keydown",escape);};
  },[open]);
  return <div className={styles.wrapper} ref={ref}>
    <button type="button" ref={trigger} className={styles.trigger} dir="ltr" data-compact={compact||undefined} onClick={()=>setOpen(v=>!v)} aria-expanded={open} aria-label={t("Idioma")+": "+active.language} title={t("Idioma")}><Image className={styles.activeFlag} src={"/flags/"+active.flag+".svg"} alt="" width={19} height={14} unoptimized/><span>{active.locale.split("-")[0].toUpperCase()}</span><ChevronDown size={12}/></button>
    {open&&<div className={styles.panel} role="group" aria-label={t("Escolher idioma")}>
      {LANGUAGES.map(item=><button type="button" key={item.locale} lang={item.locale} dir="ltr" className={styles.option} aria-pressed={locale===item.locale} onClick={()=>{setLocale(item.locale);setOpen(false);trigger.current?.focus({preventScroll:true});}}>
        <Image src={"/flags/"+item.flag+".svg"} alt="" width={22} height={16} unoptimized/>
        <span><strong><bdi dir="auto">{item.country}</bdi></strong><small><bdi dir="auto">{item.language}</bdi></small></span>{locale===item.locale&&<Check size={16}/>}
      </button>)}
    </div>}
  </div>;
}
