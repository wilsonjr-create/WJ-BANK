"use client";
import {useEffect,useRef,useState,type PointerEvent} from "react";
import {getChartScale,PERIODS,type Period} from "../../lib/demo-history";
import {exactMinor,ledgerHistory,type Snapshot,type LedgerMovement} from "../../lib/banking-model";
import {useLocale} from "../../lib/i18n/provider";
import {ArrowDownLeft,ArrowLeftRight,ReceiptText,X} from "lucide-react";

export type Movement = {id:string; date:string; name:string; amount:number; category:string; icon:typeof ArrowLeftRight; counterpartRef:string|null; transferId:string|null};
export function movementView(m:LedgerMovement,locale:string):Movement {
  const amount=exactMinor(m.amountMinor);
  const transfer=m.operationType==="INTERNAL_TRANSFER";
  const investment=m.operationType==="INVESTMENT_BUY"||m.operationType==="INVESTMENT_SELL";
  const pocket=m.operationType==="POCKET_DEPOSIT"||m.operationType==="POCKET_WITHDRAWAL";
  const name=transfer?(amount>0?"Transferência recebida":"Transferência enviada"):
    m.operationType==="INVESTMENT_BUY"?"Investment purchase":m.operationType==="INVESTMENT_SELL"?"Investment sale":
    m.operationType==="POCKET_DEPOSIT"?"Depósito no cofrinho":m.operationType==="POCKET_WITHDRAWAL"?"Resgate do cofrinho":
    m.operationType==="SIMULATION_FUNDING"?"Saldo de simulação":
    m.operationType==="OPENING_FUNDING"?"Crédito inicial":m.operationType==="REVERSAL"?"Estorno":"Movimento contabilístico";
  return {id:m.journalId,date:new Intl.DateTimeFormat(locale,{day:"numeric",month:"short",year:"numeric",timeZone:"UTC",calendar:"gregory"}).format(new Date(m.recordedAt)),
    name,amount,category:transfer?"Transferências":pocket?"Cofrinhos":investment?"Investimentos":amount>0?"Entrada":"Saída",icon:transfer?ArrowLeftRight:amount>0?ArrowDownLeft:ReceiptText,
    counterpartRef:m.counterpartRef,transferId:m.transferId};
}

