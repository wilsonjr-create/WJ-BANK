import type {Locale} from "./i18n/locale";
export const SETTING_LOCALES=["en-GB","pt-PT","es-ES","ar-SA","zh-CN","ja-JP","ko-KR","zh-TW","it-IT"] as const;
export type Theme="dark"|"light";
export type EventKind="PREFERENCES_UPDATED"|"PASSWORD_CHANGED"|"SESSIONS_REVOKED";
export type Preferences={version:number;displayName:string;locale:Locale|null;theme:Theme|null;hideBalances:boolean};
export type SettingsEvent={id:string;kind:EventKind;recordedAt:string};
export type SettingsProfile=Preferences&{scopeId:string;simulated:true;currency:"EUR";kind:"DEMO"|"REGISTERED";updatedAt:string|null;events:SettingsEvent[]};
const uuid=(s:unknown):s is string=>typeof s==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const instant=(s:unknown):s is string=>typeof s==="string"&&s.includes("T")&&Number.isFinite(Date.parse(s));
export function validName(s:unknown):s is string{return typeof s==="string"&&Array.from(s.trim()).length<=48&&!new RegExp("[\\p{Cc}\\p{Cf}]","u").test(s);}
export function validPreferences(p:unknown):p is Preferences{
 if(!p||typeof p!=="object")return false;const v=p as Preferences;
 return Number.isSafeInteger(v.version)&&v.version>=0&&v.version<Number.MAX_SAFE_INTEGER&&validName(v.displayName)
 &&(v.locale===null||SETTING_LOCALES.includes(v.locale as Locale))&&(v.theme===null||v.theme==="dark"||v.theme==="light")&&typeof v.hideBalances==="boolean";
}
export function decodeSettings(raw:unknown,scope:string,kind:"DEMO"|"REGISTERED"):SettingsProfile{
 if(!validPreferences(raw))throw Error("Invalid settings response");const p=raw as SettingsProfile;
 if(!uuid(scope)||p.scopeId!==scope||p.kind!==kind||p.simulated!==true||p.currency!=="EUR"||
  (p.version===0?p.updatedAt!==null:!instant(p.updatedAt))||!Array.isArray(p.events)||p.events.length>20)throw Error("Invalid settings response");
 const ids=new Set<string>();let last=Infinity;
 for(const e of p.events){
  if(!e||!uuid(e.id)||ids.has(e.id)||!["PREFERENCES_UPDATED","PASSWORD_CHANGED","SESSIONS_REVOKED"].includes(e.kind)||
   !instant(e.recordedAt)||Date.parse(e.recordedAt)>last||p.kind==="DEMO"&&e.kind!=="PREFERENCES_UPDATED")throw Error("Invalid settings history");
  ids.add(e.id);last=Date.parse(e.recordedAt);
 }
 return p;
}
export function preferenceDraft(p:SettingsProfile):Preferences{return {version:p.version,displayName:p.displayName,locale:p.locale,theme:p.theme,hideBalances:p.hideBalances};}
export function samePreferences(a:Preferences,b:Preferences){return a.displayName.trim()===b.displayName.trim()&&a.locale===b.locale&&a.theme===b.theme&&a.hideBalances===b.hideBalances;}
export function validPassword(s:string){return Array.from(s).length>=12&&s.length<=72&&!s.includes("\0")&&new TextEncoder().encode(s).length<=72;}
export function privateInitials(name:string,kind:"DEMO"|"REGISTERED"){
 const words=name.trim().split(/\s+/u).filter(Boolean);if(!words.length)return kind==="DEMO"?"DE":"WJ";
 return words.slice(0,2).map(w=>Array.from(w)[0]).join("").toLocaleUpperCase().slice(0,4);
}
export function settingsExport(p:SettingsProfile){
 // Intentionally exclude account references, session identifiers and credential data.
 return {simulation:true,currency:p.currency,kind:p.kind,preferences:{displayName:p.displayName,locale:p.locale,theme:p.theme,hideBalances:p.hideBalances,updatedAt:p.updatedAt},activity:p.events.map(({kind,recordedAt})=>({kind,recordedAt}))};
}
