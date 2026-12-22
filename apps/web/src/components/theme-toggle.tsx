"use client";
import { useLocale } from "../lib/i18n/provider";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

type Theme = "dark" | "light";
const STORAGE_KEY = "wjbank.theme";

export function ThemeToggle() {
  const {t}=useLocale();
  const [theme, setTheme] = useState<Theme>("dark");

  useEffect(() => {
    const current = document.documentElement.dataset.theme === "light" ? "light" : "dark";
    setTheme(current);
    const observer=new MutationObserver(()=>setTheme(document.documentElement.dataset.theme==="light"?"light":"dark"));
    observer.observe(document.documentElement,{attributes:true,attributeFilter:["data-theme"]});
    return ()=>observer.disconnect();
  }, []);

  function toggleTheme() {
    const next: Theme = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    setTheme(next);
    try { window.localStorage.setItem(STORAGE_KEY, next); } catch { /* session-only preference */ }
  }

  return (
    <button className="theme-toggle" type="button"
      title={theme === "dark" ? t("Tema claro") : t("Tema escuro")}
      aria-label={theme === "dark" ? t("Ativar tema claro") : t("Ativar tema escuro")}
      onClick={toggleTheme}>
      {theme === "dark" ? <Sun size={19} strokeWidth={1.7}/> : <Moon size={19} strokeWidth={1.7}/>}
    </button>
  );
}
