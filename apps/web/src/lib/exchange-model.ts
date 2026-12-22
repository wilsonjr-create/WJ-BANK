export const CURRENCIES=["EUR","USD","GBP","CHF","JPY","BRL","CAD","AUD","CNY","SEK","NOK","DKK","PLN"] as const;
export type Currency=typeof CURRENCIES[number];
export type Foreign=Exclude<Currency,"EUR">;
export const FLAGS:Record<Currency,string>={EUR:"eu",USD:"us",GBP:"gb",CHF:"ch",JPY:"jp",BRL:"br",CAD:"ca",AUD:"au",CNY:"cn",SEK:"se",NOK:"no",DKK:"dk",PLN:"pl"};
export type Rates=Record<Currency,string>;
export type Day={day:string;rates:Rates};
export type Market={scopeId:string;source:"ECB";base:"EUR";simulated:true;retrievedAt:string|null;providerUnavailable:boolean;usable:boolean;days:Day[]};
export type Watch={currency:Foreign;favorite:boolean;direction:"ABOVE"|"BELOW"|null;threshold:string|null;version:number};
export type Simulation={id:string;source:Currency;target:Currency;amountMinor:string;feeMinor:string;receivedMinor:string;sourceRate:string;targetRate:string;day:string;recordedAt:string};
export type Profile={scopeId:string;simulated:true;watch:Watch[];simulations:Simulation[]};
const B=BigInt, SCALE=B(100000000);
const good=(v:unknown):v is Currency=>typeof v==="string"&&CURRENCIES.includes(v as Currency);
const foreign=(v:unknown):v is Foreign=>good(v)&&v!=="EUR";
const object=(v:unknown):Record<string,unknown>=>{if(!v||typeof v!=="object"||Array.isArray(v))throw Error("Invalid exchange response");return v as Record<string,unknown>;};
const requireValue=(ok:unknown)=>{if(!ok)throw Error("Invalid exchange response");};
const date=(v:unknown):v is string=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const instant=(v:unknown):v is string=>typeof v==="string"&&Number.isFinite(Date.parse(v))&&v.includes("T");
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export function rateUnits(value:unknown):bigint|null{
 if(typeof value!=="string"||!/^\d{1,7}(\.\d{1,8})?$/.test(value))return null;
 const [a,b=""]=value.split(".");const n=B(a)*SCALE+B(b.padEnd(8,"0"));return n>B(0)&&n<=B(1000000)*SCALE?n:null;
}
const factor=(code:Currency)=>code==="JPY"?B(1):B(100);
const minorString=(v:unknown):v is string=>typeof v==="string"&&/^(0|[1-9]\d{0,18})$/.test(v)&&B(v)<=B("9223372036854775807");
export function normalizedDecimal(s:string){return s.trim().replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-0x660)).replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-0x6f0)).replace(/[０-９]/g,c=>String(c.charCodeAt(0)-0xff10)).replace(/[،٫,，．]/g,".");}
export function parseMinor(input:string,currency:Currency):string|null{
 const raw=normalizedDecimal(input);
 if(!(currency==="JPY"?/^\d{1,9}$/:/^\d{1,9}(\.\d{1,2})?$/).test(raw))return null;
 const [a,b=""]=raw.split(".");const n=B(a)*factor(currency)+(currency==="JPY"?B(0):B(b.padEnd(2,"0")));
 return n>B(0)&&n<=B(100000000)?n.toString():null;
}
export function quote(source:Currency,target:Currency,amount:string,sourceRate:string,targetRate:string){
 const sr=rateUnits(sourceRate),tr=rateUnits(targetRate);
 if(!good(source)||!good(target)||source===target||!minorString(amount)||B(amount)<=B(0)||B(amount)>B(100000000)||sr===null||tr===null||(source==="EUR"&&sr!==SCALE)||(target==="EUR"&&tr!==SCALE))return null;
 const a=B(amount),fee=(a*B(5)+B(500))/B(1000),den=sr*factor(source),num=(a-fee)*tr*factor(target);
 const received=(num*B(2)+den)/(den*B(2));
 if(received<=B(0)||received>B("9223372036854775807"))return null;
 return {feeMinor:fee.toString(),receivedMinor:received.toString()};
}
export function money(value:string,currency:Currency,locale:string){
 const f=factor(currency),n=B(value),formatter=new Intl.NumberFormat(locale,{style:"currency",currency,currencyDisplay:"code"});
 const fmt=formatter.formatToParts(n/f),part=(n%f).toString().padStart(2,"0");
 const digits=new Intl.NumberFormat(locale,{useGrouping:false});
 return fmt.map(p=>p.type==="fraction"?[...part].map(d=>digits.format(Number(d))).join(""):p.value).join("");
}
export function decodeMarket(raw:unknown,scope:string):Market{
 const x=object(raw);requireValue(x.scopeId===scope&&x.source==="ECB"&&x.base==="EUR"&&x.simulated===true&&typeof x.providerUnavailable==="boolean"&&typeof x.usable==="boolean"&&(x.retrievedAt===null||instant(x.retrievedAt))&&Array.isArray(x.days));
 const rows=x.days as unknown[];requireValue(rows.length<=371&&(!x.usable||rows.length>0)&&(rows.length===0?x.retrievedAt===null:x.retrievedAt!==null));
 let previous="";for(const row of rows){const d=object(row),r=object(d.rates);requireValue(date(d.day)&&String(d.day)>previous&&Object.keys(r).length===CURRENCIES.length&&r.EUR==="1"&&CURRENCIES.every(c=>rateUnits(r[c])!==null));previous=String(d.day);}
 return x as unknown as Market;
}
export function decodeProfile(raw:unknown,scope:string):Profile{
 const x=object(raw);requireValue(x.scopeId===scope&&x.simulated===true&&Array.isArray(x.watch)&&Array.isArray(x.simulations));
 const watch=x.watch as unknown[],sim=x.simulations as unknown[];requireValue(watch.length<=12&&sim.length<=50);
 const seen=new Set<string>();for(const v of watch){const w=object(v);requireValue(foreign(w.currency)&&typeof w.favorite==="boolean"&&Number.isInteger(w.version)&&Number(w.version)>0&&((w.direction===null&&w.threshold===null)||((w.direction==="ABOVE"||w.direction==="BELOW")&&rateUnits(w.threshold)!==null))&&!seen.has(String(w.currency)));seen.add(String(w.currency));}
 seen.clear();for(const v of sim){const s=object(v);requireValue(uuid(s.id)&&!seen.has(String(s.id))&&good(s.source)&&good(s.target)&&minorString(s.amountMinor)&&minorString(s.feeMinor)&&minorString(s.receivedMinor)&&date(s.day)&&instant(s.recordedAt));const q=quote(s.source as Currency,s.target as Currency,String(s.amountMinor),String(s.sourceRate),String(s.targetRate));requireValue(q&&q.feeMinor===s.feeMinor&&q.receivedMinor===s.receivedMinor);seen.add(String(s.id));}
 return x as unknown as Profile;
}
export function windowDays(days:Day[],period:number){if(!days.length)return [];const after=new Date(Date.parse(days[days.length-1].day)-(period-1)*86400000).toISOString().slice(0,10);return days.filter(d=>d.day>=after);}
export function triggered(w:Watch|undefined,latest:Day|undefined){if(!w?.direction||!latest)return false;const a=rateUnits(latest.rates[w.currency]),b=rateUnits(w.threshold);return a!==null&&b!==null&&(w.direction==="ABOVE"?a>=b:a<=b);}
