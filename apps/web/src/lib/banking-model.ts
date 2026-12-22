import type { BalancePoint, Period } from "./demo-history";

export type Identity = { scopeId:string;kind:"DEMO"|"REGISTERED";expiresAt:string;customerId?:string|null };
export type Account = {accountId:string;publicRef:string;currency:"EUR";status:"ACTIVE"|"FROZEN"|"CLOSED";balanceMinor:string;identityKind:Identity["kind"];simulated:true};
export type LedgerMovement = {journalId:string;operationType:string;amountMinor:string;recordedAt:string;transferId:string|null;counterpartRef:string|null};
export type Funding = {status:"AVAILABLE"|"CLAIMED"|"ACCOUNT_UNAVAILABLE"|"ACCOUNT_NOT_OPEN"|"SCOPE_INACTIVE";fundingId:string|null;amountMinor:string|null;recordedAt:string|null;replayed:boolean};
export type Snapshot = {identity:Identity;account:Account|null;movements:LedgerMovement[];funding:Funding|null;capturedAt:string;simulated:true};
export type TransferReceipt = {transferId:string;recipientRef:string;amountMinor:string;currency:"EUR";recordedAt:string;replayed:boolean;simulated:true};
export type PendingTransfer = {key:string;recipientRef:string;amountMinor:string};

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const PUBLIC_REF=/^WJ-SIM-[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;
const dateValid=(v:unknown):v is string=>typeof v==="string"&&Number.isFinite(Date.parse(v));

export function exactMinor(value:unknown):number {
  if(typeof value!=="string"||! /^-?(0|[1-9][0-9]*)$/.test(value))throw Error("INVALID_MINOR");
  const number=Number(value);
  if(!Number.isSafeInteger(number)||Math.abs(number)>10_000_000_000_000)throw Error("UNSAFE_MINOR");
  return number;
}
export function validPending(value:unknown):value is PendingTransfer{
  if(!value||typeof value!=="object")return false;
  const p=value as PendingTransfer;
  try{return typeof p.key==="string"&&UUID.test(p.key)&&typeof p.recipientRef==="string"&&PUBLIC_REF.test(p.recipientRef)
    &&exactMinor(p.amountMinor)>0&&exactMinor(p.amountMinor)<=100000000;}
  catch{return false;}
}
export function decodeSnapshot(value:unknown):Snapshot{
  if(!value||typeof value!=="object")throw Error("INVALID_SNAPSHOT");
  const s=value as Snapshot;
  if(s.simulated!==true||!s.identity||!UUID.test(s.identity.scopeId)||
     !["DEMO","REGISTERED"].includes(s.identity.kind)||!dateValid(s.identity.expiresAt)||
     !dateValid(s.capturedAt)||!Array.isArray(s.movements)||s.movements.length>50)throw Error("INVALID_SNAPSHOT");
  // Additive field: older cores may omit the ID; never accept a demo customer ID.
  const customerId=s.identity.customerId;
  if(customerId!==undefined&&customerId!==null&&
     (s.identity.kind!=="REGISTERED"||typeof customerId!=="string"||! /^[a-z0-9][a-z0-9._-]{3,31}$/.test(customerId)))throw Error("INVALID_CUSTOMER_ID");
  if(s.account!==null){
    const a=s.account;
    if(!a||a.simulated!==true||!UUID.test(a.accountId)||!PUBLIC_REF.test(a.publicRef)||
      a.currency!=="EUR"||a.identityKind!==s.identity.kind||!["ACTIVE","FROZEN","CLOSED"].includes(a.status)||
      exactMinor(a.balanceMinor)<0)throw Error("INVALID_ACCOUNT");
  }else if(s.movements.length||s.funding!==null)throw Error("INVALID_EMPTY_ACCOUNT");
  const ids=new Set<string>();
  for(const m of s.movements){
    if(!m||!UUID.test(m.journalId)||ids.has(m.journalId)||!dateValid(m.recordedAt)||typeof m.operationType!=="string"||
      (m.transferId!==null&&!UUID.test(m.transferId))||(m.counterpartRef!==null&&!PUBLIC_REF.test(m.counterpartRef)))throw Error("INVALID_MOVEMENT");
    ids.add(m.journalId);exactMinor(m.amountMinor);
  }
  if(s.funding!==null){
    const f=s.funding;
    if(s.identity.kind!=="REGISTERED"||!f||!["AVAILABLE","CLAIMED","ACCOUNT_UNAVAILABLE","ACCOUNT_NOT_OPEN","SCOPE_INACTIVE"].includes(f.status)||
      ((f.status==="AVAILABLE"||f.status==="CLAIMED")&&exactMinor(f.amountMinor)!==1000000))throw Error("INVALID_FUNDING");
    if(f.status==="CLAIMED"&&(!f.fundingId||!UUID.test(f.fundingId)||!dateValid(f.recordedAt)))throw Error("INVALID_FUNDING");
  }
  return s;
}

// Daily closing balances derived backward from a consistent ledger snapshot.
// Do not project dates earlier than the oldest available movement.
export function ledgerHistory(snapshot:Snapshot|null,period:Period):BalancePoint[]{
  if(!snapshot?.account||!snapshot.movements.length)return [];
  const dayMs=86400000;
  const today=Date.parse(new Date(snapshot.capturedAt).toISOString().slice(0,10)+"T00:00:00Z");
  const days=new Map<number,number>();
  for(const movement of snapshot.movements){
    const day=Date.parse(new Date(movement.recordedAt).toISOString().slice(0,10)+"T00:00:00Z");
    if(day>today)return [];
    const sum=(days.get(day)??0)+exactMinor(movement.amountMinor);
    if(!Number.isSafeInteger(sum))return [];
    days.set(day,sum);
  }
  const earliest=Math.min(...days.keys());
  const start=Math.max(earliest,today-(period-1)*dayMs);
  let cents=exactMinor(snapshot.account.balanceMinor);
  const points:BalancePoint[]=[];
  for(let day=today;day>=start;day-=dayMs){
    if(!Number.isSafeInteger(cents)||cents<0)return [];
    points.push({date:new Date(day).toISOString().slice(0,10),cents});
    cents-=days.get(day)??0;
  }
  return points.reverse();
}

/** Transfer workspace: integer cents, source data from the authenticated snapshot. */
export const MAX_TRANSFER_MINOR=100_000_000;
export type TransferDraft={recipientRef:string;amountMinor:string};
export type TransferDirection="all"|"sent"|"received";
export type TransferPeriod="all"|7|30|90;
export type TransferRow={journalId:string;transferId:string;counterpartRef:string;recordedAt:string;amount:number;operationType:"INTERNAL_TRANSFER"};
export function transferDraftError(snapshot:Snapshot,reference:string,minor:number|null):string{
 if(snapshot.identity.kind!=="REGISTERED")return "A demo não envia nem recebe transferências de clientes registados.";
 if(!snapshot.account)return "Abra a sua conta primeiro.";
 if(snapshot.account.status!=="ACTIVE")return "A conta não está ativa.";
 if(!PUBLIC_REF.test(reference)||minor===null||!Number.isSafeInteger(minor)||minor<1||minor>MAX_TRANSFER_MINOR)return "Introduza uma referência WJ-SIM válida e um montante entre 0,01 € e 1.000.000,00 €.";
 if(reference===snapshot.account.publicRef)return "Não pode transferir para a sua própria conta.";
 if(minor>exactMinor(snapshot.account.balanceMinor))return "Saldo insuficiente para a transferência.";
 return "";
}
export function decodeTransferReceipt(value:unknown,operation:PendingTransfer):TransferReceipt{
 if(!validPending(operation)||!value||typeof value!=="object")throw Error("INVALID_RECEIPT");
 const r=value as TransferReceipt;
 if(r.simulated!==true||r.currency!=="EUR"||typeof r.transferId!=="string"||!UUID.test(r.transferId)||!dateValid(r.recordedAt)||typeof r.replayed!=="boolean"||r.recipientRef!==operation.recipientRef||r.amountMinor!==operation.amountMinor)throw Error("INVALID_RECEIPT");
 return r;
}
/** Only matching terminal codes from the authoritative transfer endpoint may clear a pending key.
 * A key conflict, session failure, network/parse error or unknown rejection is not proof of non-execution.
 */
export function definitiveTransferRejection(status:number,code:string):boolean{
 return (status===400&&["INVALID_TRANSFER","SELF_TRANSFER"].includes(code))||(status===404&&code==="RECIPIENT_UNAVAILABLE")||(status===409&&["INSUFFICIENT_FUNDS","SENDER_ACCOUNT_UNAVAILABLE"].includes(code));
}
export function transferRows(snapshot:Snapshot):TransferRow[]{
 const end=Date.parse(snapshot.capturedAt);
 return snapshot.movements.flatMap(m=>{
  if(m.operationType!=="INTERNAL_TRANSFER"||!m.transferId||!UUID.test(m.transferId)||!m.counterpartRef||!PUBLIC_REF.test(m.counterpartRef)||!dateValid(m.recordedAt)||Date.parse(m.recordedAt)>end)return [];
  const amount=exactMinor(m.amountMinor);
  return amount!==0?[{journalId:m.journalId,transferId:m.transferId,counterpartRef:m.counterpartRef,recordedAt:m.recordedAt,amount,operationType:"INTERNAL_TRANSFER" as const}]:[];
 }).sort((a,b)=>Date.parse(b.recordedAt)-Date.parse(a.recordedAt)||a.journalId.localeCompare(b.journalId));
}
export function filterTransferRows(rows:readonly TransferRow[],capturedAt:string,direction:TransferDirection,period:TransferPeriod,query:string,visible:boolean):TransferRow[]{
 const end=Date.parse(capturedAt);
 if(!Number.isFinite(end)||!["all",7,30,90].includes(period)||!["all","sent","received"].includes(direction))throw Error("INVALID_TRANSFER_FILTER");
 const start=period==="all"?-Infinity:Math.floor(end/86400000)*86400000-(period-1)*86400000;
 const needle=visible?query.trim().toUpperCase():"";
 return rows.filter(row=>{
  const time=Date.parse(row.recordedAt);
  return time>=start&&time<=end&&(direction==="all"||(direction==="sent"?row.amount<0:row.amount>0))&&(!needle||[row.counterpartRef,row.transferId,row.recordedAt].some(value=>value.toUpperCase().includes(needle)));
 });
}
export function summarizeTransfers(rows:readonly TransferRow[]){
 let sent=0,received=0,sentCount=0,receivedCount=0;
 for(const row of rows){if(row.amount<0){sent-=row.amount;sentCount++;}else if(row.amount>0){received+=row.amount;receivedCount++;}}
 if(!Number.isSafeInteger(sent)||!Number.isSafeInteger(received))throw Error("UNSAFE_TOTAL");
 return {sent,received,sentCount,receivedCount,count:sentCount+receivedCount};
}
export function recentTransferReferences(rows:readonly TransferRow[]):string[]{
 return [...new Set(rows.map(row=>row.counterpartRef))];
}
export function transferReceiptText(row:Pick<TransferRow,"transferId"|"counterpartRef"|"recordedAt"|"amount">):string{
 if(!UUID.test(row.transferId)||!PUBLIC_REF.test(row.counterpartRef)||!dateValid(row.recordedAt)||!Number.isSafeInteger(row.amount)||row.amount===0)throw Error("INVALID_RECEIPT");
 const cents=Math.abs(row.amount);
 const amount=Math.floor(cents/100)+"."+String(cents%100).padStart(2,"0");
 return ["WJ BANK — SIMULATION / NO REAL MONEY","Simulation receipt — ledger-confirmed transfer","Direction: "+(row.amount<0?"SENT":"RECEIVED"),"Amount: "+amount+" EUR","Recorded at UTC: "+new Date(row.recordedAt).toISOString(),"Transfer ID: "+row.transferId,"Counterparty (simulated): "+row.counterpartRef,"Not a real bank transfer or proof of real payment."].join("\n")+"\n";
}
type PendingStorage={getItem:(key:string)=>string|null;setItem:(key:string,value:string)=>void;removeItem:(key:string)=>void};
/** One in-flight operation per scope in this tab. Compatible with historic pending keys. */
export function createTransferPendingStore(storage:()=>PendingStorage|null){
 const memory=new Map<string,PendingTransfer|null>(),locks=new Set<string>();
 const key=(scope:string)=>"wjbank.transfer.pending."+scope;
 const same=(a:PendingTransfer,b:PendingTransfer)=>a.key===b.key&&a.recipientRef===b.recipientRef&&a.amountMinor===b.amountMinor;
 function read(scope:string):PendingTransfer|null{
  if(!UUID.test(scope))return null;
  if(memory.has(scope)){const cached=memory.get(scope);return cached?{...cached}:null;}
  let pending:PendingTransfer|null=null;
  try{const raw=storage()?.getItem(key(scope));if(raw){const parsed:unknown=JSON.parse(raw);if(validPending(parsed))pending={key:parsed.key,recipientRef:parsed.recipientRef,amountMinor:parsed.amountMinor};}}catch{}
  memory.set(scope,pending);return pending?{...pending}:null;
 }
 function save(scope:string,pending:PendingTransfer):boolean{
  if(!UUID.test(scope)||!validPending(pending))return false;
  const current=read(scope);
  if(current&&!same(current,pending))return false;
  const copy={key:pending.key,recipientRef:pending.recipientRef,amountMinor:pending.amountMinor};memory.set(scope,copy);try{storage()?.setItem(key(scope),JSON.stringify(copy));}catch{}
  return true;
 }
 function clear(scope:string,operation:PendingTransfer):boolean{
  const current=read(scope);
  if(!current||!same(current,operation))return false;
  memory.set(scope,null);try{storage()?.removeItem(key(scope));}catch{}
  return true;
 }
 return {read,save,clear,claim(scope:string){if(!UUID.test(scope)||locks.has(scope))return false;locks.add(scope);return true;},release(scope:string){locks.delete(scope);},busy(scope:string){return locks.has(scope);}};
}
