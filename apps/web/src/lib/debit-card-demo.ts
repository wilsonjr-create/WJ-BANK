/** Session-local card authorisation simulator. Never issues a card or touches a ledger. */
export type DebitCardId="physical"|"virtual";
export type DebitChannel="chip"|"contactless"|"online";
export type DebitControl="contactless"|"online"|"international";
export type DemoDebitCard={id:DebitCardId;suffix:string;frozen:boolean;limitMinor:number;controls:Record<DebitControl,boolean>};
export type DebitAttempt={id:number;cardId:DebitCardId;channel:DebitChannel;international:boolean;amountMinor:number;at:string;approved:boolean;reason:string};
export type DebitDemoState={cards:DemoDebitCard[];attempts:DebitAttempt[];notice:string};
export const MAX_DEBIT_LIMIT=500_000;
export const MIN_DEBIT_LIMIT=100;
export const MAX_DEBIT_ATTEMPTS=100;
const channels:DebitChannel[]=["chip","contactless","online"];
const controls:DebitControl[]=["contactless","online","international"];
export type DebitDemoAction=
  |{type:"create-virtual"}
  |{type:"freeze";id:DebitCardId;frozen:boolean}
  |{type:"control";id:DebitCardId;control:DebitControl;enabled:boolean}
  |{type:"limit";id:DebitCardId;minor:number}
  |{type:"purchase";id:DebitCardId;channel:DebitChannel;international:boolean;minor:number;at:string;accountActive:boolean;balanceMinor:number}
  |{type:"reset"};
function card(id:DebitCardId):DemoDebitCard{
  return {id,suffix:id==="physical"?"7843":"2916",frozen:false,limitMinor:id==="physical"?100_000:50_000,controls:{contactless:id==="physical",online:true,international:false}};
}
export function initialDebitDemo():DebitDemoState{
  return {cards:[card("physical")],attempts:[],notice:""};
}
export function validDebitLimit(minor:number):boolean{
  return Number.isSafeInteger(minor)&&minor>=MIN_DEBIT_LIMIT&&minor<=MAX_DEBIT_LIMIT;
}
export function validDebitPurchase(minor:number):boolean{
  return Number.isSafeInteger(minor)&&minor>0&&minor<=100_000_000;
}
function day(at:string):string{
  return new Date(at).toISOString().slice(0,10);
}
export function dailyDebitSpent(state:DebitDemoState,id:DebitCardId,at:string):number{
  const date=day(at);
  return state.attempts.reduce((sum,item)=>sum+(item.approved&&item.cardId===id&&day(item.at)===date?item.amountMinor:0),0);
}
export function totalDebitApproved(state:DebitDemoState):number{
  return state.attempts.reduce((sum,item)=>sum+(item.approved?item.amountMinor:0),0);
}
export function remainingTestBudget(state:DebitDemoState,balanceMinor:number):number{
  if(!Number.isSafeInteger(balanceMinor)||balanceMinor<0)return 0;
  return Math.max(0,balanceMinor-totalDebitApproved(state));
}
export function debitDemoReducer(state:DebitDemoState,action:DebitDemoAction):DebitDemoState{
  const note=(notice:string):DebitDemoState=>({...state,notice});
  if(action.type==="reset")return {...initialDebitDemo(),notice:"Simulação reposta."};
  if(action.type==="create-virtual"){
    if(state.cards.some(item=>item.id==="virtual"))return note("Cartão virtual já disponível.");
    return {...state,cards:[...state.cards,card("virtual")],notice:"Cartão virtual simulado criado."};
  }
  const selected=state.cards.find(item=>item.id===action.id);
  if(!selected)return note("Cartão demonstrativo indisponível.");
  const replace=(next:DemoDebitCard,notice:string):DebitDemoState=>({...state,cards:state.cards.map(item=>item.id===selected.id?next:item),notice});
  if(action.type==="freeze"){
    if(typeof action.frozen!=="boolean")return state;
    return replace({...selected,frozen:action.frozen},action.frozen?"Cartão simulado bloqueado.":"Cartão simulado desbloqueado.");
  }
  if(action.type==="control"){
    if(!controls.includes(action.control)||typeof action.enabled!=="boolean")return state;
    if(selected.id==="virtual"&&action.control==="contactless")return note("Disponível apenas no cartão físico.");
    return replace({...selected,controls:{...selected.controls,[action.control]:action.enabled}},"Preferência de cartão atualizada.");
  }
  if(action.type==="limit"){
    if(!validDebitLimit(action.minor))return note("O limite diário deve estar entre 1 € e 5.000 €.");
    return replace({...selected,limitMinor:action.minor},"Limite diário simulado atualizado.");
  }
  if(!validDebitPurchase(action.minor)||!channels.includes(action.channel)||!Number.isFinite(Date.parse(action.at))||typeof action.international!=="boolean")
    return note("Introduza um valor positivo em euros.");
  if(state.attempts.length>=MAX_DEBIT_ATTEMPTS)return note("Limite de testes desta sessão atingido. Reponha a simulação.");
  let reason="Compra simulada aprovada.";
  if(!action.accountActive)reason="A conta não está ativa.";
  else if(selected.frozen)reason="Cartão simulado bloqueado.";
  else if(selected.id==="virtual"&&action.channel!=="online")reason="Canal indisponível para este cartão.";
  else if(action.channel==="contactless"&&!selected.controls.contactless)reason="Pagamento por aproximação desativado.";
  else if(action.channel==="online"&&!selected.controls.online)reason="Compras online desativadas.";
  else if(action.international&&!selected.controls.international)reason="Compras internacionais desativadas.";
  else if(dailyDebitSpent(state,selected.id,action.at)+action.minor>selected.limitMinor)reason="Limite diário simulado excedido.";
  else if(action.minor>remainingTestBudget(state,action.balanceMinor))reason="Orçamento de teste insuficiente.";
  const approved=reason==="Compra simulada aprovada.";
  const attempt:DebitAttempt={id:state.attempts.length+1,cardId:selected.id,channel:action.channel,international:action.international,amountMinor:action.minor,at:new Date(action.at).toISOString(),approved,reason};
  return {...state,attempts:[...state.attempts,attempt],notice:reason};
}
