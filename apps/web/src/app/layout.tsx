import type { Metadata } from "next";
import {headers} from "next/headers";
import "@fontsource-variable/manrope";
import "./globals.css";
import "./locale-layout.css";
import {LocaleProvider} from "../lib/i18n/provider";

export const metadata: Metadata = {
  title: "WJ BANK | Internet banking",
  description: "European digital banking simulation. No real financial operations."
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const nonce=(await headers()).get("x-nonce")??undefined;
  return (
    <html lang="en-GB" data-theme="dark" suppressHydrationWarning>
      <head><script nonce={nonce} dangerouslySetInnerHTML={{__html: 'try{document.documentElement.dataset.theme=localStorage.getItem("wjbank.theme")==="light"?"light":"dark"}catch(e){document.documentElement.dataset.theme="dark"}'}}/></head>
      <body><LocaleProvider>{children}</LocaleProvider></body>
    </html>
  );
}
