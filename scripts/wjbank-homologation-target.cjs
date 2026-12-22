"use strict";
// The original manual checks retain their local behavior. The general runner
// always supplies BOTH identifiers; a partial/invalid target fails closed.
const {spawnSync}=require("node:child_process");
const assert=require("node:assert/strict");
const ID="WJBANK_HOMOLOGATION_CONTAINER",TOKEN="WJBANK_HOMOLOGATION_TOKEN";
const commands={
 app:'export PGPASSWORD="$WJBANK_APP_PASSWORD"; exec psql -X -w -h 127.0.0.1 -U wjbank_app -d wjbank -qAt -v ON_ERROR_STOP=1',
 migrator:'export PGPASSWORD="$WJBANK_MIGRATOR_PASSWORD"; exec psql -X -w -h 127.0.0.1 -U wjbank_migrator -d wjbank -qAt -v ON_ERROR_STOP=1'
};
function active(){return Object.hasOwn(process.env,ID)||Object.hasOwn(process.env,TOKEN);}
function verify(){
 const id=process.env[ID]||"",token=process.env[TOKEN]||"";
 assert(/^[a-f0-9]{64}$/.test(id)&&/^[a-f0-9]{32}$/.test(token),"Destino de homologacao ausente ou invalido; nenhum fallback local");
 const format='{{.Id}}|{{.Name}}|{{index .Config.Labels "org.wjbank.homologation"}}|{{.State.Running}}|{{.Config.Image}}';
 const r=spawnSync("docker",["inspect","--format",format,id],{encoding:"utf8",timeout:10000,windowsHide:true});
 assert.equal(r.status,0,"Container descartavel nao localizado");
 assert.equal(r.stdout.trim(),id+"|/wjbank-hml-"+token+"|"+token+"|true|postgres:17","Container nao corresponde ao destino descartavel");
 return id;
}
function raw(role,sql){
 assert(Object.hasOwn(commands,role),"Invalid SQL role");const id=verify();
 return spawnSync("docker",["exec","-i",id,"sh","-c",commands[role]],{input:sql,encoding:"utf8",timeout:60000,maxBuffer:8*1024*1024,windowsHide:true});
}
function text(role,sql){const r=raw(role,sql);assert.equal(r.status,0,"SQL de homologacao falhou: "+(r.stderr||"").trim());return r.stdout.trim();}
module.exports={active,verify,raw,text,ID,TOKEN};
