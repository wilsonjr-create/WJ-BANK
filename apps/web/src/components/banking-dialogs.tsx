"use client";
import { useLocale } from "../lib/i18n/provider";
import { useEffect,useRef,useState,type ReactNode,type FormEvent } from "react";
import { ArrowRight,Check,ChevronRight,Copy,Eye,EyeOff,Fingerprint,LockKeyhole,LogOut,MonitorPlay,ShieldCheck,X } from "lucide-react";
import { BankBrand } from "./bank-brand";
import { AccessLanding } from "./access-landing";
import { createCustomerId,displayCustomerId,LOGIN_ID,registrationError } from "../lib/customer-access";
import access from "./customer-access.module.css";
import { postBanking,describeError,outcomeUncertain,BankingError,type Banking } from "../lib/banking-client";
import { exactMinor } from "../lib/banking-model";

function Dialog({title,children,onClose,busy=false,profile=false}:{title:string;children:ReactNode;onClose:()=>void;busy?:boolean;profile?:boolean}){
  const {t}=useLocale();
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{if(ref.current&&!ref.current.open)ref.current.showModal();},[]);
  return <dialog ref={ref} className={profile?access.modal:"movement-dialog directory-dialog"} aria-label={t(title)} onClose={onClose}
    onCancel={e=>{if(busy)e.preventDefault();}}>
    <div className={profile?access.header:"detail-heading"}>{profile?<BankBrand/>:<h2>{t(title)}</h2>}<button type="button" className={profile?access.close:"icon-button"} aria-label={t("Fechar")} disabled={busy} onClick={()=>ref.current?.close()}><X size={21} strokeWidth={1.7}/></button></div>
    {children}
  </dialog>;
}
type AccessMode = "login" | "register" | "created";

function PasswordField({id,label,value,onChange,registration,busy}:{id:string;label:string;value:string;onChange:(value:string)=>void;registration:boolean;busy:boolean}){
  const {t}=useLocale();
  const [visible,setVisible]=useState(false);
  return <div className={access.field}>
    <label htmlFor={id}>{t(label)}</label>
    <div className={access.inputRow}>
      <LockKeyhole size={18} strokeWidth={1.6} aria-hidden="true"/>
      <input id={id} name={id} type={visible?"text":"password"} autoComplete={registration?"new-password":"current-password"}
        placeholder={t(registration?"Mínimo de 12 caracteres":"Introduza a sua palavra-passe")} required maxLength={72}
        value={value} onChange={e=>onChange(e.target.value)} disabled={busy}/>
      <button type="button" className={access.inputAction} aria-label={t(visible?"Ocultar palavra-passe":"Mostrar palavra-passe")} aria-pressed={visible} onClick={()=>setVisible(v=>!v)} disabled={busy}>
        {visible?<EyeOff size={19} strokeWidth={1.6}/>:<Eye size={19} strokeWidth={1.6}/>}
      </button>
    </div>
  </div>;
}

