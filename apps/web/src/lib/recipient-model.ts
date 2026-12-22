/** Recipient read model. No credentials, scope from the client body, or balance of another account. */
export const MAX_RECIPIENTS=100;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF=/^WJ-SIM-[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;
const CUSTOMER=/^wj-[0-9]{4}-[0-9]{4}-[0-9]{4}$/;
export type Recipient={id:string;recipientRef:string;label:string;favorite:boolean;available:boolean;version:number};
export type Directory={scopeId:string;contacts:Recipient[];simulated:true};
export type RecipientLookup={scopeId:string;recipientRef:string;available:true;simulated:true};
export type RecipientMovement={transferId:string;recordedAt:string;amountMinor:string};
export type RecipientActivity={scopeId:string;contactId:string;sentMinor:string;receivedMinor:string;totalCount:number;movements:RecipientMovement[];simulated:true};
export function normalizeRecipientQuery(raw:string):string|null{
 if(raw.length>64)return null;
 const lower=raw.trim().toLowerCase(),upper=raw.trim().toUpperCase();
 return CUSTOMER.test(lower)?lower:REF.test(upper)?upper:null;
}
export function validRecipientLabel(raw:unknown):raw is string{
 return typeof raw==="string"&&raw.trim()===raw&&raw.length>0&&raw.length<=128&&Array.from(raw).length<=64&&!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(raw);
}
const id=(value:unknown):value is string=>typeof value==="string"&&UUID.test(value);
const ref=(value:unknown):value is string=>typeof value==="string"&&REF.test(value);
const minor=(value:unknown,signed=false):value is string=>typeof value==="string"&&(signed?/^-?(0|[1-9][0-9]*)$/:/^(0|[1-9][0-9]*)$/).test(value)&&Number.isSafeInteger(Number(value))&&Math.abs(Number(value))<=10_000_000_000_000;
function envelope(value:unknown,scope:string):Record<string,unknown>{
 if(!value||typeof value!=="object"||!id(scope))throw Error("INVALID_RECIPIENT_RESPONSE");
 const v=value as Record<string,unknown>;
 if(v.scopeId!==scope||v.simulated!==true)throw Error("INVALID_RECIPIENT_RESPONSE");
 return v;
}
export function decodeDirectory(value:unknown,scope:string):Directory{
 const v=envelope(value,scope);if(!Array.isArray(v.contacts)||v.contacts.length>MAX_RECIPIENTS)throw Error("INVALID_DIRECTORY");
 const ids=new Set<string>(),refs=new Set<string>();
 const contacts=v.contacts.map((row:unknown)=>{
  if(!row||typeof row!=="object")throw Error("INVALID_CONTACT");
  const r=row as Recipient;
  if(!id(r.id)||!ref(r.recipientRef)||!validRecipientLabel(r.label)||typeof r.favorite!=="boolean"||typeof r.available!=="boolean"||!Number.isSafeInteger(r.version)||r.version<1||r.version>2147483647||ids.has(r.id)||refs.has(r.recipientRef))throw Error("INVALID_CONTACT");
  ids.add(r.id);refs.add(r.recipientRef);
  return {id:r.id,recipientRef:r.recipientRef,label:r.label,favorite:r.favorite,available:r.available,version:r.version};
 });
 return {scopeId:scope,contacts,simulated:true};
}
export function decodeLookup(value:unknown,scope:string):RecipientLookup{
 const v=envelope(value,scope);if(!ref(v.recipientRef)||v.available!==true)throw Error("INVALID_LOOKUP");
 return {scopeId:scope,recipientRef:v.recipientRef,available:true,simulated:true};
}
export function decodeRecipientActivity(value:unknown,scope:string,contactId:string):RecipientActivity{
 const v=envelope(value,scope);
 if(!id(contactId)||v.contactId!==contactId||!minor(v.sentMinor)||!minor(v.receivedMinor)||typeof v.totalCount!=="number"||!Number.isSafeInteger(v.totalCount)||v.totalCount<0||!Array.isArray(v.movements)||v.movements.length!==Math.min(v.totalCount,50))throw Error("INVALID_ACTIVITY");
 const ids=new Set<string>();
 const movements=v.movements.map((row:unknown)=>{
  if(!row||typeof row!=="object")throw Error("INVALID_MOVEMENT");
  const r=row as RecipientMovement;
  if(!id(r.transferId)||ids.has(r.transferId)||!minor(r.amountMinor,true)||Number(r.amountMinor)===0||typeof r.recordedAt!=="string"||!Number.isFinite(Date.parse(r.recordedAt)))throw Error("INVALID_MOVEMENT");
  ids.add(r.transferId);return {transferId:r.transferId,recordedAt:r.recordedAt,amountMinor:r.amountMinor};
 });
 const sent=movements.reduce((sum,r)=>sum+Math.max(0,-Number(r.amountMinor)),0),received=movements.reduce((sum,r)=>sum+Math.max(0,Number(r.amountMinor)),0);
 if(sent>Number(v.sentMinor)||received>Number(v.receivedMinor)||(v.totalCount<=50&&(sent!==Number(v.sentMinor)||received!==Number(v.receivedMinor))))throw Error("INVALID_ACTIVITY_TOTALS");
 return {scopeId:scope,contactId,sentMinor:v.sentMinor,receivedMinor:v.receivedMinor,totalCount:v.totalCount,movements,simulated:true};
}
export function filterRecipients(contacts:readonly Recipient[],query:string,favorites:boolean,visible:boolean):Recipient[]{
 const normalize=(text:string)=>text.normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().toLowerCase();
 const needle=visible?normalize(query):"";
 return contacts.filter(item=>(!favorites||item.favorite)&&(!needle||normalize(item.label+" "+item.recipientRef).includes(needle)));
}
