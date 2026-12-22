export const OPERATIONS=["OPENING_FUNDING","SIMULATION_FUNDING","INTERNAL_TRANSFER","REVERSAL","POCKET_DEPOSIT","POCKET_WITHDRAWAL","INVESTMENT_BUY","INVESTMENT_SELL"] as const;
export type Operation=typeof OPERATIONS[number];
export type StatementFilters={from:string;to:string;direction:"ALL"|"IN"|"OUT";operation:"ALL"|Operation;minMinor:string;maxMinor:string;query:string};
export type StatementRequest=StatementFilters&{offset:number;limit:25|50|1000;asOf:string|null};
export type StatementMovement={journalId:string;operationType:Operation;amountMinor:string;recordedAt:string;transferId:string|null;counterpartRef:string|null;contactLabel:string|null};
export type StatementPage={scopeId:string;asOf:string;accountRef:string;currency:"EUR";simulated:true;offset:number;limit:number;totalCount:number;balanceMinor:string;incomingMinor:string;outgoingMinor:string;netMinor:string;movements:StatementMovement[]};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF=/^WJ-SIM-[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;
const ZERO=BigInt(0);
const safeId=(v:unknown):v is string=>typeof v==="string"&&UUID.test(v);
const validDate=(v:unknown):v is string=>typeof v==="string"&&Number.isFinite(Date.parse(v));
const exact=(v:unknown):v is string=>typeof v==="string"&&/^(0|-?[1-9][0-9]{0,29})$/.test(v);
export const emptyFilters=():StatementFilters=>({from:"",to:"",direction:"ALL",operation:"ALL",minMinor:"",maxMinor:"",query:""});
export function amountFilter(value:string):string|null{
 const v=value.trim();if(!v)return "";
 if(!/^\d{1,12}(?:[.,]\d{1,2})?$/.test(v))return null;
 const [whole,fraction=""]=v.replace(",",".").split(".");
 const cents=BigInt(whole)*BigInt(100)+BigInt(fraction.padEnd(2,"0"));
 return cents<=BigInt("10000000000000")?String(cents):null;
}
export function decimalMinor(value:string):string{
 if(!exact(value))throw Error("INVALID_MINOR");
 const n=BigInt(value),abs=n<ZERO?-n:n;
 return (n<ZERO?"-":"")+String(abs/BigInt(100))+"."+String(abs%BigInt(100)).padStart(2,"0");
}
export function currencyMinor(value:string,locale:string):string{
 if(!exact(value))throw Error("INVALID_MINOR");
 const n=BigInt(value),abs=n<ZERO?-n:n,whole=abs/BigInt(100);
 const fraction=new Intl.NumberFormat(locale,{minimumIntegerDigits:2,useGrouping:false}).format(Number(abs%BigInt(100)));
 return new Intl.NumberFormat(locale,{style:"currency",currency:"EUR"}).formatToParts(n<ZERO?(whole===ZERO?-0:-whole):whole)
 .map(part=>part.type==="fraction"?fraction:part.value).join("");
}
export function decodeStatement(value:unknown,scope:string,request:StatementRequest):StatementPage{
 if(!value||typeof value!=="object")throw Error("INVALID_STATEMENT");
 const p=value as StatementPage;
 if(!safeId(scope)||p.scopeId!==scope||p.simulated!==true||p.currency!=="EUR"||!REF.test(p.accountRef)||!validDate(p.asOf)||
  p.offset!==request.offset||p.limit!==request.limit||!Number.isSafeInteger(p.totalCount)||p.totalCount<0||
  !exact(p.balanceMinor)||!exact(p.incomingMinor)||!exact(p.outgoingMinor)||!exact(p.netMinor)||
  BigInt(p.incomingMinor)<ZERO||BigInt(p.outgoingMinor)<ZERO||BigInt(p.incomingMinor)-BigInt(p.outgoingMinor)!==BigInt(p.netMinor)||
  !Array.isArray(p.movements)||p.movements.length!==Math.min(p.limit,Math.max(0,p.totalCount-p.offset)))throw Error("INVALID_STATEMENT");
 const seen=new Set<string>();let incoming=ZERO,outgoing=ZERO;
 for(const row of p.movements){
  if(!row||!safeId(row.journalId)||seen.has(row.journalId)||!OPERATIONS.includes(row.operationType)||!exact(row.amountMinor)||!validDate(row.recordedAt)||
    Date.parse(row.recordedAt)>Date.parse(p.asOf)||(row.transferId!==null&&!safeId(row.transferId))||
    (row.counterpartRef!==null&&(typeof row.counterpartRef!=="string"||!REF.test(row.counterpartRef)))||
    (row.contactLabel!==null&&(typeof row.contactLabel!=="string"||Array.from(row.contactLabel).length>64||/[\p{Cc}\p{Cf}\p{Cs}]/u.test(row.contactLabel)))||
    (row.operationType==="INTERNAL_TRANSFER"&&(!row.transferId||!row.counterpartRef)))throw Error("INVALID_STATEMENT_MOVEMENT");
  seen.add(row.journalId);const n=BigInt(row.amountMinor);if(n>ZERO)incoming+=n;else outgoing-=n;
 }
 if(incoming>BigInt(p.incomingMinor)||outgoing>BigInt(p.outgoingMinor)||
    (p.offset===0&&p.movements.length===p.totalCount&&(incoming!==BigInt(p.incomingMinor)||outgoing!==BigInt(p.outgoingMinor))))throw Error("INVALID_STATEMENT_TOTALS");
 return p;
}
export function operationLabel(row:StatementMovement){
 switch(row.operationType){
 case "INTERNAL_TRANSFER":return BigInt(row.amountMinor)>ZERO?"Transferência recebida":"Transferência enviada";
 case "OPENING_FUNDING":return "Crédito inicial";
 case "SIMULATION_FUNDING":return "Saldo de simulação";
 case "REVERSAL":return "Estorno";
 case "POCKET_DEPOSIT":return "Depósito no cofrinho";
 case "POCKET_WITHDRAWAL":return "Resgate do cofrinho";
 case "INVESTMENT_BUY":return "Investment purchase";
 case "INVESTMENT_SELL":return "Investment sale";
 }
}
export function categoryLabel(operation:Operation){
 switch(operation){case "INTERNAL_TRANSFER":return "Transferências";case "OPENING_FUNDING":case "SIMULATION_FUNDING":return "Financiamento simulado";case "REVERSAL":return "Estornos";case "POCKET_DEPOSIT":case "POCKET_WITHDRAWAL":return "Cofrinhos";case "INVESTMENT_BUY":case "INVESTMENT_SELL":return "Investimentos";}
}
export function groupByDate(rows:StatementMovement[]){
 const groups:{date:string;rows:StatementMovement[]}[]=[];
 for(const row of rows){const date=new Date(row.recordedAt).toISOString().slice(0,10);const last=groups[groups.length-1];if(last?.date===date)last.rows.push(row);else groups.push({date,rows:[row]});}
 return groups;
}
export function periodFilters(days:number,now=new Date()):Pick<StatementFilters,"from"|"to">{
 const end=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()));
 const start=new Date(end.getTime()-(days-1)*86400000);
 return {from:start.toISOString().slice(0,10),to:end.toISOString().slice(0,10)};
}
