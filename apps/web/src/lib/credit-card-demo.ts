/** Local credit simulator. No issuer, card credentials, external authorisation or financial API. */
export type CreditCardId="physical"|"virtual";
export type CreditChannel="chip"|"contactless"|"online";
export type CreditControl="contactless"|"online"|"international";
export const CREDIT_CATEGORIES=["Compras","Supermercado","Restaurantes","Viagens","Outros"] as const;
export type CreditCategory=typeof CREDIT_CATEGORIES[number];
export type CreditCard={id:CreditCardId;suffix:string;frozen:boolean;controls:Record<CreditControl,boolean>};
export type CreditAttempt={id:number;cardId:CreditCardId;channel:CreditChannel;international:boolean;category:CreditCategory;amountMinor:number;installments:number;date:string;cycle:string;approved:boolean;reason:string};
export type CreditPayment={id:number;cycle:string;amountMinor:number;date:string};
export type CreditState={asOf:string;initialCycle:string;limitMinor:number;initialUsedMinor:number;advances:number;cards:CreditCard[];attempts:CreditAttempt[];payments:CreditPayment[];notice:string};
export type InvoiceLine={id:string;label:string;cardId:CreditCardId|null;amountMinor:number;number:number;count:number};
export type CreditInvoice={cycle:string;close:string;due:string;charged:number;paid:number;outstanding:number;status:"open"|"closed"|"overdue"|"paid"|"future";lines:InvoiceLine[]};
export type CreditAction=
 |{type:"create-virtual"}
 |{type:"freeze";id:CreditCardId;frozen:boolean}
 |{type:"control";id:CreditCardId;control:CreditControl;enabled:boolean}
 |{type:"purchase";id:CreditCardId;channel:CreditChannel;international:boolean;category:CreditCategory;minor:number;installments:number;accountActive:boolean}
 |{type:"payment";cycle:string;minor:number;accountActive:boolean;balanceMinor:number}
 |{type:"advance"}
 |{type:"reset";date:string};
