// Pure security policy shared by the BFF and proxy. Local HTTP is intentional for the sandbox.
export const BODY_LIMIT=8192;
export function isLoopbackHost(host:string):boolean{
 const m=/^(localhost|127\.0\.0\.1)(?::([0-9]{1,5}))?$/i.exec(host);
 return !!m&&(!m[2]||(Number(m[2])>0&&Number(m[2])<=65535));
}
export function browserOriginAllowed(host:string,method:string,origin:string|null,site:string|null):boolean{
 if(!isLoopbackHost(host))return false;
 if(site!==null&&site!=="same-origin"&&site!=="none")return false;
 return method==="POST"?origin==="http://"+host:origin===null||origin==="http://"+host;
}
export function isJsonContentType(value:string|null):boolean{
 return /^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8")\s*)?$/i.test(value??"");
}
export function sessionCookie(value:string,secure=false):string|null{
 const match=/^WJBANK_SESSION=([A-Za-z0-9._-]{0,256})(?:;|$)/.exec(value);
 if(!match)return null;
 const deleted=match[1]===""||/;\s*Max-Age=0(?:;|$)/i.test(value);
 return "WJBANK_SESSION="+(deleted?"":match[1])+"; Path=/; HttpOnly; SameSite=Strict"+(secure?"; Secure":"")+(deleted?"; Max-Age=0":"");
}
export function contentSecurityPolicy(nonce:string,development:boolean):string{
 if(!/^[A-Za-z0-9+/]{32}={0,2}$/.test(nonce))throw Error("Invalid CSP nonce");
 return [
  "default-src 'self'",
  "script-src 'self' 'nonce-"+nonce+"' 'strict-dynamic'"+(development?" 'unsafe-eval'":""),
  // Existing dynamic dashboard charts and progress bars rely on inline style attributes.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'"+(development?" ws://localhost:* ws://127.0.0.1:*":""),
  "object-src 'none'","base-uri 'none'","form-action 'self'","frame-ancestors 'none'",
  "media-src 'self'","worker-src 'self' blob:"
 ].join("; ");
}

// Server-only deployment contract. Never import this file from a client component.

type Env=Record<string,string|undefined>;
export type Deployment = {mode:"local",backend:string}|{mode:"cloud",origin:string,host:string,backend:string,token:string};
function exactHttpsOrigin(value:string|undefined,render=false):string{
 if(!value||!/^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(value))throw Error("INVALID_DEPLOYMENT_ORIGIN");
 const u=new URL(value);
 if(u.origin!==value||u.hostname.length>253||!u.hostname.includes(".")||u.hostname.split(".").some(x=>!x||x.length>63||!/^([a-z0-9]|[a-z0-9][a-z0-9-]*[a-z0-9])$/.test(x)))throw Error("INVALID_DEPLOYMENT_ORIGIN");
 if(/^\d+(?:\.\d+){3}$/.test(u.hostname)||u.hostname==="localhost"||u.hostname.endsWith(".localhost"))throw Error("INVALID_DEPLOYMENT_ORIGIN");
 if(render&&!/^[a-z0-9-]+\.onrender\.com$/.test(u.hostname))throw Error("INVALID_CORE_ORIGIN");
 return u.origin;
}
export function deployment(env:Env=process.env):Deployment{
 const required=["WJBANK_WEB_ORIGIN","WJBANK_CORE_ORIGIN","WJBANK_SERVICE_TOKEN"];
 if(env.WJBANK_CLOUD_MODE===undefined&&!required.some(k=>env[k]!==undefined)&&env.VERCEL!=="1")
  return {mode:"local",backend:"http://127.0.0.1:8088/api/v1/"};
 if(env.WJBANK_CLOUD_MODE!=="1")throw Error("CLOUD_CONFIG_REQUIRED");
 const origin=exactHttpsOrigin(env.WJBANK_WEB_ORIGIN),core=exactHttpsOrigin(env.WJBANK_CORE_ORIGIN,true);
 const token=env.WJBANK_SERVICE_TOKEN??"";
 if(!/^[a-f0-9]{64}$/.test(token)||/^([a-f0-9])\1+$/.test(token))throw Error("INVALID_SERVICE_CREDENTIAL");
 return {mode:"cloud",origin,host:new URL(origin).host,backend:core+"/api/v1/",token};
}
export function deploymentHostAllowed(config:Deployment,host:string):boolean{
 return config.mode==="local"?isLoopbackHost(host):host===config.host;
}
export function deploymentOriginAllowed(config:Deployment,host:string,method:string,origin:string|null,site:string|null):boolean{
 if(config.mode==="local")return browserOriginAllowed(host,method,origin,site);
 if(!deploymentHostAllowed(config,host)||(site!==null&&site!=="same-origin"&&site!=="none"))return false;
 return method==="POST"?origin===config.origin:origin===null||origin===config.origin;
}
export function serviceHeaders(config:Deployment):Record<string,string>{
 return config.mode==="cloud"?{"X-WJ-Service-Token":config.token}:{};
}
