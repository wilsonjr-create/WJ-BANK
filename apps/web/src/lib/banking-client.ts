"use client";
import { useCallback,useEffect,useRef,useState } from "react";
import { decodeSnapshot,type Snapshot } from "./banking-model";

export class BankingError extends Error {
  constructor(public status:number,public code:string){super(code);}
}
const messages:Record<string,string>={
  INVALID_SETTINGS:"Invalid settings request.",
  CURRENT_PASSWORD_INVALID:"Current password is incorrect.",
  SETTINGS_VERSION_CONFLICT:"Settings changed elsewhere. Refresh and review.",
  SESSION_REVOKED:"Session revoked. Sign in again.",
  REGISTERED_ONLY:"Available to registered customers only.",
  INVALID_BENEFIT:"Invalid reward request.",
  BENEFIT_PERIOD_CHANGED:"The monthly period changed. Refresh and review again.",
  BENEFIT_ENROLL_FIRST:"Join WJ Rewards first.",
  BENEFIT_ALREADY_REDEEMED:"This offer has already been redeemed this month.",
  BENEFIT_TIER_REQUIRED:"This reward requires a higher membership tier.",
  BENEFIT_INSUFFICIENT_POINTS:"Insufficient reward points.",
  BENEFIT_LIMIT:"Reward redemption limit reached.",
  BENEFIT_NOT_FOUND:"Voucher unavailable.",
  BENEFIT_EXPIRED:"This voucher has expired.",
  INVALID_INVESTMENT:"Invalid investment order.",
  INVESTMENT_QUOTE_CHANGED:"The simulated quote changed. Review before submitting again.",
  INVESTMENT_INSUFFICIENT_CASH:"Insufficient cash for this order.",
  INVESTMENT_INSUFFICIENT_UNITS:"Insufficient units in your portfolio.",
  INVESTMENT_LIMIT:"Order limit reached. You may still liquidate a full position.",
  INVALID_EXCHANGE:"Verifique os dados do câmbio.",
  EXCHANGE_UNAVAILABLE:"Cotações de referência indisponíveis.",
  EXCHANGE_RATE_CHANGED:"A cotação foi atualizada. Consulte novamente antes de simular.",
  EXCHANGE_VERSION_CONFLICT:"Os dados foram alterados. Atualize antes de tentar novamente.",
  EXCHANGE_HISTORY_LIMIT:"Limite de 1000 simulações guardadas atingido.",
  INVALID_SPENDING:"Verifique os dados da despesa ou orçamento.",
  SPENDING_UNAVAILABLE:"Movimento indisponível.",
  SPENDING_VERSION_CONFLICT:"Os dados foram alterados. Atualize antes de tentar novamente.",
  INVALID_GOAL:"Verifique os dados do objetivo.",
  GOAL_UNAVAILABLE:"Objetivo indisponível.",
  GOAL_VERSION_CONFLICT:"O objetivo ou cofrinho foi alterado. Atualize antes de tentar novamente.",
  INVALID_POCKET:"Verifique os dados do cofrinho.",
  POCKET_UNAVAILABLE:"Cofrinho indisponível.",
  POCKET_INSUFFICIENT_FUNDS:"Saldo reservado insuficiente.",
  POCKET_LIMIT:"Limite de 30 cofrinhos atingido.",
  POCKET_VERSION_CONFLICT:"O cofrinho foi alterado. Atualize antes de tentar novamente.",
  POCKET_NOT_EMPTY:"Resgate o saldo antes de arquivar o cofrinho.",
  POCKET_REGISTERED_ONLY:"Os aportes automáticos estão disponíveis para clientes registados.",
  INVALID_STATEMENT_FILTER:"Verifique os filtros do extrato.",
  BANKING_UNAVAILABLE:"Serviço bancário indisponível. Tente novamente.",
  INVALID_CREDENTIALS:"Identificador ou palavra-passe inválidos.",
  USERNAME_UNAVAILABLE:"Este identificador já está registado.",
  TRY_LATER:"Demasiadas tentativas. Aguarde um minuto.",
  LOGOUT_REQUIRED:"Termine a sessão atual antes de aceder a outra conta.",
  SESSION_EXPIRED:"Sessão expirada. Volte a entrar.",
  SCOPE_INACTIVE:"A sessão deixou de estar disponível.",
  SESSION_CHANGED:"A identidade da sessão mudou. Volte a entrar na conta pretendida.",
  INSUFFICIENT_FUNDS:"Saldo insuficiente para a transferência.",
  RECIPIENT_EXISTS:"Este destinatário já está guardado.",
  RECIPIENT_NOT_FOUND:"Destinatário não encontrado.",
  RECIPIENT_LIMIT:"Limite de 100 destinatários atingido.",
  RECIPIENT_VERSION_CONFLICT:"O destinatário foi alterado. Atualize a lista antes de tentar novamente.",
  INVALID_RECIPIENT:"Verifique o identificador ou o nome do destinatário.",
  RECIPIENT_UNAVAILABLE:"Destinatário inexistente ou indisponível.",
  SENDER_ACCOUNT_UNAVAILABLE:"A conta de origem está indisponível.",
  SELF_TRANSFER:"Não pode transferir para a sua própria conta.",
  IDEMPOTENCY_CONFLICT:"A referência desta operação já foi utilizada com outros dados.",
  ACCOUNT_NOT_OPEN:"Abra a sua conta primeiro.",
  ACCOUNT_UNAVAILABLE:"A conta está indisponível.",
  INVALID_TRANSFER:"Verifique a referência e o montante.",
};
export function describeError(error:unknown){
  if(error instanceof BankingError)return messages[error.code]??(error.status===403?"Operação não autorizada.":error.status===401?"Sessão indisponível.":error.status>=500?messages.BANKING_UNAVAILABLE:"Não foi possível concluir a operação.");
  return "Não foi possível confirmar a operação. Consulte o extrato ou tente novamente.";
}
export function outcomeUncertain(error:unknown){return !(error instanceof BankingError)||error.status>=500;}
async function request(route:string,init:RequestInit={}):Promise<unknown>{
  let response:Response;
  try{response=await fetch("/api/banking/"+route,{...init,credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(25000)});}
  catch{throw new BankingError(503,"BANKING_UNAVAILABLE");}
  let payload:unknown=null;
  if(response.headers.get("content-type")?.includes("application/json")){
    try{payload=await response.json();}catch{throw new BankingError(503,"BANKING_UNAVAILABLE");}
  }
  if(!response.ok){
    const code=(payload&&typeof payload==="object"&&"code" in payload&&typeof payload.code==="string")?payload.code:(response.status===401?"SESSION_EXPIRED":"REQUEST_REJECTED");
    throw new BankingError(response.status,code);
  }
  return payload;
}
export async function getScopedBanking(route:string,expectedScope:string){
  return request(route,{headers:{"X-WJ-Expected-Scope":expectedScope}});
}
export async function postBanking(route:string,body?:object,key?:string,expectedScope?:string){
  const csrf=await request("auth/csrf") as {headerName?:string;token?:string};
  if(csrf?.headerName?.toLowerCase()!=="x-csrf-token"||typeof csrf.token!=="string"||!csrf.token)throw new BankingError(503,"BANKING_UNAVAILABLE");
  const headers:Record<string,string>={"X-CSRF-TOKEN":csrf.token};
  if(body!==undefined)headers["Content-Type"]="application/json";
  if(key)headers["Idempotency-Key"]=key;
  if(expectedScope)headers["X-WJ-Expected-Scope"]=expectedScope;
  return request(route,{method:"POST",headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
}
export type BankingState={status:"loading"|"guest"|"ready"|"offline";snapshot:Snapshot|null};
export function useBanking(){
  const [state,setState]=useState<BankingState>({status:"loading",snapshot:null});
  const generation=useRef(0);
  const busy=useRef(false);
  const refresh=useCallback(async()=>{
    const version=++generation.current;
    try{
      const snapshot=decodeSnapshot(await request("dashboard"));
      if(version===generation.current)setState({status:"ready",snapshot});
      return snapshot;
    }catch(e){
      if(version===generation.current)setState({status:e instanceof BankingError&&e.status===401?"guest":"offline",snapshot:null});
      return null;
    }
  },[]);
  const mutate=useCallback(async<T,>(fn:()=>Promise<T>)=>{
    if(busy.current)throw new BankingError(409,"OPERATION_IN_PROGRESS");
    busy.current=true;++generation.current;
    try{return await fn();}
    finally{busy.current=false;await refresh();}
  },[refresh]);
  useEffect(()=>{
    void refresh();
    const onFocus=()=>{if(!busy.current&&document.visibilityState==="visible")void refresh();};
    const timer=window.setInterval(onFocus,30000);
    window.addEventListener("focus",onFocus);
    document.addEventListener("visibilitychange",onFocus);
    return()=>{++generation.current;window.clearInterval(timer);window.removeEventListener("focus",onFocus);document.removeEventListener("visibilitychange",onFocus);};
  },[refresh]);
  return {state,refresh,mutate};
}
export type Banking=ReturnType<typeof useBanking>;
