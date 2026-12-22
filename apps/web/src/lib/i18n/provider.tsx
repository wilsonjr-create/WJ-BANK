"use client";
import {createContext,useContext,useEffect,useMemo,useState,type ReactNode} from "react";
import {CATALOG} from "./catalog";
import {DEFAULT_LOCALE,direction,isLocale,type Locale} from "./locale";

type Translate=(key:string)=>string;
type Context={locale:Locale;setLocale:(locale:Locale)=>void;t:Translate;eur:(cents:number)=>string};
const key="wjbank.locale";
const I18n=createContext<Context|null>(null);
export function LocaleProvider({children}:{children:ReactNode}){
  const [locale,change]=useState<Locale>(DEFAULT_LOCALE);
  useEffect(()=>{try{const saved=localStorage.getItem(key);if(isLocale(saved))change(saved);}catch{}},[]);
  useEffect(()=>{document.documentElement.lang=locale;document.documentElement.dir=direction(locale);},[locale]);
  const context=useMemo<Context>(()=>({
    locale,setLocale(next){if(!isLocale(next))return;change(next);try{localStorage.setItem(key,next);}catch{}},
    t(text){if(!text)return "";return CATALOG[text]?.[locale]??CATALOG[text]?.[DEFAULT_LOCALE]??text;},
    eur(cents){return new Intl.NumberFormat(locale,{style:"currency",currency:"EUR"}).format(cents/100);}
  }),[locale]);
  return <I18n.Provider value={context}>{children}</I18n.Provider>;
}
export function useLocale(){const value=useContext(I18n);if(!value)throw Error("LocaleProvider missing");return value;}
