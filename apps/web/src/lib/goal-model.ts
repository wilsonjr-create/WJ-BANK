export type Priority="HIGH"|"MEDIUM"|"LOW";
export type GoalStatus="COMPLETED"|"OVERDUE"|"BEHIND"|"ON_TRACK"|"AHEAD"|"ARCHIVED";
export type Goal={pocketId:string;name:string;icon:string;targetMinor:string;savedMinor:string;pocketVersion:number;pocketArchived:boolean;startDay:string;baselineMinor:string;deadline:string;priority:Priority;monthlyMinor:string;version:number;archived:boolean;autoFrequency:"DAILY"|"WEEKLY"|"MONTHLY"|null;autoMinor:string|null;nextDue:string|null};
export type GoalDirectory={scopeId:string;currency:"EUR";simulated:true;asOf:string;goals:Goal[]};
export type GoalPoint={day:string;savedMinor:string};
export type GoalHistory={scopeId:string;pocketId:string;simulated:true;points:GoalPoint[]};
export const PRIORITIES=["HIGH","MEDIUM","LOW"] as const;
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id=(v:unknown):v is string=>typeof v==="string"&&ID.test(v);
const unsigned=(v:unknown):v is string=>typeof v==="string"&&/^(0|[1-9][0-9]{0,29})$/.test(v);
const bounded=(v:unknown):v is string=>unsigned(v)&&BigInt(v)<=BigInt(100000000);
const version=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=1&&v<=2147483647;
export function isoDay(v:unknown):v is string{return typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;}
export function addDays(day:string,n:number){const time=new Date(day+"T00:00:00Z");time.setUTCDate(time.getUTCDate()+n);return time.toISOString().slice(0,10);}
export function addMonth(day:string){const d=new Date(day+"T00:00:00Z"),n=d.getUTCDate();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+1);const last=new Date(d);last.setUTCMonth(last.getUTCMonth()+1);last.setUTCDate(0);d.setUTCDate(Math.min(n,last.getUTCDate()));return d.toISOString().slice(0,10);}
const days=(a:string,b:string)=>Math.round((Date.parse(b)-Date.parse(a))/86400000);
const ceil=(a:bigint,b:bigint)=>(a+b-BigInt(1))/b;
export function decodeGoals(value:unknown,scope:string):GoalDirectory{
 if(!value||typeof value!=="object")throw Error("INVALID_GOALS");
 const d=value as GoalDirectory;
 if(!id(scope)||d.scopeId!==scope||d.currency!=="EUR"||d.simulated!==true||!isoDay(d.asOf)||!Array.isArray(d.goals)||d.goals.length>30)throw Error("INVALID_GOALS");
 const seen=new Set<string>();
 for(const g of d.goals){
  if(!g||!id(g.pocketId)||seen.has(g.pocketId)||typeof g.name!=="string"||g.name.length<1||g.name.length>128||
    !["RESERVE","TRAVEL","HOME","CAR","STUDY","GIFT","OTHER"].includes(g.icon)||!bounded(g.targetMinor)||g.targetMinor==="0"||!unsigned(g.savedMinor)||
    !unsigned(g.baselineMinor)||!bounded(g.monthlyMinor)||!version(g.version)||!version(g.pocketVersion)||typeof g.archived!=="boolean"||typeof g.pocketArchived!=="boolean"||
    !isoDay(g.startDay)||!isoDay(g.deadline)||g.deadline<=g.startDay||g.startDay>d.asOf||!PRIORITIES.includes(g.priority))throw Error("INVALID_GOALS");
  if(g.autoFrequency===null?(g.autoMinor!==null||g.nextDue!==null):(!["DAILY","WEEKLY","MONTHLY"].includes(g.autoFrequency)||!bounded(g.autoMinor)||g.autoMinor==="0"||!isoDay(g.nextDue)||g.pocketArchived))throw Error("INVALID_GOALS");
  seen.add(g.pocketId);
 }
 return d;
}
export function decodeGoalHistory(value:unknown,scope:string,pocketId:string):GoalHistory{
 if(!value||typeof value!=="object")throw Error("INVALID_GOAL_HISTORY");
 const h=value as GoalHistory;
 if(h.scopeId!==scope||h.pocketId!==pocketId||!id(scope)||!id(pocketId)||h.simulated!==true||!Array.isArray(h.points)||h.points.length>90)throw Error("INVALID_GOAL_HISTORY");
 let prior="";
 for(const p of h.points){if(!p||!isoDay(p.day)||p.day<=prior||!unsigned(p.savedMinor))throw Error("INVALID_GOAL_HISTORY");prior=p.day;}
 return h;
}
export function planGoal(g:Goal,today:string){
 const target=BigInt(g.targetMinor),saved=BigInt(g.savedMinor),baseline=BigInt(g.baselineMinor);
 const left=saved>=target?BigInt(0):target-saved,span=Math.max(1,days(g.startDay,g.deadline)),elapsed=Math.min(span,Math.max(0,days(g.startDay,today)));
 const expected=baseline>=target?target:baseline+ceil((target-baseline)*BigInt(elapsed),BigInt(span));
 const status:GoalStatus=g.archived||g.pocketArchived?"ARCHIVED":left===BigInt(0)?"COMPLETED":today>=g.deadline?"OVERDUE":saved<expected?"BEHIND":saved>expected?"AHEAD":"ON_TRACK";
 // Monthly recommendations count calendar contributions through the deadline, with a final payment on the deadline if less than one month remains.
 let installments=0,day=today;
 if(today<g.deadline){while(day<g.deadline&&installments<121){day=addMonth(day);installments++;}}
 const required=left===BigInt(0)?BigInt(0):ceil(left,BigInt(Math.max(1,installments)));
 const monthly=BigInt(g.monthlyMinor);
 let projection:string|null=null;
 if(left>BigInt(0)&&monthly>BigInt(0)&&status!=="ARCHIVED"){
  const count=ceil(left,monthly);
  if(count<=BigInt(120)){let date=today;for(let n=0;n<Number(count);n++)date=addMonth(date);projection=date;}
 }
 const percent=Number((saved>=target?target:saved)*BigInt(10000)/target)/100;
 return {left:String(left),required:String(required),expected:String(expected),projection,status,percent,installments,daysLeft:Math.max(0,days(today,g.deadline))};
}
export function contributionCalendar(g:Goal,today:string){
 if(g.archived||g.pocketArchived||!g.autoFrequency||!g.nextDue||!g.autoMinor)return [];
 let day=g.nextDue;
 const result:{day:string;amountMinor:string;pending:boolean}[]=[];
 for(let i=0;i<6;i++){
  result.push({day,amountMinor:g.autoMinor,pending:i===0&&day<=today});
  const base=day<today?today:day;day=g.autoFrequency==="DAILY"?addDays(base,1):g.autoFrequency==="WEEKLY"?addDays(base,7):addMonth(base);
 }
 return result;
}
export function goalTotals(goals:Goal[]){
 let saved=BigInt(0),target=BigInt(0),left=BigInt(0);let count=0,completed=0;
 for(const g of goals){if(g.archived||g.pocketArchived)continue;const s=BigInt(g.savedMinor),t=BigInt(g.targetMinor);saved+=s;target+=t;left+=s<t?t-s:BigInt(0);count++;if(s>=t)completed++;}
 return {saved:String(saved),target:String(target),left:String(left),count,completed};
}
