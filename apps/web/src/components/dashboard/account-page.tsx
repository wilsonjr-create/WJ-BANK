"use client";
import {useRef,useState} from "react";
import Image from "next/image";
import {ArrowDownLeft,ArrowUpRight,Check,Copy,Download,Eye,EyeOff,LockKeyhole,RefreshCw,ShieldCheck,Wallet} from "lucide-react";
import {useDashboard} from "./dashboard-shell";
import {BalanceChart,movementView} from "./dashboard-widgets";
import {StatementPanel} from "./statement-panel";
import {useLocale} from "../../lib/i18n/provider";
import {exactMinor} from "../../lib/banking-model";
import {accountActivityCsv,summarizeAccountActivity,type AccountActivityRow,type AccountPeriod} from "../../lib/account-page-model";
import {displayCustomerId} from "../../lib/customer-access";
import styles from "./account-page.module.css";

export function AccountPage(){
  const {t,locale,eur}=useLocale();
  const {snapshot,visible,toggleVisibility,openProfile,openTransfer,notify,refreshSnapshot}=useDashboard();
  const [period,setPeriod]=useState<AccountPeriod>(30);
  const [refreshing,setRefreshing]=useState(false);
  const refreshLock=useRef(false);
  const account=snapshot.account;
  const identity=snapshot.identity;
  const grant=snapshot.funding;
  const demo=identity.kind==="DEMO";
  const canTransfer=!!account&&account.status==="ACTIVE"&&!demo;
  const currency="EUR";
  const accountStatus=account?account.status==="ACTIVE"?"Ativa":account.status:"Conta não aberta";
  const customerId=identity.customerId?displayCustomerId(identity.customerId):null;
  const dateFormat=new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeStyle:"short",timeZone:"UTC",calendar:"gregory"});
  const date=(value:string)=>dateFormat.format(new Date(value))+" UTC";
  const money=(cents:number)=>visible?eur(cents):"••••";
  const rows:AccountActivityRow[]=snapshot.movements.map(movement=>({...movement,amount:exactMinor(movement.amountMinor)}));
  const summary=summarizeAccountActivity(rows,snapshot.capturedAt,period);
  const movements=snapshot.movements.map(movement=>movementView(movement,locale));
  const volume=summary.incoming+summary.outgoing;
  const incomingShare=volume>0?100*summary.incoming/volume:0;
  const fundingAmount=grant?.amountMinor!=null&&(grant.status==="AVAILABLE"||grant.status==="CLAIMED")?exactMinor(grant.amountMinor):null;

  async function copy(value:string){
    if(!visible)return;
    try{await navigator.clipboard.writeText(value);notify("Copiado.");}
    catch{notify("Selecione o texto para o copiar manualmente.");}
  }
  async function refresh(){
    if(refreshLock.current)return;
    refreshLock.current=true;setRefreshing(true);
    try{
      const result=await refreshSnapshot();
      if(result?.identity.scopeId===identity.scopeId)notify("Dados atualizados.");
    }finally{refreshLock.current=false;setRefreshing(false);}
  }
  function exportCsv(){
    if(!visible||!account||!rows.length)return;
    let url:string|undefined;
    let link:HTMLAnchorElement|undefined;
    try{
      const csv=accountActivityCsv(rows);
      url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
      link=document.createElement("a");link.href=url;link.download="WJ-SIM-activity-"+new Date(snapshot.capturedAt).toISOString().slice(0,10)+".csv";
      document.body.appendChild(link);link.click();notify("Exportação CSV iniciada.");
    }catch{notify("Não foi possível exportar os movimentos.");}
    finally{link?.remove();if(url){const objectUrl=url;window.setTimeout(()=>URL.revokeObjectURL(objectUrl),1000);}}
  }
  return <div className={styles.page} data-wj-account-page="true">
    <div className={styles.row}>
      <section className={"panel "+styles.balancePanel} aria-labelledby="account-primary-title">
        <div className={styles.panelHeading}>
          <div className={styles.titleWithIcon}><span className={styles.iconTile}><Wallet size={21} strokeWidth={1.65}/></span><div><h2 id="account-primary-title">{t("Conta corrente")}</h2><p>{t("Conta em euros · simulação")}</p></div></div>
          <div className={styles.currency} dir="ltr"><Image src="/flags/eu.svg" width={22} height={16} unoptimized alt=""/><strong>{currency}</strong></div>
        </div>
        <div className={styles.balanceBlock}>
          <div className={styles.balanceLabel}><span>{t("Saldo disponível")}</span><button className="icon-button" aria-label={t(visible?"Ocultar valores":"Mostrar valores")} onClick={toggleVisibility}>{visible?<Eye size={19}/>:<EyeOff size={19}/>}</button></div>
          <strong className={styles.balanceValue}>{account?money(exactMinor(account.balanceMinor)):"—"}</strong>
          <div className={styles.balanceMeta}><span className={styles.status}><span data-active={account?.status==="ACTIVE"?"true":"false"}/>{t(accountStatus)}</span>{account&&<span>{t("Referência simulada")} · {visible?"•••• "+account.publicRef.slice(-4):"••••"}</span>}</div>
        </div>
        <div className={styles.actions}>
          {!account?<button className={styles.primary} onClick={()=>openProfile()}><Wallet size={18}/>{t("Abrir conta")}<ArrowUpRight className={styles.buttonEnd} size={15}/></button>:<>
            <button className={styles.primary} disabled={!canTransfer} onClick={()=>openTransfer()}><ArrowUpRight size={19}/>{t("Transferir")}</button>
            <button className={styles.secondary} disabled={!canTransfer} onClick={()=>openProfile("receive")}><ArrowDownLeft size={19}/>{t("Receber")}</button>
          </>}
          <button className={styles.secondary} onClick={()=>void refresh()} disabled={refreshing} aria-busy={refreshing}><RefreshCw size={17} className={refreshing?styles.spinning:undefined}/>{t(refreshing?"A processar…":"Atualizar")}</button>
        </div>
        {account&&!canTransfer&&<p className={styles.explanation}>{t(demo?"A demo não envia nem recebe transferências de clientes registados.":"A conta não está ativa.")}</p>}
        {!account&&<p className={styles.explanation}>{t("Ainda não abriu a sua conta corrente em EUR.")}</p>}
        <div className={styles.updated}><span>{t("Dados de")}</span><time dateTime={snapshot.capturedAt}>{date(snapshot.capturedAt)}</time></div>
      </section>
      <section className={"panel "+styles.detailsPanel} aria-labelledby="account-info-title">
        <div className={styles.panelHeading}><h2 id="account-info-title">{t("Dados da conta")}</h2><LockKeyhole size={19} strokeWidth={1.6}/></div>
        <div className={styles.reference}>
          <span>{t("Referência WJ-SIM · não é um IBAN real")}</span>
          <div className={styles.referenceLine}><strong dir="ltr">{account?visible?account.publicRef:"WJ-SIM-••••":"—"}</strong>{account&&visible&&<button className={styles.squareButton} type="button" onClick={()=>void copy(account.publicRef)} aria-label={t("Copiar referência")} title={t("Copiar referência")}><Copy size={17}/></button>}</div>
        </div>
        <dl className={styles.details}>
          <div><dt>{t("Estado da conta")}</dt><dd>{t(accountStatus)}</dd></div>
          <div><dt>{t("Moeda")}</dt><dd dir="ltr">{currency}</dd></div>
          <div><dt>{t("Tipo de acesso")}</dt><dd>{t(demo?"sessão demo":"cliente registado")}</dd></div>
          {customerId&&<div><dt>{t("Número de cliente / WJ ID")}</dt><dd className={styles.withCopy}><span dir="ltr">{visible?customerId:"••••"}</span>{visible&&<button className={styles.squareButton} aria-label={t("Copiar WJ ID")} title={t("Copiar WJ ID")} onClick={()=>void copy(customerId)}><Copy size={15}/></button>}</dd></div>}
        </dl>
        <button className={styles.inlineButton} onClick={()=>openProfile()}>{t("Gerir conta")}<ArrowUpRight size={15}/></button>
      </section>
    </div>
    <div className={styles.row}>
      <section className="panel chart-panel" aria-label={t("Evolução do saldo")}>
        <BalanceChart hidden={!visible} snapshot={snapshot} period={period} onPeriodChange={setPeriod}/>
      </section>
      <section className={"panel "+styles.flowPanel} aria-labelledby="account-flow-title">
        <div className={styles.panelHeading}><h2 id="account-flow-title">{t("Fluxo de caixa")}</h2><span className={styles.periodLabel}>{t("Últimos {days} dias").replace("{days}",new Intl.NumberFormat(locale).format(period))}</span></div>
        <div className={styles.flowValues}>
          <div><span className={styles.flowLabel}><ArrowDownLeft size={18} className={styles.incomingIcon}/>{t("Entrada")}</span><strong className={styles.incomingValue}>{account?money(summary.incoming):"—"}</strong></div>
          <div><span className={styles.flowLabel}><ArrowUpRight size={18}/>{t("Saída")}</span><strong>{account?money(summary.outgoing):"—"}</strong></div>
        </div>
        {visible&&account&&volume>0?<div className={styles.flowTrack} aria-hidden="true"><span style={{inlineSize:incomingShare+"%"}}/><span style={{inlineSize:(100-incomingShare)+"%"}}/></div>:<div className={styles.flowTrack} aria-hidden="true"/>}
        <div className={styles.net}><span>{t("Resultado líquido")}</span><strong>{account?money(summary.net):"—"}</strong></div>
        <p className={styles.explanation}>{t("Total dos movimentos disponíveis na janela selecionada (até 50).")}</p>
        {account&&<div className={styles.count}>{new Intl.NumberFormat(locale).format(summary.count)} {t(summary.count===1?"movimento":"movimentos")}</div>}
      </section>
    </div>
    <div className={styles.row+" "+styles.lowerRow}>
      <div className={styles.activity}>
        <StatementPanel movements={movements} limit={5}/>
        <div className={styles.exportRow}><span>{t("Exportação dos últimos 50 movimentos disponíveis, em simulação.")}</span><button className={styles.secondary} onClick={exportCsv} disabled={!visible||!account||!rows.length}><Download size={17}/>{t("Exportar CSV")}</button></div>
      </div>
      <div className={styles.sideStack}>
        <section className={"panel "+styles.supportPanel} aria-labelledby="account-funding-title">
          <div className={styles.panelHeading}><h2 id="account-funding-title">{t("Saldo de simulação")}</h2><Wallet size={19} strokeWidth={1.65}/></div>
          {!account?<><p className={styles.explanation}>{t("Ainda não abriu a sua conta corrente em EUR.")}</p><button className={styles.inlineButton} onClick={()=>openProfile()}>{t("Abrir conta")}<ArrowUpRight size={15}/></button></>:demo?<p className={styles.explanation}>{t("Está a explorar uma sessão temporária.")}</p>:grant?.status==="AVAILABLE"&&account.status==="ACTIVE"&&fundingAmount!==null?<>
            <strong className={styles.supportValue}>{money(fundingAmount)}</strong><p className={styles.explanation}>{t("Concessão única de {amount} fictícios. Não é um depósito real.").replace("{amount}",money(fundingAmount))}</p>
            <button className={styles.primary} onClick={()=>openProfile()}>{t("Ativar saldo simulado")}<ArrowUpRight size={15}/></button>
          </>:grant?.status==="CLAIMED"?<>
            <div className={styles.completed}><Check size={17}/><strong>{t("Concessão efetuada")}</strong></div>
            {fundingAmount!==null&&<strong className={styles.supportValue}>{money(fundingAmount)}</strong>}
            {grant.recordedAt&&<time className={styles.supportTime} dateTime={grant.recordedAt}>{date(grant.recordedAt)}</time>}
            <p className={styles.explanation}>{t("Concessão inicial já efetuada · sem recarga adicional.")}</p>
          </>:<p className={styles.explanation}>{t("Saldo de simulação indisponível.")}</p>}
        </section>
        <section className={"panel "+styles.supportPanel} aria-labelledby="account-session-title">
          <div className={styles.panelHeading}><h2 id="account-session-title">{t("Sessão e privacidade")}</h2><ShieldCheck size={21} strokeWidth={1.65}/></div>
          <dl className={styles.details}><div><dt>{t("Sessão expira em")}</dt><dd><time dateTime={identity.expiresAt}>{date(identity.expiresAt)}</time></dd></div><div><dt>{t("Valores")}</dt><dd>{t(visible?"Visíveis":"Ocultos")}</dd></div></dl>
          <div className={styles.privacyActions}><button className={styles.inlineButton} onClick={toggleVisibility}>{visible?<EyeOff size={17}/>:<Eye size={17}/>} {t(visible?"Ocultar valores":"Mostrar valores")}</button><button className={styles.inlineButton} onClick={()=>openProfile()}>{t("Perfil")}<ArrowUpRight size={15}/></button></div>
        </section>
      </div>
    </div>
  </div>;
}
