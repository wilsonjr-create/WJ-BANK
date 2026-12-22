"use client";
import {useEffect,useState} from "react";
import {useRouter} from "next/navigation";
import {useBanking} from "../lib/banking-client";
import {ProfileDialog} from "../components/banking-dialogs";
import {MarketingLanding} from "../components/marketing-landing";
import {SessionGate} from "../components/dashboard/session-gate";

export default function Home(){
  const banking=useBanking();
  const router=useRouter();
  const [access,setAccess]=useState<"login"|"register"|null>(null);
  const authenticated=banking.state.status==="ready"&&!!banking.state.snapshot;
  useEffect(()=>{if(authenticated)router.replace("/dashboard");},[authenticated,router]);
  if(authenticated)return <SessionGate/>;
  return access?<ProfileDialog banking={banking} landing initialMode={access} onClose={()=>setAccess(null)}/>:<MarketingLanding banking={banking} onAccess={setAccess}/>;
}
