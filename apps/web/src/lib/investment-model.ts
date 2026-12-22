export const ASSETS=["SIM-GLB","SIM-EUR","SIM-BND","SIM-TEC","SIM-GLD","SIM-LIQ"] as const;
export type AssetCode=typeof ASSETS[number];
export const CATEGORIES=["ETF","EQUITY","BOND","COMMODITY","CASH"] as const;
export type Category=typeof CATEGORIES[number];
export type Side="BUY"|"SELL";
export type Point={day:string;minor:string};
export type Asset={code:AssetCode;category:Category;risk:number;priceMinor:string;previousMinor:string;units:number;basisMinor:string;valueMinor:string;realizedMinor:string;history:Point[]};
export type Order={key:string;code:AssetCode;side:Side;units:number;quoteDay:string;priceMinor:string};
export type Trade=Order&{id:string;journalId:string;grossMinor:string;basisDeltaMinor:string;realizedMinor:string;recordedAt:string;replayed:boolean;simulated:true};
export type Portfolio={scopeId:string;currency:"EUR";simulated:true;quoteDay:string;accountStatus:"NOT_OPEN"|"ACTIVE"|"FROZEN"|"CLOSED";availableMinor:string;valueMinor:string;basisMinor:string;unrealizedMinor:string;realizedMinor:string;totalTrades:number;assets:Asset[];history:Point[];trades:Trade[]};
const B=BigInt, Z=B(0), LIMIT=B("10000000000000");
const uuid=(s:unknown):s is string=>typeof s==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const code=(s:unknown):s is AssetCode=>typeof s==="string"&&ASSETS.includes(s as AssetCode);
const day=(s:unknown):s is string=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const minor=(s:unknown,signed=false):s is string=>typeof s==="string"&&/^(0|-?[1-9][0-9]{0,15})$/.test(s)&&(signed||B(s)>=Z)&&B(s)>=-LIMIT&&B(s)<=LIMIT;
const pos=(s:unknown):s is string=>minor(s)&&B(s)>Z;
const check=(v:unknown)=>{if(!v)throw Error("Invalid investment response");};
const obj=(v:unknown):Record<string,unknown>=>{check(v&&typeof v==="object"&&!Array.isArray(v));return v as Record<string,unknown>;};
export function validOrder(v:unknown):v is Order{
 if(!v||typeof v!=="object")return false;const x=v as Order;
 return uuid(x.key)&&code(x.code)&&(x.side==="BUY"||x.side==="SELL")&&Number.isInteger(x.units)&&x.units>=1&&x.units<=10000&&day(x.quoteDay)&&pos(x.priceMinor)&&B(x.priceMinor)<=B(1000000)&&B(x.priceMinor)*B(x.units)<=B(100000000);
}
export function decodeTrade(raw:unknown,expected?:Order):Trade{
 check(validOrder(raw));const t=raw as Trade;
 check(uuid(t.id)&&uuid(t.journalId)&&minor(t.grossMinor)&&minor(t.basisDeltaMinor,true)&&minor(t.realizedMinor,true)&&typeof t.recordedAt==="string"&&Number.isFinite(Date.parse(t.recordedAt))&&new Date(t.recordedAt).toISOString().slice(0,10)===t.quoteDay&&typeof t.replayed==="boolean"&&t.simulated===true);
 check(B(t.grossMinor)===B(t.priceMinor)*B(t.units)&&(t.side==="BUY"?t.basisDeltaMinor===t.grossMinor&&t.realizedMinor==="0":B(t.basisDeltaMinor)<=Z&&B(t.realizedMinor)===B(t.grossMinor)+B(t.basisDeltaMinor)));
 if(expected)check(["key","code","side","units","quoteDay","priceMinor"].every(k=>t[k as keyof Order]===expected[k as keyof Order]));
 return t;
}
function points(v:unknown,last:string,full=false){
 check(Array.isArray(v)&&(v as unknown[]).length<=90&&(!full||(v as unknown[]).length===90));const rows=v as Point[];
 for(let i=0;i<rows.length;i++){const r=rows[i];check(r&&day(r.day)&&minor(r.minor)&&r.day<=last&&(!i||Date.parse(r.day)-Date.parse(rows[i-1].day)===86400000));}
 check(!rows.length||rows[rows.length-1].day===last);return rows;
}
export function decodePortfolio(raw:unknown,scope:string):Portfolio{
 const p=obj(raw) as unknown as Portfolio;
 check(uuid(scope)&&p.scopeId===scope&&p.simulated===true&&p.currency==="EUR"&&day(p.quoteDay)&&["ACTIVE","FROZEN","CLOSED","NOT_OPEN"].includes(p.accountStatus)&&minor(p.availableMinor)
  &&minor(p.valueMinor)&&minor(p.basisMinor)&&minor(p.unrealizedMinor,true)&&minor(p.realizedMinor,true)
  &&Number.isInteger(p.totalTrades)&&p.totalTrades>=0&&p.totalTrades<=1006&&Array.isArray(p.assets)&&p.assets.length===ASSETS.length&&Array.isArray(p.trades)&&p.trades.length===Math.min(p.totalTrades,50));
 const seen=new Set<string>();let basis=Z,value=Z,realized=Z;
 for(const a of p.assets){
  check(a&&code(a.code)&&!seen.has(a.code)&&CATEGORIES.includes(a.category)&&Number.isInteger(a.risk)&&a.risk>=1&&a.risk<=5&&pos(a.priceMinor)&&pos(a.previousMinor)&&Number.isSafeInteger(a.units)&&a.units>=0&&minor(a.basisMinor)&&minor(a.valueMinor)&&minor(a.realizedMinor,true));
  check(B(a.valueMinor)===B(a.priceMinor)*B(a.units)&&(a.units!==0||a.basisMinor==="0"));const series=points(a.history,p.quoteDay,true);check(series[89].minor===a.priceMinor&&series[88].minor===a.previousMinor&&series.every(x=>pos(x.minor)));
  seen.add(a.code);basis+=B(a.basisMinor);value+=B(a.valueMinor);realized+=B(a.realizedMinor);
 }
 check(basis===B(p.basisMinor)&&value===B(p.valueMinor)&&realized===B(p.realizedMinor)&&value-basis===B(p.unrealizedMinor));
 const h=points(p.history,p.quoteDay);check(p.totalTrades===0?h.length===0&&p.valueMinor==="0":h.length>0&&h[h.length-1].minor===p.valueMinor);
 seen.clear();for(const t of p.trades){decodeTrade(t);check(!seen.has(t.key)&&t.quoteDay<=p.quoteDay);seen.add(t.key);}
 if(p.totalTrades<=50)for(const a of p.assets){
  const ts=p.trades.filter(x=>x.code===a.code);
  const units=ts.reduce((n,x)=>n+(x.side==="BUY"?x.units:-x.units),0);
  const cost=ts.reduce((n,x)=>n+B(x.basisDeltaMinor),Z),profit=ts.reduce((n,x)=>n+B(x.realizedMinor),Z);
  check(units===a.units&&cost===B(a.basisMinor)&&profit===B(a.realizedMinor));
 }
 if(p.accountStatus==="NOT_OPEN")check(p.totalTrades===0&&p.availableMinor==="0");
 return p;
}
export function orderPreview(portfolio:Portfolio,asset:Asset,side:Side,quantity:string){
 if(!/^\d{1,5}$/.test(quantity))return null;
 const units=Number(quantity);if(!Number.isInteger(units)||units<1||units>10000||portfolio.accountStatus!=="ACTIVE")return null;
 const gross=B(asset.priceMinor)*B(units);if(gross>B(100000000))return null;
 if(portfolio.totalTrades>=1000&&(side==="BUY"||units!==asset.units))return null;
 if(side==="BUY"&&gross>B(portfolio.availableMinor)||side==="SELL"&&units>asset.units)return null;
 const cash=B(portfolio.availableMinor)+(side==="BUY"?-gross:gross);
 let estimate=Z;if(side==="SELL"){const den=B(asset.units),numerator=B(asset.basisMinor)*B(units),released=(numerator*B(2)+den)/(den*B(2));estimate=gross-released;}
 return {units,grossMinor:String(gross),cashAfterMinor:String(cash),realizedMinor:String(estimate)};
}
export function allocation(p:Portfolio){
 return CATEGORIES.map(category=>({category,minor:String(p.assets.filter(a=>a.category===category).reduce((v,a)=>v+B(a.valueMinor),Z))})).filter(x=>B(x.minor)>Z);
}
export function riskScore(p:Portfolio){
 if(p.valueMinor==="0")return null;
 const weighted=p.assets.reduce((v,a)=>v+B(a.valueMinor)*B(a.risk),Z);
 return Number((weighted*B(10)+B(p.valueMinor)/B(2))/B(p.valueMinor))/10;
}
export function periodPoints(p:Point[],period:number){return p.slice(-period);}
export function definitiveRejection(status:number,code:string){return status===400&&code==="INVALID_INVESTMENT"||status===409&&["ACCOUNT_UNAVAILABLE","INVESTMENT_QUOTE_CHANGED","INVESTMENT_INSUFFICIENT_CASH","INVESTMENT_INSUFFICIENT_UNITS","INVESTMENT_LIMIT"].includes(code);}
