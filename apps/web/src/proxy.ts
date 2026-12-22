import {randomBytes} from "node:crypto";
import {NextRequest,NextResponse} from "next/server";
import {contentSecurityPolicy} from "./lib/security-policy";
import {deployment,deploymentHostAllowed} from "./lib/security-policy";
import {sectionFromPath} from "./lib/dashboard-navigation";

export function proxy(request:NextRequest) {
 // Never trust a nonce or CSP received from a client. Generate fresh entropy on every render.
 const host=request.headers.get("host")??"";
 let config:ReturnType<typeof deployment>;
 try{config=deployment();}catch{return new NextResponse("Banking simulation unavailable",{status:503,headers:{"Cache-Control":"no-store"}});}
 if(!deploymentHostAllowed(config,host))return new NextResponse("Banking simulation unavailable",{status:403,headers:{"Cache-Control":"no-store"}});
 // Reject noncanonical dashboard paths before React streaming can commit status 200.
 // Navigation is not authorization; the existing session gate and BFF stay mandatory.
 const pathname=request.nextUrl.pathname;
 if((pathname==="/dashboard"||pathname.startsWith("/dashboard/"))&&sectionFromPath(pathname)===null){
  return new NextResponse("Not Found",{
   status:404,
   headers:{
    "Content-Type":"text/plain; charset=utf-8",
    "Cache-Control":"private, no-store",
    "Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    "X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY",
    "Referrer-Policy":"no-referrer","X-Robots-Tag":"noindex"
   }
  });
 }
 const nonce=randomBytes(24).toString("base64");
 const csp=contentSecurityPolicy(nonce,process.env.NODE_ENV==="development");
 const headers=new Headers(request.headers);
 headers.set("x-nonce",nonce);
 headers.set("Content-Security-Policy",csp);
 const response=NextResponse.next({request:{headers}});
 response.headers.set("Content-Security-Policy",csp);
 response.headers.set("Cache-Control","private, no-store");
 if(config.mode==="cloud")response.headers.set("X-Robots-Tag","noindex, nofollow");
 return response;
}
export const config={matcher:["/((?!api|_next/static|_next/image|marketing/|flags/|favicon.ico|icon.svg).*)"]};
