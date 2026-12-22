export const LANGUAGES = [
  { locale:"en-GB",flag:"gb",country:"United Kingdom",language:"English" },
  { locale:"pt-PT",flag:"pt",country:"Portugal",language:"Português" },
  { locale:"es-ES",flag:"es",country:"España",language:"Español" },
  { locale:"ar-SA",flag:"sa",country:"السعودية",language:"العربية" },
  { locale:"zh-CN",flag:"cn",country:"中国",language:"简体中文 · 普通话" },
  { locale:"ja-JP",flag:"jp",country:"日本",language:"日本語" },
  { locale:"ko-KR",flag:"kr",country:"대한민국",language:"한국어" },
  { locale:"zh-TW",flag:"tw",country:"台灣",language:"繁體中文" },
  { locale:"it-IT",flag:"it",country:"Italia",language:"Italiano" },
] as const;
export type Locale=typeof LANGUAGES[number]["locale"];
export const DEFAULT_LOCALE:Locale="en-GB";
export function isLocale(value:unknown):value is Locale{return LANGUAGES.some(item=>item.locale===value);}
export function direction(locale:Locale){return locale==="ar-SA"?"rtl":"ltr";}