export function ProfileDialog({banking,onClose,receive=false,landing=false,initialMode="login"}:{banking:Banking;onClose:()=>void;receive?:boolean;landing?:boolean;initialMode?:"login"|"register"}){
  const {t,eur:formatEUR}=useLocale();
  const eur=(minor:string)=>formatEUR(exactMinor(minor));
  const {state,mutate,refresh}=banking;
  const snapshot=state.snapshot;
  const [mode,setMode]=useState<AccessMode>(initialMode);
  const [username,setUsername]=useState("");
  const [customerId,setCustomerId]=useState(()=>initialMode==="register"?createCustomerId():"");
  const [password,setPassword]=useState("");
  const [confirmation,setConfirmation]=useState("");
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [error,setError]=useState(false);
  const lock=useRef(false);
  const tell=(text:string,isError=false)=>{setMessage(text);setError(isError);};
  function switchMode(next:AccessMode){
    if(lock.current||next===mode)return;
    if(next==="register"&&!customerId)setCustomerId(createCustomerId());
    setMode(next);setPassword("");setConfirmation("");tell("");
  }
  async function run(fn:()=>Promise<unknown>,success?:string){
    if(lock.current)return;lock.current=true;setBusy(true);tell("");
    try{await mutate(fn);if(success)tell(success);}
    catch(e){tell(describeError(e),true);}
    finally{setBusy(false);lock.current=false;}
  }
  async function authenticate(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(lock.current||mode==="created")return;
    const registration=mode==="register";
    const id=registration?customerId:username.trim();
    if(!LOGIN_ID.test(id)){tell("Introduza um identificador WJ válido.",true);return;}
    if(registration){
      const problem=registrationError(password,confirmation);
      if(problem){tell(problem,true);return;}
    }
    const credentials={username:id,password};
    lock.current=true;setBusy(true);tell("");
    try{
      await mutate(async()=>{
        if(registration){
          const result=await postBanking("auth/register",credentials) as {username?:string;kind?:string};
          if(result?.kind!=="REGISTERED"||result.username!==id.toLowerCase())throw Error("INVALID_REGISTRATION");
          setUsername(id);setMode("created");setCustomerId("");
        }else{
          await postBanking("auth/login",credentials);
        }
      });
      setPassword("");setConfirmation("");
    }catch(e){
      if(registration&&(outcomeUncertain(e)||(e instanceof BankingError&&e.code==="USERNAME_UNAVAILABLE"))){
        // Registration may have succeeded before the response was lost. Preserve the
        // candidate ID; let the client try signing in instead of creating duplicates.
        setUsername(id);
        tell("Não foi possível confirmar a criação deste ID. Guarde-o e tente aceder com a sua palavra-passe antes de criar outro.",true);
      }else tell(describeError(e),true);
    }finally{lock.current=false;setBusy(false);}
  }
  async function demo(){
    setPassword("");setConfirmation("");
    await run(async()=>{const demo=await postBanking("auth/demo") as {scopeId:string};await postBanking("accounts/primary",undefined,undefined,demo.scopeId);});
  }
  async function copy(value:string,label:string){
    try{await navigator.clipboard.writeText(value);tell("Copiado.");}
    catch{tell("Selecione o texto para o copiar manualmente.");}
  }
  const session=snapshot?.identity;
  const account=snapshot?.account;
  const grant=snapshot?.funding;
  const activeId=session?.customerId?displayCustomerId(session.customerId):null;
  const title=receive&&session?"Receber transferência":session?"A sua conta":mode==="register"?"Abra a sua conta WJ":mode==="created"?"O seu WJ ID está pronto":"Aceda à sua conta";
  const body = <>
    {state.status==="loading"?<><h2 className={access.title}>{t("A verificar sessão")}</h2><p className={access.description}>{t("Aguarde um momento.")}</p></>:state.status==="offline"?
      <><h2 className={access.title}>{t("Serviço indisponível")}</h2><p className={access.description}>{t("Não foi possível estabelecer ligação.")} {mode==="created"?t("O seu cadastro foi confirmado; guarde o WJ ID abaixo."): t("Tente novamente.")}</p>
      {(mode==="created"||mode==="register"&&customerId)&&<div className={access.idCard}><div><small>{mode==="created"?t("O seu WJ ID"):t("WJ ID solicitado (a confirmar)")}</small><strong>{displayCustomerId(mode==="created"?username:customerId)}</strong></div><button type="button" className={access.inputAction} aria-label={t("Copiar WJ ID")} onClick={()=>void copy(mode==="created"?username:customerId,"WJ ID")}><Copy size={19}/></button></div>}
      <button className={access.primary} type="button" disabled={busy} onClick={()=>void refresh()}>{t("Tentar novamente")}</button></>:
      !session?<>{mode==="created"?<>
        <div className={access.successIcon}><Check size={25} strokeWidth={1.8}/></div>
        <h2 className={access.title}>{t("O seu WJ ID está pronto")}</h2>
        <p className={access.description}>{t("Guarde este identificador. É o número que utilizará para entrar no WJ BANK.")}</p>
        <div className={access.idCard}><div><small>{t("Número de cliente")}</small><strong>{displayCustomerId(username)}</strong></div><button type="button" className={access.inputAction} aria-label={t("Copiar WJ ID")} onClick={()=>void copy(username,"WJ ID")}><Copy size={19}/></button></div>
        <button type="button" className={access.primary} onClick={()=>switchMode("login")}>{t("Aceder à minha conta")} <ArrowRight size={18}/></button>
      </>:<>
        <h2 className={access.title}>{t(title)}</h2>
        <p className={access.description}>{mode==="login"?t("Entre com o seu número de cliente e a sua palavra-passe."):t("Crie o seu acesso pessoal. O WJ ID é gerado automaticamente, sem documentos reais.")}</p>
        <form className={access.form} onSubmit={authenticate}>
          <div className={access.field}>
            <label htmlFor="wj-access-id">{mode==="register"?t("O seu WJ ID"):t("Número de cliente / WJ ID")}</label>
            <div className={access.inputRow}>
              <Fingerprint size={19} strokeWidth={1.6} aria-hidden="true"/>
              <input id="wj-access-id" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
                placeholder="WJ-0000-0000-0000" minLength={4} maxLength={32} required disabled={busy}
                readOnly={mode==="register"} value={mode==="register"?customerId:username} onChange={e=>setUsername(e.target.value)}/>
              {mode==="register"&&<button type="button" className={access.inputAction} aria-label={t("Copiar WJ ID")} onClick={()=>void copy(customerId,"WJ ID")} disabled={busy}><Copy size={17}/></button>}
            </div>
            {mode==="login"&&<small>{t("Já tinha um identificador? Pode continuar a utilizá-lo.")}</small>}
          </div>
          <PasswordField key={mode+"-password"} id="wj-access-password" label="Palavra-passe" value={password} onChange={setPassword} registration={mode==="register"} busy={busy}/>
          {mode==="register"&&<PasswordField key="confirm" id="wj-confirm-password" label="Confirmar palavra-passe" value={confirmation} onChange={setConfirmation} registration busy={busy}/>}
          {message&&<p className={error?access.error:access.notice} role={error?"alert":"status"}>{t(message)}</p>}
          <button className={access.primary} disabled={busy} type="submit">{busy?t("A processar…"):mode==="register"?t("Criar acesso"):t("Entrar na minha conta")}{!busy&&<ArrowRight size={18} strokeWidth={1.8}/>}</button>
        </form>
        {!landing&&<div className={access.alternate}>
          <span>{mode==="login"?t("Ainda não é cliente?"):t("Já tem um número de cliente?")}</span>
          <button type="button" className={access.link} disabled={busy} onClick={()=>switchMode(mode==="login"?"register":"login")}>{mode==="login"?t("Abrir conta"):t("Aceder à conta")}</button>
        </div>}
        {mode==="register"&&error&&<button className={access.link} type="button" disabled={busy} onClick={()=>{setCustomerId(createCustomerId());setPassword("");setConfirmation("");tell("Novo WJ ID gerado.");}}>{t("Gerar outro WJ ID")}</button>}
        <button type="button" className={access.demo} disabled={busy} onClick={()=>void demo()}>
          <span className={access.demoIcon}><MonitorPlay size={20} strokeWidth={1.6}/></span>
          <span><strong>{t("Experimentar a demo")}</strong><small>{t("Explore o banco sem criar uma conta.")}</small></span><ChevronRight size={18} strokeWidth={1.7}/>
        </button>
      </>}</>:<>
      <h2 className={access.title}>{t(title)}</h2>
      <p className={access.description}>{session.kind==="DEMO"?t("Está a explorar uma sessão temporária."):t("Acesso pessoal · conta em euros.")}</p>
      {activeId&&<div className={access.idCard}><div><small>{t("Número de cliente / WJ ID")}</small><strong>{activeId}</strong></div><button type="button" className={access.inputAction} aria-label={t("Copiar número de cliente")} onClick={()=>void copy(activeId,t("Número de cliente"))}><Copy size={19}/></button></div>}
      {!account?<><p className={access.notice}>{t("Ainda não abriu a sua conta corrente em EUR.")}</p><button className={access.primary} disabled={busy} onClick={()=>void run(()=>postBanking("accounts/primary",undefined,undefined,session.scopeId),"Conta aberta.")}>{t("Abrir conta")} <ArrowRight size={18}/></button></>:
        <><div className={access.idCard}><div><small>{t("Referência WJ-SIM · não é um IBAN real")}</small><strong className={access.accountRef}>{account.publicRef}</strong></div><button className={access.inputAction} type="button" aria-label={t("Copiar referência")} onClick={()=>void copy(account.publicRef,t("Referência"))}><Copy size={18}/></button></div>
        <p className={access.notice}>{account.status==="ACTIVE"?t("Conta ativa · EUR"):t("Estado da conta")+": "+t(account.status)}</p>
        {session.kind==="REGISTERED"&&grant?.status==="AVAILABLE"&&<><p className={access.description}>{t("Concessão única de {amount} fictícios. Não é um depósito real.").replace("{amount}",eur(grant.amountMinor!))}</p><button className={access.primary} disabled={busy} onClick={()=>void run(()=>postBanking("accounts/primary/simulation-funding",undefined,undefined,session.scopeId),"Saldo simulado concedido.")}>{t("Ativar saldo simulado")} <ArrowRight size={18}/></button></>}
        {grant?.status==="CLAIMED"&&<p className={access.notice}>{t("Concessão inicial já efetuada · sem recarga adicional.")}</p>}
        {session.kind==="DEMO"&&<p className={access.notice}>{t("A demo não envia nem recebe transferências de clientes registados.")}</p>}
        </>}
      <div className={access.sessionActions}><button className={access.secondary} disabled={busy} onClick={()=>void run(async()=>{await postBanking("auth/logout",undefined,undefined,session.scopeId);setMode("login");setUsername("");setCustomerId("");setPassword("");setConfirmation("");})}><LogOut size={17}/> {t("Terminar sessão")}</button><button className={access.link} disabled={busy} onClick={()=>void refresh()}>{t("Atualizar")}</button></div>
      </>}
    {(session||mode==="created"||state.status!=="guest")&&message&&<p className={error?access.error:access.notice} role={error?"alert":"status"}>{t(message)}</p>}
    <footer className={access.footer}><ShieldCheck size={15} strokeWidth={1.6}/><span>{t("Ambiente simulado. Sem dinheiro real ou dados de documentos.")}</span></footer>
  </>;
  if(landing) return <AccessLanding mode={mode} busy={busy} selectable={state.status==="guest"&&!session&&mode!=="created"} onModeChange={switchMode} onBack={onClose}>{body}</AccessLanding>;
  return <Dialog title={title} onClose={onClose} busy={busy} profile>{body}</Dialog>;
}

