export const POCKET_ICONS=["RESERVE","TRAVEL","HOME","CAR","STUDY","GIFT","OTHER"] as const;
export type PocketIcon=typeof POCKET_ICONS[number];
export const FREQUENCIES=["DAILY","WEEKLY","MONTHLY"] as const;
export type Frequency=typeof FREQUENCIES[number];
export type Pocket={id:string;name:string;icon:PocketIcon;targetMinor:string;savedMinor:string;version:number;archived:boolean;autoFrequency:Frequency|null;autoMinor:string|null;nextDue:string|null;lastRun:string|null;lastResult:"COMPLETED"|"INSUFFICIENT_FUNDS"|"ACCOUNT_UNAVAILABLE"|null};
export type PocketDirectory={scopeId:string;currency:"EUR";simulated:true;availableMinor:string;reservedMinor:string;pockets:Pocket[]};
export type PocketDirection="DEPOSIT"|"WITHDRAW";
export type PocketOperation={id:string;key:string;direction:PocketDirection;amountMinor:string};
export type PocketReceipt={scopeId:string;pocketId:string;key:string;direction:PocketDirection;amountMinor:string;movementId:string;journalId:string;replayed:boolean;simulated:true};
export type PocketMovement={id:string;journalId:string;direction:PocketDirection;source:"MANUAL"|"AUTO";amountMinor:string;recordedAt:string};
export type PocketHistory={scopeId:string;pocketId:string;totalCount:number;movements:PocketMovement[];simulated:true};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id=(v:unknown):v is string=>typeof v==="string"&&UUID.test(v);
const unsigned=(v:unknown):v is string=>typeof v==="string"&&/^(0|[1-9][0-9]{0,29})$/.test(v);
const positive=(v:unknown):v is string=>unsigned(v)&&BigInt(v)>BigInt(0)&&BigInt(v)<=BigInt(100000000);
const direction=(v:unknown):v is PocketDirection=>v==="DEPOSIT"||v==="WITHDRAW";
const date=(v:unknown):v is string=>typeof v==="string"&&Number.isFinite(Date.parse(v));
const isoDay=(v:unknown):v is string=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&date(v)&&new Date(v).toISOString().slice(0,10)===v;
export function validPocketName(value:unknown):value is string{return typeof value==="string"&&value.trim()===value&&Array.from(value).length>=1&&Array.from(value).length<=64&&value.length<=128&&!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value)}
export function pocketMinor(value:string):string|null{
 const text=value.trim().replace(/[٠-٩۰-۹０-９]/g,digit=>String(digit.charCodeAt(0)-(digit>="０"?0xff10:digit>="۰"?0x06f0:0x0660))).replace(/[,.٫．，]/g,".");if(!/^\d{1,7}(?:[.,]\d{1,2})?$/.test(text))return null;
 const [whole,fraction=""]=text.replace(",",".").split(".");
 const n=BigInt(whole)*BigInt(100)+BigInt(fraction.padEnd(2,"0"));
 return positive(String(n))?String(n):null;
}
export function pocketProgress(saved:string,target:string):number{
 if(!unsigned(saved)||!positive(target))return 0;
 const bp=BigInt(saved)*BigInt(10000)/BigInt(target);
 return Number(bp>BigInt(10000)?BigInt(10000):bp)/100;
}
export function decodePockets(value:unknown,scope:string):PocketDirectory{
 if(!value||typeof value!=="object")throw Error("INVALID_POCKET_DIRECTORY");
 const v=value as PocketDirectory;
 if(!id(scope)||v.scopeId!==scope||v.simulated!==true||v.currency!=="EUR"||!unsigned(v.availableMinor)||!unsigned(v.reservedMinor)||!Array.isArray(v.pockets)||v.pockets.length>30)throw Error("INVALID_POCKET_DIRECTORY");
 const seen=new Set<string>();let sum=BigInt(0);
 for(const p of v.pockets){
   if(!p||!id(p.id)||seen.has(p.id)||!validPocketName(p.name)||!POCKET_ICONS.includes(p.icon)||!positive(p.targetMinor)||!unsigned(p.savedMinor)||
      !Number.isSafeInteger(p.version)||p.version<1||typeof p.archived!=="boolean"||(p.archived&&p.savedMinor!=="0")||
      (p.autoFrequency===null?(p.autoMinor!==null||p.nextDue!==null):(!FREQUENCIES.includes(p.autoFrequency)||!positive(p.autoMinor)||!isoDay(p.nextDue)||p.archived))||
      (p.lastRun!==null&&!date(p.lastRun))||(p.lastResult!==null&&!["COMPLETED","INSUFFICIENT_FUNDS","ACCOUNT_UNAVAILABLE"].includes(p.lastResult)))throw Error("INVALID_POCKET");
   seen.add(p.id);sum+=BigInt(p.savedMinor);
 }
 if(sum!==BigInt(v.reservedMinor))throw Error("INVALID_RESERVED_TOTAL");
 return v;
}
export function decodePocketHistory(value:unknown,scope:string,pocketId:string):PocketHistory{
 if(!value||typeof value!=="object")throw Error("INVALID_POCKET_HISTORY");
 const v=value as PocketHistory;
 if(!id(scope)||v.scopeId!==scope||!id(pocketId)||v.pocketId!==pocketId||v.simulated!==true||!Number.isSafeInteger(v.totalCount)||v.totalCount<0||
 !Array.isArray(v.movements)||v.movements.length!==Math.min(v.totalCount,50))throw Error("INVALID_POCKET_HISTORY");
 const ids=new Set<string>(),journals=new Set<string>();
 for(const row of v.movements){if(!row||!id(row.id)||!id(row.journalId)||ids.has(row.id)||journals.has(row.journalId)||!direction(row.direction)||
 !["MANUAL","AUTO"].includes(row.source)||(row.source==="AUTO"&&row.direction!=="DEPOSIT")||!positive(row.amountMinor)||!date(row.recordedAt))throw Error("INVALID_POCKET_MOVEMENT");ids.add(row.id);journals.add(row.journalId);}
 return v;
}
export function validPocketOperation(value:unknown):value is PocketOperation{
 if(!value||typeof value!=="object")return false;const p=value as PocketOperation;
 return id(p.id)&&id(p.key)&&direction(p.direction)&&positive(p.amountMinor);
}
export function decodePocketReceipt(value:unknown,scope:string,operation:PocketOperation):PocketReceipt{
 if(!value||typeof value!=="object"||!validPocketOperation(operation))throw Error("INVALID_POCKET_RECEIPT");
 const r=value as PocketReceipt;
 if(r.simulated!==true||r.scopeId!==scope||r.pocketId!==operation.id||r.key!==operation.key||r.direction!==operation.direction||r.amountMinor!==operation.amountMinor||
 !id(r.movementId)||!id(r.journalId)||typeof r.replayed!=="boolean")throw Error("INVALID_POCKET_RECEIPT");
 return r;
}
export function nextUtcDay(now=new Date()):string{return new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()+1)).toISOString().slice(0,10);}
export function pocketMoveError(directory:PocketDirectory,pocket:Pocket,direction:PocketDirection,amount:string|null){
 if(!amount||!positive(amount)||pocket.archived||!directory.pockets.some(p=>p.id===pocket.id))return "Verifique os dados do cofrinho.";
 if(BigInt(amount)>BigInt(direction==="DEPOSIT"?directory.availableMinor:pocket.savedMinor))return direction==="DEPOSIT"?"Saldo insuficiente.":"Saldo reservado insuficiente.";
 return "";
}
type StorageLike={getItem(key:string):string|null;setItem(key:string,value:string):void;removeItem(key:string):void};
export function createPocketPendingStore(storage:()=>StorageLike|null){
 const key=(scope:string)=>"wjbank.pocket.pending."+scope;
 function read(scope:string):PocketOperation|null{
  if(!id(scope))return null;
  try{const json=storage()?.getItem(key(scope));if(!json)return null;const v=JSON.parse(json);return validPocketOperation(v)?v:null;}catch{return null;}
 }
 function equal(a:PocketOperation,b:PocketOperation){return a.id===b.id&&a.key===b.key&&a.direction===b.direction&&a.amountMinor===b.amountMinor;}
 function save(scope:string,p:PocketOperation){
  if(!id(scope)||!validPocketOperation(p))throw Error("INVALID_POCKET_OPERATION");
  const s=storage();if(!s)throw Error("PENDING_STORAGE_UNAVAILABLE");
  const existing=read(scope);if(existing&&!equal(existing,p))throw Error("PENDING_POCKET_OPERATION");
  s.setItem(key(scope),JSON.stringify(p));
  const verified=read(scope);if(!verified||!equal(verified,p))throw Error("PENDING_STORAGE_UNAVAILABLE");
 }
 function clear(scope:string,p:PocketOperation){const current=read(scope);if(current&&equal(current,p))storage()?.removeItem(key(scope));}
 return {read,save,clear};
}
