export const CATEGORIES=["FOOD","TRANSPORT","HOUSING","SHOPPING","SERVICES","HEALTH","EDUCATION","LEISURE","OTHER"] as const;
export type ExpenseCategory=typeof CATEGORIES[number];
export type Category=ExpenseCategory|"UNCLASSIFIED"|"EXCLUDED";
export const ALL_CATEGORIES=[...CATEGORIES,"UNCLASSIFIED","EXCLUDED"] as const;
export type SpendingFilter=Category|"ALL"|"SPENDING";
export type SpendingRequest={month:string;filter:SpendingFilter;search:string;offset:number;limit:25|1000};
export type CategoryStat={category:ExpenseCategory;spentMinor:string;count:number;budgetMinor:string;budgetVersion:number};
export type SpendingRow={journalId:string;counterpartRef:string;contactLabel:string|null;amountMinor:string;recordedAt:string;category:Category;version:number};
export type SpendingTrend={month:string;spentMinor:string};
export type Recurring={counterpartRef:string;contactLabel:string|null;category:ExpenseCategory;count:number;months:number;totalMinor:string;lastDay:string};
export type SpendingPageData={scopeId:string;simulated:true;currency:"EUR";asOf:string;month:string;accountOpen:boolean;spentMinor:string;unclassifiedMinor:string;excludedMinor:string;classifiedCount:number;categories:CategoryStat[];trend:SpendingTrend[];top:SpendingRow[];recurring:Recurring[];offset:number;limit:number;totalCount:number;filteredMinor:string;rows:SpendingRow[]};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,REF=/^WJ-SIM-[A-Z0-9-]{8,64}$/;
const id=(v:unknown):v is string=>typeof v==="string"&&UUID.test(v);
const ref=(v:unknown):v is string=>typeof v==="string"&&REF.test(v);
const unsigned=(v:unknown):v is string=>typeof v==="string"&&/^(0|[1-9][0-9]{0,29})$/.test(v);
const count=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const version=(v:unknown):v is number=>count(v)&&v<=2147483647;
const timestamp=(v:unknown):v is string=>typeof v==="string"&&Number.isFinite(Date.parse(v));
const day=(v:unknown):v is string=>timestamp(v)&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&new Date(v).toISOString().slice(0,10)===v;
const month=(v:unknown):v is string=>day(v)&&v.endsWith("-01");
const label=(v:unknown)=>v===null||(typeof v==="string"&&Array.from(v).length<=64&&!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(v));
const zero=BigInt(0);
export const isExpense=(v:unknown):v is ExpenseCategory=>typeof v==="string"&&CATEGORIES.includes(v as ExpenseCategory);
export function monthShift(month:string,delta:number){const d=new Date(month+"T00:00:00Z");d.setUTCMonth(d.getUTCMonth()+delta);return d.toISOString().slice(0,10);}
export function currentMonth(now=new Date()){return now.toISOString().slice(0,7)+"-01";}
export function defaultSpendingRequest(now=new Date()):SpendingRequest{return {month:currentMonth(now),filter:"ALL",search:"",offset:0,limit:25};}
function validRow(r:SpendingRow,month:string,asOf:string){
 return r&&id(r.journalId)&&ref(r.counterpartRef)&&label(r.contactLabel)&&unsigned(r.amountMinor)&&BigInt(r.amountMinor)>zero&&BigInt(r.amountMinor)<=BigInt(100000000)&&timestamp(r.recordedAt)&&
 new Date(r.recordedAt).toISOString().slice(0,7)===month.slice(0,7)&&Date.parse(r.recordedAt)<=Date.parse(asOf)&&ALL_CATEGORIES.includes(r.category)&&version(r.version)&&(r.version>0||r.category==="UNCLASSIFIED");
}
export function decodeSpending(value:unknown,scope:string,request:SpendingRequest):SpendingPageData{
 if(!value||typeof value!=="object")throw Error("INVALID_SPENDING_DATA");const p=value as SpendingPageData;
 if(!id(scope)||p.scopeId!==scope||p.currency!=="EUR"||p.simulated!==true||!timestamp(p.asOf)||p.month!==request.month||!month(p.month)||typeof p.accountOpen!=="boolean"||
 !unsigned(p.spentMinor)||!unsigned(p.unclassifiedMinor)||!unsigned(p.excludedMinor)||!unsigned(p.filteredMinor)||!count(p.classifiedCount)||!count(p.totalCount)||
 p.offset!==request.offset||p.limit!==request.limit||!Array.isArray(p.categories)||p.categories.length!==CATEGORIES.length||!Array.isArray(p.trend)||p.trend.length!==6||
 !Array.isArray(p.rows)||p.rows.length!==Math.min(p.limit,Math.max(0,p.totalCount-p.offset))||!Array.isArray(p.top)||p.top.length!==Math.min(5,p.classifiedCount)||
 !Array.isArray(p.recurring)||p.recurring.length>10)throw Error("INVALID_SPENDING_DATA");
 let sum=zero,n=0;const seen=new Set<ExpenseCategory>();
 for(const c of p.categories){
  if(!c||!isExpense(c.category)||seen.has(c.category)||!unsigned(c.spentMinor)||!count(c.count)||!unsigned(c.budgetMinor)||BigInt(c.budgetMinor)>BigInt(100000000)||!version(c.budgetVersion)||(c.budgetVersion===0&&c.budgetMinor!=="0"))throw Error("INVALID_SPENDING_CATEGORY");
  seen.add(c.category);sum+=BigInt(c.spentMinor);n+=c.count;
 }
 if(sum!==BigInt(p.spentMinor)||n!==p.classifiedCount)throw Error("INVALID_SPENDING_TOTALS");
 p.trend.forEach((x,i)=>{if(!x||x.month!==monthShift(p.month,i-5)||!unsigned(x.spentMinor))throw Error("INVALID_SPENDING_TREND");});
 if(p.trend[5].spentMinor!==p.spentMinor)throw Error("INVALID_SPENDING_TREND");
 const ids=new Set<string>();let filtered=zero;
 for(const row of p.rows){
  if(!validRow(row,p.month,p.asOf)||ids.has(row.journalId)||(request.filter==="SPENDING"&&!isExpense(row.category))||
   (request.filter!=="ALL"&&request.filter!=="SPENDING"&&row.category!==request.filter))throw Error("INVALID_SPENDING_ROW");
  ids.add(row.journalId);filtered+=BigInt(row.amountMinor);
 }
 if(filtered>BigInt(p.filteredMinor)||(p.offset===0&&p.rows.length===p.totalCount&&filtered!==BigInt(p.filteredMinor)))throw Error("INVALID_SPENDING_TOTALS");
 const topIds=new Set<string>();
 for(const row of p.top){if(!validRow(row,p.month,p.asOf)||!isExpense(row.category)||topIds.has(row.journalId))throw Error("INVALID_SPENDING_TOP");topIds.add(row.journalId);}
 for(const r of p.recurring){if(!r||!ref(r.counterpartRef)||!label(r.contactLabel)||!isExpense(r.category)||!count(r.count)||!count(r.months)||r.months<2||r.months>3||r.count<r.months||!unsigned(r.totalMinor)||!day(r.lastDay)||r.lastDay<monthShift(p.month,-2)||r.lastDay>=monthShift(p.month,1))throw Error("INVALID_SPENDING_RECURRING");}
 if(!p.accountOpen&&(p.spentMinor!=="0"||p.unclassifiedMinor!=="0"||p.excludedMinor!=="0"||p.totalCount!==0))throw Error("INVALID_SPENDING_ACCOUNT");
 return p;
}
export function budgetStatus(stat:CategoryStat){
 const spent=BigInt(stat.spentMinor),limit=BigInt(stat.budgetMinor);
 if(limit===zero)return {state:"NONE" as const,percent:0,remaining:"0"};
 const raw=spent*BigInt(10000)/limit,percent=Number(raw>BigInt(10000)?BigInt(10000):raw)/100;
 return {state:spent>=limit?"LIMIT" as const:spent*BigInt(100)>=limit*BigInt(80)?"NEAR" as const:"OK" as const,percent,remaining:String(limit-spent)};
}
export function expensePercent(amount:string,total:string){const n=BigInt(total);return n===zero?0:Number(BigInt(amount)*BigInt(10000)/n)/100;}
export function comparison(data:SpendingPageData){const previous=BigInt(data.trend[4].spentMinor),current=BigInt(data.spentMinor);return {previous:String(previous),difference:String(current-previous)};}
