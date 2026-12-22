"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import {getScopedBanking,postBanking,describeError} from "./banking-client";
import {decodeDirectory,decodeLookup,decodeRecipientActivity,type Recipient,type RecipientLookup,type RecipientActivity} from "./recipient-model";
export async function findRecipient(scope:string,query:string):Promise<RecipientLookup>{
 return decodeLookup(await postBanking("recipients/lookup",{query},undefined,scope),scope);
}
export async function loadRecipientActivity(scope:string,id:string):Promise<RecipientActivity>{
 return decodeRecipientActivity(await postBanking("recipients/history",{id},undefined,scope),scope,id);
}
type Change={type:"create";recipientRef:string;label:string;favorite:boolean}|{type:"update";id:string;version:number;label:string;favorite:boolean}|{type:"delete";id:string;version:number};
export function useRecipientDirectory(scope:string,enabled:boolean){
 const [state,setState]=useState<{contacts:Recipient[];status:"loading"|"ready"|"error";error:string}>({contacts:[],status:"loading",error:""});
 const [busy,setBusy]=useState(false);
 const generation=useRef(0),lock=useRef(false);
 const refresh=useCallback(async()=>{
  if(!enabled)return false;
  const request=++generation.current;
  try{
   const directory=decodeDirectory(await getScopedBanking("recipients",scope),scope);
   if(request===generation.current)setState({contacts:directory.contacts,status:"ready",error:""});
   return true;
  }catch(error){
   if(request===generation.current)setState({contacts:[],status:"error",error:describeError(error)});
   return false;
  }
 },[scope,enabled]);
 useEffect(()=>{
  if(!enabled){setState({contacts:[],status:"ready",error:""});return;}
  void refresh();
  return ()=>{++generation.current;};
 },[refresh,enabled]);
 async function change(action:Change){
  if(!enabled||lock.current)throw Error("RECIPIENT_OPERATION_IN_PROGRESS");
  lock.current=true;setBusy(true);
  try{
   if(action.type==="create")await postBanking("recipients/create",{recipientRef:action.recipientRef,label:action.label,favorite:action.favorite},undefined,scope);
   else if(action.type==="update")await postBanking("recipients/update",{id:action.id,version:action.version,label:action.label,favorite:action.favorite},undefined,scope);
   else await postBanking("recipients/delete",{id:action.id,version:action.version},undefined,scope);
  }finally{
   try{await refresh();}finally{lock.current=false;setBusy(false);}
  }
 }
 return {...state,busy,refresh,change};
}
