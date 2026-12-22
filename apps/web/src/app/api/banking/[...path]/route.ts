import { NextRequest } from "next/server";
import {BODY_LIMIT,isJsonContentType,sessionCookie} from "../../../../lib/security-policy";

import {deployment,deploymentHostAllowed,deploymentOriginAllowed,serviceHeaders} from "../../../../lib/security-policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RECIPIENT_POSTS = ["recipients/lookup","recipients/create","recipients/update","recipients/delete","recipients/history"];
const SETTINGS_POSTS = ["settings/profile","settings/save","settings/password","settings/revoke"];
const BENEFIT_POSTS = ["benefits/profile","benefits/claim","benefits/redeem","benefits/use"];
const INVESTMENT_POSTS = ["investments/portfolio","investments/order"];
const EXCHANGE_POSTS = ["exchange/market","exchange/profile","exchange/watch","exchange/simulate"];
const SPENDING_POSTS = ["spending/query","spending/classify","spending/budget"];
const GOAL_POSTS = ["goals/save","goals/history"];
const POCKET_POSTS = ["pockets/create","pockets/configure","pockets/move","pockets/history"];
const GET_ROUTES = new Set(["goals", "pockets","recipients","dashboard","auth/csrf","auth/session","accounts/primary","accounts/primary/statement","accounts/primary/simulation-funding"]);
const POST_ROUTES = new Set([...INVESTMENT_POSTS,...EXCHANGE_POSTS,...BENEFIT_POSTS,...SETTINGS_POSTS,...SPENDING_POSTS,...GOAL_POSTS,...POCKET_POSTS,"accounts/primary/statement/query",...RECIPIENT_POSTS,"auth/demo","auth/register","auth/login","auth/logout","accounts/primary","accounts/primary/simulation-funding","transfers"]);
const JSON_ROUTES = new Set(["exchange/watch","exchange/simulate","investments/order","benefits/claim","benefits/redeem","benefits/use","settings/save","settings/password","settings/revoke",...SPENDING_POSTS,...GOAL_POSTS,...POCKET_POSTS,"accounts/primary/statement/query",...RECIPIENT_POSTS,"auth/register","auth/login","transfers"]);
const SCOPE_ROUTES = new Set([...INVESTMENT_POSTS,...EXCHANGE_POSTS,...BENEFIT_POSTS,...SETTINGS_POSTS,...SPENDING_POSTS,"goals", ...GOAL_POSTS, "pockets",...POCKET_POSTS,"accounts/primary/statement/query","recipients",...RECIPIENT_POSTS,"auth/logout","accounts/primary","accounts/primary/simulation-funding","transfers"]);
const SCOPE_ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIZE_LIMIT = BODY_LIMIT;
type Context={params:Promise<{path:string[]}>};

