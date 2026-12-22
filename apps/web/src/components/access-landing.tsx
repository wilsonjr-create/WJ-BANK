"use client";

import type { ReactNode } from "react";
import { ArrowLeft,Nfc } from "lucide-react";
import { BankBrand } from "./bank-brand";
import { LanguageMenu } from "./language-menu";
import { useLocale } from "../lib/i18n/provider";
import { ThemeToggle } from "./theme-toggle";
import styles from "./access-landing.module.css";

type Mode = "login" | "register" | "created";
export function AccessLanding({children,mode,busy,selectable,onModeChange,onBack}:{
  children:ReactNode;mode:Mode;busy:boolean;selectable:boolean;
  onModeChange:(mode:"login"|"register")=>void;onBack:()=>void;
}){
  const {t}=useLocale();
  return <div className={styles.landing} data-wj-view="access">
    <aside className={styles.brandSide} aria-label="WJ BANK">
      <div className={styles.brandHeader}><BankBrand/><span className={styles.brandRegion}>EUR</span></div>
      <div className={styles.hero}>
        <div className={styles.heroCopy}>
          <h1>{t("A banca em euros,")}<br/>{t("à sua maneira.")}</h1>
          <p>{t("Consulte saldos, acompanhe movimentos e simule transferências num só lugar.")}</p>
        </div>
        <div className={styles.cardStage}>
          <div className={styles.ambient} aria-hidden="true"/>
          <div className={styles.bankCard} role="img" aria-label={t("Ilustração de cartão de débito WJ BANK; cartão não emitido")}>
            <div className={styles.cardHead}><BankBrand/><span>DEBIT</span></div>
            <div className={styles.chipRow} aria-hidden="true"><span className={styles.chip}/><Nfc size={25} strokeWidth={1.35}/></div>
            <div className={styles.cardFoot}><span>••••  7843</span><span>DEMO</span></div>
          </div>
        </div>
      </div>
      <div className={styles.brandFooter}><span>WJ BANK</span><span>{t("Simulação bancária · EUR")}</span></div>
    </aside>
    <main className={styles.accessSide} aria-label={t("Acesso ao WJ BANK")}>
      <header className={styles.accessHeader}>
        <div className={styles.mobileBrand}><BankBrand/></div>
        <span className={styles.headerLabel}>{t("Área de cliente")}</span>
        <button type="button" className={styles.back} disabled={busy} onClick={onBack}><ArrowLeft size={17}/> {t("Voltar")}</button><LanguageMenu/><ThemeToggle/>
      </header>
      <div className={styles.formArea}>
        <section className={styles.formShell} aria-label={t("Entrar ou criar conta")}>
          {selectable&&<nav className={styles.tabs} aria-label={t("Escolher acesso")}>
            <button type="button" disabled={busy} aria-pressed={mode==="login"} onClick={()=>onModeChange("login")}>{t("Entrar")}</button>
            <button type="button" disabled={busy} aria-pressed={mode==="register"} onClick={()=>onModeChange("register")}>{t("Criar conta")}</button>
          </nav>}
          {children}
        </section>
      </div>
    </main>
  </div>;
}
