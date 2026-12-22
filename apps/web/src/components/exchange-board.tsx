"use client";
import { useLocale } from "../lib/i18n/provider";

import { useEffect, useState } from "react";
import Image from "next/image";
import { ChevronRight } from "lucide-react";
import { FX_GROUPS, getFxGroup, normalizeFxRows, type FxCode, type FxQuote, type FxSnapshot } from "../lib/fx-model";

const COUNTRY_FLAG: Record<FxCode, string> = { USD:"us", GBP:"gb", CHF:"ch", JPY:"jp", BRL:"br", CAD:"ca", AUD:"au", CNY:"cn", SEK:"se", NOK:"no", DKK:"dk", PLN:"pl" };

export function ExchangeBoard() {
  const {t,locale}=useLocale();
  const rateFormat=new Intl.NumberFormat(locale,{minimumFractionDigits:2,maximumFractionDigits:4});
  const shortDate=(date:string)=>new Intl.DateTimeFormat(locale,{day:"2-digit",month:"short",timeZone:"UTC",calendar:"gregory"}).format(new Date(date+"T00:00:00Z"));
  const [quotes, setQuotes] = useState<FxQuote[]>([]);
  const [group, setGroup] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [status, setStatus] = useState<"loading"|"ready"|"error">("loading");

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReducedMotion(preference.matches);
    onChange();
    preference.addEventListener("change", onChange);
    return () => preference.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    let active = true;
    let busy = false;
    const controller = new AbortController();
    async function refresh() {
      if (busy || !active) return;
      busy = true;
      try {
        const response = await fetch("/api/fx", { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error("Rates unavailable");
        const payload: FxSnapshot = await response.json();
        if (payload.base !== "EUR" || payload.source !== "BCE" || !Array.isArray(payload.quotes)) {
          throw new Error("Invalid snapshot");
        }
        const validated = normalizeFxRows(payload.quotes.map(quote => ({ ...quote, base: "EUR" })));
        if (!validated.length) throw new Error("No valid rates");
        if (active) { setQuotes(validated); setStatus("ready"); }
      } catch {
        if (active && !controller.signal.aborted) setStatus("error");
      } finally {
        busy = false;
      }
    }
    void refresh();
    const interval = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 5 * 60_000);
    return () => { active = false; controller.abort(); window.clearInterval(interval); };
  }, []);

  useEffect(() => {
    if (reducedMotion || hovered || focused) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") setGroup(previous => (previous + 1) % FX_GROUPS);
    }, 6500);
    return () => window.clearInterval(timer);
  }, [reducedMotion, hovered, focused]);

  const displayed = getFxGroup(group);
  const dates = [...new Set(quotes.map(quote => quote.date))];
  const observation = quotes.length === 0 ? (status === "loading" ? t("A consultar") : t("Indisponível"))
    : (status === "error" ? t("Últimas referências") : "ECB") + " · " + (dates.length === 1 ? shortDate(dates[0]) : t("Datas por moeda"));

  return (
    <section className="fx-board" tabIndex={0}
      aria-label={t("Câmbio de referência do euro. Passe o cursor ou mantenha o foco para suspender a rotação.")}
      data-held={hovered || focused || reducedMotion ? "true" : undefined}
      onPointerEnter={event=>{if(event.pointerType === "mouse")setHovered(true);}}
      onPointerLeave={()=>setHovered(false)}
      onFocusCapture={event=>setFocused(event.target.matches(":focus-visible"))}
      onBlurCapture={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node | null))setFocused(false);}}>
      <div className="fx-heading">
        <div className="fx-heading-copy"><strong>{t("Câmbio")}</strong><span className="fx-source" title={observation}>{observation}</span></div>
        <span className="fx-base"><Image src="/flags/eu.svg" alt="" width={18} height={14} unoptimized className="fx-flag fx-base-flag"/><strong>1 EUR</strong></span>
      </div>
      <div className="fx-quotes" aria-live="off">
        {displayed.map(code => {
          const quote = quotes.find(item => item.quote === code);
          return <div key={code} className="fx-quote" title={quote ? t("Referência BCE de")+" "+shortDate(quote.date) : t("Sem referência disponível")}>
            <span className="fx-label"><Image src={"/flags/" + COUNTRY_FLAG[code] + ".svg"} alt="" width={16} height={12} unoptimized className="fx-flag"/><span className="fx-code">{code}</span></span>
            <strong className="fx-rate">{quote ? rateFormat.format(quote.rate) : "—"}</strong>
          </div>;
        })}
      </div>
      <button type="button" className="fx-next" aria-label={t("Próximo grupo de moedas")} title={t("Próximo grupo")} onClick={()=>setGroup(value=>(value+1)%FX_GROUPS)}><ChevronRight size={15} strokeWidth={1.6}/></button>
    </section>
  );
}