function error(status:number,code:string) {
  return Response.json({code},{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
}

async function readBody(request:NextRequest):Promise<Uint8Array|null> {
  if (!request.body) return new Uint8Array(0);
  const reader=request.body.getReader();
  const parts:Uint8Array[]=[];
  const deadline=Date.now()+5000;
  let size=0;
  try{
    while(true){
      let timer:ReturnType<typeof setTimeout>|undefined;
      const read=reader.read();
      let result:ReadableStreamReadResult<Uint8Array>;
      try{
        result=await Promise.race([read,new Promise<never>((_,reject)=>{
          timer=setTimeout(()=>reject(Error("BODY_TIMEOUT")),Math.max(0,deadline-Date.now()));
        })]);
      }catch(e){void reader.cancel().catch(()=>{});throw e;}
      finally{if(timer!==undefined)clearTimeout(timer);}
      const {value,done}=result;
      if(done)break;
      size+=value.byteLength;
      if(size>SIZE_LIMIT){await reader.cancel();return null;}
      parts.push(value);
    }
  }finally{reader.releaseLock();}
  const body=new Uint8Array(size);let offset=0;
  for(const part of parts){body.set(part,offset);offset+=part.byteLength;}
  return body;
}

async function forward(request:NextRequest,context:Context,method:"GET"|"POST") {
  const host=request.headers.get("host")??"";
  // Runtime configuration is server-only; no client-controlled destinations or service credentials.
  let config:ReturnType<typeof deployment>;
  try{config=deployment();}catch{return error(503,"BANKING_UNAVAILABLE");}
  if(!deploymentHostAllowed(config,host))return error(403,"LOCAL_ONLY");
  if(request.nextUrl.search)return error(400,"QUERY_NOT_ALLOWED");
  if(!deploymentOriginAllowed(config,host,method,request.headers.get("origin"),request.headers.get("sec-fetch-site")))return error(403,"ORIGIN_REJECTED");
  const ce=request.headers.get("content-encoding");
  if(ce!==null&&ce.toLowerCase()!=="identity")return error(415,"ENCODING_REJECTED");
  const length=request.headers.get("content-length");
  if(length!==null&&(!/^[0-9]+$/.test(length)||Number(length)>SIZE_LIMIT))return error(413,"BODY_TOO_LARGE");
  const {path}=await context.params;
  const route=path.join("/");
  if(!(method==="GET"?GET_ROUTES:POST_ROUTES).has(route))return error(404,"BANKING_ROUTE_NOT_FOUND");
  const headers=new Headers({Accept:"application/json",...serviceHeaders(config)});
  const sessionCookies=(request.headers.get("cookie")??"").split(";").map(v=>v.trim())
    .filter(v=>v.startsWith("WJBANK_SESSION="));
  if(sessionCookies.length>1)return error(400,"INVALID_SESSION_COOKIE");
  if(sessionCookies.length===1){
    if(!/^WJBANK_SESSION=[A-Za-z0-9._-]{1,256}$/.test(sessionCookies[0]))return error(400,"INVALID_SESSION_COOKIE");
    headers.set("Cookie",sessionCookies[0]);
  }
  const csrf=request.headers.get("x-csrf-token");
  if(csrf&&csrf.length<=1024)headers.set("X-CSRF-TOKEN",csrf);
  const key=request.headers.get("idempotency-key");
  if(route==="transfers"&&key&&key.length<=64)headers.set("Idempotency-Key",key);

  try{
    let body:string|undefined;
    if(method==="POST"){
      const bytes=await readBody(request);
      if(bytes===null)return error(413,"BODY_TOO_LARGE");
      if(JSON_ROUTES.has(route)){
        if(!isJsonContentType(request.headers.get("content-type")))return error(415,"JSON_REQUIRED");
        try{body=new TextDecoder("utf-8",{fatal:true}).decode(bytes);JSON.parse(body);}
        catch{return error(400,"INVALID_JSON");}
        headers.set("Content-Type","application/json");
      }else if(bytes.byteLength!==0)return error(400,"BODY_NOT_ALLOWED");
    }
    if(SCOPE_ROUTES.has(route)&&(method==="POST"||route==="recipients"||route==="pockets"||route==="goals")){
      const expected=request.headers.get("x-wj-expected-scope")??"";
      if(!SCOPE_ID.test(expected))return error(400,"EXPECTED_SCOPE_REQUIRED");
      // Same captured cookie for verification and mutation: never select a
      // sender from the header, and fail closed when another tab switched identity.
      const checkHeaders=new Headers({Accept:"application/json",...serviceHeaders(config)});
      const capturedCookie=headers.get("Cookie");
      if(capturedCookie)checkHeaders.set("Cookie",capturedCookie);
      const session=await fetch(config.backend+"auth/session",{headers:checkHeaders,cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(5000)});
      if(session.status===401||session.status===403){
        const denied=error(401,"SESSION_EXPIRED");
        for(const raw of session.headers.getSetCookie()){
          const cookie=sessionCookie(raw,config.mode==="cloud");
          if(cookie?.includes("Max-Age=0"))denied.headers.append("Set-Cookie",cookie);
        }
        return denied;
      }
      if(!session.ok)return error(503,"BANKING_UNAVAILABLE");
      const identity=await session.json() as {scopeId?:string};
      if(identity.scopeId!==expected)return error(409,"SESSION_CHANGED");
    }
    const upstream=await fetch(config.backend+route,{method,headers,body,cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(20000)});
    if(upstream.status>=300&&upstream.status<400)return error(502,"BACKEND_UNEXPECTED_REDIRECT");
    const out=new Headers({"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});
    for(const cookie of upstream.headers.getSetCookie()){
      const safe=sessionCookie(cookie,config.mode==="cloud");if(safe)out.append("Set-Cookie",safe);
    }
    if(upstream.headers.has("Retry-After"))out.set("Retry-After",upstream.headers.get("Retry-After")!);
    if(upstream.status===204||upstream.status===205)return new Response(null,{status:upstream.status,headers:out});
    const contentType=upstream.headers.get("Content-Type")??"";
    if(!contentType.toLowerCase().includes("application/json")){
      // Security entry points intentionally return empty 401/403 responses.
      return new Response(null,{status:upstream.status,headers:out});
    }
    out.set("Content-Type","application/json; charset=utf-8");
    return new Response(await upstream.text(),{status:upstream.status,headers:out});
  }catch(e){
    if(e instanceof Error&&e.message==="BODY_TIMEOUT")return error(408,"BODY_TIMEOUT");
    return error(503,"BANKING_UNAVAILABLE");
  }
}
export function GET(request:NextRequest,context:Context){return forward(request,context,"GET");}
export function POST(request:NextRequest,context:Context){return forward(request,context,"POST");}
