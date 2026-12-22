"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import {getScopedBanking,postBanking,describeError} from "./banking-client";
import {decodePockets,decodePocketHistory,decodePocketReceipt,type PocketDirectory,type PocketOperation} from "./pocket-model";
export function usePockets(scope:string,accountId:string|undefined,capturedAt:string){
 const [state,setState]=useState<{data:PocketDirectory|null;status:"loading"|"ready"|"error";error:string}>({data:null,status:"loading",error:""});
 const generation=useRef(0);
 const refresh=useCallback(async()=>{
  const revision=++generation.current;
  if(!accountId){setState({data:null,status:"ready",error:""});return null;}
  try{const data=decodePockets(await getScopedBanking("pockets",scope),scope);if(revision===generation.current)setState({data,status:"ready",error:""});return data;}
  catch(error){if(revision===generation.current)setState({data:null,status:"error",error:describeError(error)});return null;}
 },[scope,accountId]);
 useEffect(()=>{void refresh();return ()=>{++generation.current};},[refresh,capturedAt]);
 return {...state,refresh};
}
export async function pocketHistory(scope:string,id:string){return decodePocketHistory(await postBanking("pockets/history",{id},undefined,scope),scope,id);}
export async function executePocketMove(scope:string,operation:PocketOperation){return decodePocketReceipt(await postBanking("pockets/move",operation,undefined,scope),scope,operation);}