export const MAX_CREDIT_ATTEMPTS=100,MAX_CREDIT_PAYMENTS=100,MAX_CREDIT_ADVANCES=24;
const keys:CreditControl[]=["contactless","online","international"];
const channels:CreditChannel[]=["chip","contactless","online"];
const ym=/^\d{4}-(0[1-9]|1[0-2])$/;
const month=(d:string)=>d.slice(0,7);
export function shiftCycle(cycle:string,delta:number):string{
 if(!ym.test(cycle)||!Number.isSafeInteger(delta))throw Error("INVALID_CYCLE");
 const d=new Date(cycle+"-01T00:00:00Z");d.setUTCMonth(d.getUTCMonth()+delta);return d.toISOString().slice(0,7);
}
export function dateUTC(value:string):string{
 if(!Number.isFinite(Date.parse(value)))throw Error("INVALID_DATE");
 return new Date(value).toISOString().slice(0,10);
}
export function billingCycle(date:string):string{
 const day=dateUTC(date),cycle=month(day);return Number(day.slice(8,10))<=20?cycle:shiftCycle(cycle,1);
}
export const closingDate=(cycle:string)=>cycle+"-20";
export const dueDate=(cycle:string)=>shiftCycle(cycle,1)+"-05";
export function validCreditPurchase(minor:number,count:number):boolean{
 return Number.isSafeInteger(minor)&&minor>0&&minor<=100_000_000&&Number.isSafeInteger(count)&&count>=1&&count<=12&&minor>=count;
}
export function splitInstallments(minor:number,count:number):number[]{
 if(!validCreditPurchase(minor,count))throw Error("INVALID_INSTALLMENTS");
 const base=Math.floor(minor/count),remainder=minor%count;
 return Array.from({length:count},(_,i)=>base+(i<remainder?1:0));
}
function card(id:CreditCardId):CreditCard{
 return {id,suffix:id==="physical"?"9062":"3185",frozen:false,controls:{contactless:id==="physical",online:true,international:false}};
}
export function initialCreditDemo(date:string,limitMinor:number,initialUsedMinor:number):CreditState{
 if(!Number.isSafeInteger(limitMinor)||limitMinor<1||limitMinor>100_000_000||!Number.isSafeInteger(initialUsedMinor)||initialUsedMinor<0||initialUsedMinor>limitMinor)throw Error("INVALID_CREDIT_CONFIG");
 const asOf=dateUTC(date);
 return {asOf,initialCycle:billingCycle(asOf),limitMinor,initialUsedMinor,advances:0,cards:[card("physical")],attempts:[],payments:[],notice:""};
}
export function creditUsedMinor(state:CreditState):number{
 return state.initialUsedMinor+state.attempts.reduce((sum,item)=>sum+(item.approved?item.amountMinor:0),0)-state.payments.reduce((sum,item)=>sum+item.amountMinor,0);
}
export function creditAvailableMinor(state:CreditState):number{return state.limitMinor-creditUsedMinor(state);}
export function creditPaymentBudget(state:CreditState,balanceMinor:number):number{
 if(!Number.isSafeInteger(balanceMinor)||balanceMinor<0)return 0;
 return Math.max(0,balanceMinor-state.payments.reduce((sum,item)=>sum+item.amountMinor,0));
}
export function creditInvoices(state:CreditState):CreditInvoice[]{
 const open=billingCycle(state.asOf);
 const ledger=new Map<string,InvoiceLine[]>();
 function add(cycle:string,line:InvoiceLine){const list=ledger.get(cycle)??[];list.push(line);ledger.set(cycle,list);}
 add(state.initialCycle,{id:"initial",label:"Saldo inicial de crédito simulado",cardId:null,amountMinor:state.initialUsedMinor,number:1,count:1});
 for(const purchase of state.attempts){
  if(!purchase.approved)continue;
  splitInstallments(purchase.amountMinor,purchase.installments).forEach((amountMinor,i)=>add(shiftCycle(purchase.cycle,i),{id:purchase.id+"-"+i,label:purchase.category,cardId:purchase.cardId,amountMinor,number:i+1,count:purchase.installments}));
 }
 if(!ledger.has(open))ledger.set(open,[]);
 return [...ledger.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([cycle,lines])=>{
  const charged=lines.reduce((sum,item)=>sum+item.amountMinor,0);
  const paid=state.payments.filter(item=>item.cycle===cycle).reduce((sum,item)=>sum+item.amountMinor,0);
  const outstanding=charged-paid,close=closingDate(cycle),due=dueDate(cycle);
  const status:CreditInvoice["status"]=cycle>open?"future":cycle===open?"open":outstanding===0?"paid":state.asOf>due?"overdue":"closed";
  return {cycle,close,due,charged,paid,outstanding,status,lines};
 });
}
export function creditDemoReducer(state:CreditState,action:CreditAction):CreditState{
 const note=(notice:string):CreditState=>({...state,notice});
 if(action.type==="reset")return {...initialCreditDemo(action.date,state.limitMinor,state.initialUsedMinor),notice:"Simulação reposta."};
 if(action.type==="advance"){
  if(state.advances>=MAX_CREDIT_ADVANCES)return note("Limite de ciclos de teste atingido.");
  return {...state,asOf:billingCycle(state.asOf)+"-21",advances:state.advances+1,notice:"Novo ciclo de faturação iniciado."};
 }
 if(action.type==="create-virtual"){
  if(state.cards.some(item=>item.id==="virtual"))return note("Cartão virtual já disponível.");
  return {...state,cards:[...state.cards,card("virtual")],notice:"Cartão virtual simulado criado."};
 }
 if(action.type==="payment"){
  const invoice=creditInvoices(state).find(item=>item.cycle===action.cycle);
  if(!action.accountActive)return note("A conta não está ativa.");
  if(state.payments.length>=MAX_CREDIT_PAYMENTS)return note("Limite de pagamentos de teste atingido.");
  if(!invoice||invoice.status==="future"||!Number.isSafeInteger(action.minor)||action.minor<=0||action.minor>invoice.outstanding)return note("Montante superior ao valor em dívida ou inválido.");
  if(action.minor>creditPaymentBudget(state,action.balanceMinor))return note("Orçamento de teste insuficiente.");
  return {...state,payments:[...state.payments,{id:state.payments.length+1,cycle:invoice.cycle,amountMinor:action.minor,date:state.asOf}],notice:"Pagamento simulado registado. Limite libertado."};
 }
 const selected=state.cards.find(item=>item.id===action.id);
 if(!selected)return note("Cartão demonstrativo indisponível.");
 const replace=(next:CreditCard,notice:string):CreditState=>({...state,cards:state.cards.map(item=>item.id===selected.id?next:item),notice});
 if(action.type==="freeze"){
  if(typeof action.frozen!=="boolean")return state;
  return replace({...selected,frozen:action.frozen},action.frozen?"Cartão simulado bloqueado.":"Cartão simulado desbloqueado.");
 }
 if(action.type==="control"){
  if(!keys.includes(action.control)||typeof action.enabled!=="boolean")return state;
  if(selected.id==="virtual"&&action.control==="contactless")return note("Disponível apenas no cartão físico.");
  return replace({...selected,controls:{...selected.controls,[action.control]:action.enabled}},"Preferência de cartão atualizada.");
 }
 if(!validCreditPurchase(action.minor,action.installments)||!channels.includes(action.channel)||!CREDIT_CATEGORIES.includes(action.category)||typeof action.international!=="boolean")return note("Montante ou parcelamento inválido.");
 if(state.attempts.length>=MAX_CREDIT_ATTEMPTS)return note("Limite de testes desta sessão atingido. Reponha a simulação.");
 let reason="Compra simulada aprovada.";
 if(!action.accountActive)reason="A conta não está ativa.";
 else if(selected.frozen)reason="Cartão simulado bloqueado.";
 else if(selected.id==="virtual"&&action.channel!=="online")reason="Canal indisponível para este cartão.";
 else if(action.channel==="contactless"&&!selected.controls.contactless)reason="Pagamento por aproximação desativado.";
 else if(action.channel==="online"&&!selected.controls.online)reason="Compras online desativadas.";
 else if(action.international&&!selected.controls.international)reason="Compras internacionais desativadas.";
 else if(action.minor>creditAvailableMinor(state))reason="Limite de crédito simulado insuficiente.";
 const approved=reason==="Compra simulada aprovada.";
 const attempt:CreditAttempt={id:state.attempts.length+1,cardId:selected.id,channel:action.channel,international:action.international,category:action.category,amountMinor:action.minor,installments:action.installments,date:state.asOf,cycle:billingCycle(state.asOf),approved,reason};
 return {...state,attempts:[...state.attempts,attempt],notice:reason};
}
