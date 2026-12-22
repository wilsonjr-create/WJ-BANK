"use client";
import Link from "next/link";
import {BankBrand} from "../bank-brand";
import {useLocale} from "../../lib/i18n/provider";
import styles from "./session-gate.module.css";
export function SessionGate({offline=false,onRetry}:{offline?:boolean;onRetry?:()=>void}){
  const {t}=useLocale();
  return <div className={styles.screen} data-wj-view="dashboard-gate">
    <section className={styles.box} role="status">
      <BankBrand/>
      <h1>{t(offline?"Serviço indisponível":"A verificar sessão")}</h1>
      <p>{t(offline?"Não foi possível estabelecer ligação.":"Aguarde um momento.")}</p>
      {offline&&<div className={styles.actions}><button onClick={onRetry}>{t("Tentar novamente")}</button><Link href="/">{t("Voltar")}</Link></div>}
    </section>
  </div>;
}
