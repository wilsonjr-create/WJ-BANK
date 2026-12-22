"use strict";
const assert=require("node:assert/strict");
const base="http://127.0.0.1:3000";
const flags=["gb","pt","es","sa","cn","jp","kr","tw","it","eu"];
const scenes=["business","personal","payments","cards","exchange"];
async function get(path){
  const res=await fetch(base+path,{cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(20000)});
  assert.equal(res.status,200,path);
  return res;
}
async function main(){
  const res=await get("/");
  const html=await res.text();
  assert.match(html,/<html[^>]*lang="en-GB"/,"English default");
  assert.match(html,/data-wj-view="marketing"/,"public landing");
  assert.doesNotMatch(html,/data-wj-view="dashboard"/,"no private dashboard in public response");
  for(const scene of scenes)assert.match(html,new RegExp('id="'+scene+'"'),scene);
  console.log("PASS | Landing publica, ingles padrao e cinco secoes");
  for(const flag of flags){
    const response=await get("/flags/"+flag+".svg");
    assert.match(response.headers.get("content-type")||"",/image\/svg\+xml/);
    assert.match(await response.text(),/<svg\b/,flag);
  }
  console.log("PASS | Nove bandeiras de idioma e bandeira do euro");
  for(const photo of ["business","personal","payments","exchange"]){
    const image=await get("/marketing/"+photo+".jpg");
    assert.match(image.headers.get("content-type")||"",/image\/jpeg/);
    const bytes=Buffer.from(await image.arrayBuffer());
    assert(bytes.length>10000&&bytes[0]===0xff&&bytes[1]===0xd8,photo);
  }
  console.log("PASS | Quatro fotografias institucionais carregadas");
  assert.match(html,/Apple Pay \/ Google Pay/);
  assert.match(html,/simulated|simulation/i);
  console.log("PASS | Conceito de pagamentos e contexto de simulacao");
  console.log("PASS | Homologacao HTTP da landing concluida sem cadastrar usuarios ou gravar dados");
}
main().catch(error=>{console.error("STOP | "+error.message);process.exitCode=1;});