export function BalanceChart({ hidden,snapshot,period:controlledPeriod,onPeriodChange }: { hidden: boolean;snapshot:Snapshot|null;period?:Period;onPeriodChange?:(period:Period)=>void }) {
  const {t,locale,eur:formatEUR}=useLocale();
  const formatDate=(date:string)=>new Intl.DateTimeFormat(locale,{day:"numeric",month:"short",timeZone:"UTC",calendar:"gregory"}).format(new Date(date+"T00:00:00Z"));
  const formatTick=(cents:number)=>new Intl.NumberFormat(locale,{style:"currency",currency:"EUR",maximumFractionDigits:0}).format(cents/100);
  const [localPeriod, setLocalPeriod] = useState<Period>(30);
  const period=controlledPeriod??localPeriod;
  const [index, setIndex] = useState<number | null>(null);
  function selectPeriod(value:Period){if(controlledPeriod===undefined)setLocalPeriod(value);onPeriodChange?.(value);setIndex(null);}
  const points = ledgerHistory(snapshot,period);
  const controls=<div className="panel-head chart-head"><h2>{t("Evolução do saldo")}</h2>
    <div className="period-control" role="group" aria-label={t("Período do gráfico")}>
      {PERIODS.map(value=><button key={value} aria-pressed={period===value} onClick={()=>{selectPeriod(value);}}>{value}d</button>)}
    </div></div>;
  if(hidden||points.length===0)return <>{controls}<div className="hidden-chart">{hidden?t("Valores ocultos"):t("Sem histórico contabilístico disponível.")}</div></>;
  if(points.length===1){
    const point=points[0];
    const step=10_000;
    const low=Math.floor(point.cents/step)*step-2*step,high=low+5*step;
    const ticks=Array.from({length:6},(_,i)=>high-i*step);
    const pointY=190*(high-point.cents)/(high-low);
    return <>{controls}<div className="chart-reading"><strong>{formatEUR(point.cents)}</strong><span>{formatDate(point.date)}</span></div>
      <div className="chart"><div className="chart-y" aria-hidden="true">{ticks.map(tick=><span key={tick}>{formatTick(tick)}</span>)}</div><div className="chart-plot">
        <div className="chart-grid" aria-hidden="true"/>
        <svg viewBox="0 0 600 190" preserveAspectRatio="none" role="img" aria-label={formatDate(point.date)+", "+formatEUR(point.cents)}>
          <circle cx="300" cy={pointY} r="5" fill="#426d8b" stroke="white" strokeWidth="1.5" vectorEffect="non-scaling-stroke"/>
        </svg><div className="chart-x" aria-hidden="true" style={{justifyContent:"center"}}><span>{formatDate(point.date)}</span></div>
      </div></div><p className="tool-note" style={{marginTop:9}}>{t("Um ponto de saldo disponível.")}</p>
    </>;
  }
  const { low, high, ticks } = getChartScale(points);
  const current = Math.max(0,Math.min(index ?? points.length - 1,points.length-1));
  const selected = points[current];
  const x = (i: number) => 600 * i / (points.length - 1);
  const y = (cents: number) => 190 * (high - cents) / (high - low);
  const line = points.map((point, i) => (i === 0 ? "M" : "L") + x(i).toFixed(1) + " " + y(point.cents).toFixed(1)).join(" ");
  const area = line + " L600 190 L0 190 Z";
  const labels = Array.from(new Set([0, 0.25, 0.5, 0.75, 1].map(fraction => Math.round(fraction * (points.length - 1)))));
  const readPointer = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const position = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    setIndex(Math.round(position * (points.length - 1)));
  };
  return (
    <>
      <div className="panel-head chart-head">
        <h2>{t("Evolução do saldo")}</h2>
        <div className="period-control" role="group" aria-label={t("Período do gráfico")}>
          {PERIODS.map(value => <button key={value} aria-pressed={period === value}
            onClick={() => {selectPeriod(value);}}>{value}d</button>)}
        </div>
      </div>
      {hidden ? <div className="hidden-chart">{t("Valores ocultos")}</div> : <>
        <div className="chart-reading"><strong>{formatEUR(selected.cents)}</strong><span>{formatDate(selected.date)}</span></div>
        <div className="chart">
          <div className="chart-y" aria-hidden="true">{ticks.map(tick => <span key={tick}>{formatTick(tick)}</span>)}</div>
          <div className="chart-plot">
            <div className="chart-grid" aria-hidden="true"/>
            <svg viewBox="0 0 600 190" preserveAspectRatio="none" role="slider" tabIndex={0}
              aria-label={t("Saldo contabilístico por dia · histórico disponível")} aria-valuemin={1} aria-valuemax={points.length}
              aria-valuenow={current + 1} aria-valuetext={formatDate(selected.date) + ", " + formatEUR(selected.cents)}
              onPointerDown={readPointer}
              onPointerMove={event => {if(event.pointerType === "mouse") readPointer(event);}}
              onKeyDown={event => {
                if (event.key === "ArrowRight" || event.key === "ArrowLeft" || event.key === "Home" || event.key === "End") {
                  event.preventDefault();
                  setIndex(previous => {
                    const value = Math.max(0,Math.min(previous ?? points.length - 1,points.length-1));
                    if (event.key === "Home") return 0;
                    if (event.key === "End") return points.length - 1;
                    return Math.max(0, Math.min(points.length - 1, value + (event.key === "ArrowRight" ? 1 : -1)));
                  });
                }
              }}>
              <defs><linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#7b9dba" stopOpacity=".19"/><stop offset="1" stopColor="#7b9dba" stopOpacity=".02"/></linearGradient></defs>
              <path d={area} fill="url(#area)" className="chart-area"/>
              <path d={line} fill="none" stroke="#557a97" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round"/>
              <line x1={x(current)} x2={x(current)} y1="0" y2="190" stroke="#98aebb" strokeDasharray="3 4" vectorEffect="non-scaling-stroke"/>
              <circle cx={x(current)} cy={y(selected.cents)} r="4" fill="#426d8b" stroke="white" strokeWidth="1.5" vectorEffect="non-scaling-stroke"/>
            </svg>
            <div className="chart-x" aria-hidden="true">{labels.map(i=><span key={i}>{formatDate(points[i].date)}</span>)}</div>
          </div>
        </div>
      </>}
    </>
  );
}

export function MovementDetails({ movement, visible, onClose }: { movement: Movement; visible: boolean; onClose: () => void }) {
  const {t,eur:formatEUR}=useLocale();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  const Icon = movement.icon;
  return (
    <dialog ref={ref} className="movement-dialog" aria-labelledby="movement-title" onClose={onClose}
      onClick={event => {if (event.target === event.currentTarget) {const r=event.currentTarget.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)event.currentTarget.close();}}}>
      <div className="detail-heading"><h2 id="movement-title">{t("Detalhes do movimento")}</h2><button aria-label={t("Fechar")} className="icon-button" onClick={()=>ref.current?.close()}><X size={21}/></button></div>
      <div className="detail-summary"><span className="transaction-icon"><Icon size={26} strokeWidth={1.6}/></span><strong>{t(movement.name)}</strong>
        <span className={"detail-value " + (movement.amount > 0 ? "positive" : "")}>{visible ? (movement.amount > 0 ? "+" : "−") + formatEUR(Math.abs(movement.amount)) : "••••"}</span></div>
      <dl className="detail-list"><div><dt>{t("Data")}</dt><dd>{movement.date}</dd></div><div><dt>{t("Movimento")}</dt><dd>{movement.amount > 0 ? t("Entrada") : t("Saída")}</dd></div><div><dt>{t("Moeda")}</dt><dd>EUR</dd></div><div><dt>{t("Ambiente")}</dt><dd>{t("Simulação")}</dd></div>{movement.counterpartRef&&<div><dt>{t("Referência")}</dt><dd style={{overflowWrap:"anywhere"}}>{movement.counterpartRef}</dd></div>}{movement.transferId&&<div><dt>{t("Operação")}</dt><dd style={{overflowWrap:"anywhere"}}>{movement.transferId}</dd></div>}</dl>
      <button className="detail-close" onClick={()=>ref.current?.close()}>{t("Fechar")}</button>
    </dialog>
  );
}

