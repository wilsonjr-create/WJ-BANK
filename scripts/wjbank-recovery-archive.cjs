"use strict";
// WJDR v1: magic + u32 JSON header length + authenticated header + ciphertext + GCM tag.
// The archive is never interpreted as SQL until the authentication tag is verified.
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto"),assert=require("node:assert/strict");
const {Transform,Writable,Readable}=require("node:stream");
const {pipeline}=require("node:stream/promises");
const MAGIC=Buffer.from("WJDR001\n"),MAX_HEADER=4096,MAX_PAYLOAD=256*1024*1024,TAG=16;
function limit(max){let n=0;return new Transform({transform(chunk,enc,cb){n+=chunk.length;cb(n>max?Error("Limite de arquivo excedido"):null,chunk);}});}
function header(source){
 assert(["main","homologation","ci","model"].includes(source));
 const meta={format:1,project:"WJ BANK",database:"wjbank",schema:"bank",postgresMajor:17,migration:18,source,backupId:crypto.randomUUID(),createdAt:new Date().toISOString(),nonce:crypto.randomBytes(12).toString("hex")};
 const bytes=Buffer.from(JSON.stringify(meta),"utf8"),n=Buffer.alloc(4);n.writeUInt32BE(bytes.length);
 return {meta,aad:Buffer.concat([MAGIC,n,bytes])};
}
function checkedKey(key){assert(Buffer.isBuffer(key)&&key.length===32,"Chave AES-256 invalida");return key;}
function readAt(fd,n,pos){const b=Buffer.alloc(n);assert.equal(fs.readSync(fd,b,0,n,pos),n,"Arquivo truncado");return b;}
function parse(fd){
 const size=fs.fstatSync(fd).size;
 assert(size>=MAGIC.length+4+TAG+1&&size<=MAX_PAYLOAD+MAX_HEADER+MAGIC.length+4+TAG,"Tamanho de arquivo invalido");
 const prefix=readAt(fd,MAGIC.length+4,0);assert(prefix.subarray(0,MAGIC.length).equals(MAGIC),"Formato de backup invalido");
 const n=prefix.readUInt32BE(MAGIC.length);assert(n>0&&n<=MAX_HEADER&&size>prefix.length+n+TAG,"Cabecalho invalido");
 const raw=readAt(fd,n,prefix.length),meta=JSON.parse(raw.toString("utf8"));
 assert(meta&&meta.format===1&&meta.project==="WJ BANK"&&meta.database==="wjbank"&&meta.schema==="bank"&&meta.postgresMajor===17&&meta.migration===18,"Versao ou destino de backup inadmissivel");
 assert(["main","homologation","ci","model"].includes(meta.source)&&/^[a-f0-9-]{36}$/.test(meta.backupId)&&/^[a-f0-9]{24}$/.test(meta.nonce)&&Number.isFinite(Date.parse(meta.createdAt)),"Metadados invalidos");
 const start=prefix.length+n,end=size-TAG-1;assert(end>=start&&end-start+1<=MAX_PAYLOAD,"Payload invalido");
 return {meta,aad:Buffer.concat([prefix,raw]),tag:readAt(fd,TAG,size-TAG),start,end,size};
}
async function seal(input,key,dest,source,checkProducer=async()=>{}){
 checkedKey(key);
 const {meta,aad}=header(source),partial=dest+".partial-"+crypto.randomBytes(8).toString("hex");
 let fd,linked=false;
 try{
  fd=fs.openSync(partial,"wx",0o600);fs.writeFileSync(fd,aad);
  const cipher=crypto.createCipheriv("aes-256-gcm",key,Buffer.from(meta.nonce,"hex"),{authTagLength:TAG});cipher.setAAD(aad);
  await pipeline(input,limit(MAX_PAYLOAD),cipher,fs.createWriteStream(partial,{fd,autoClose:false,start:aad.length}));
  // A failed pg_dump must never publish an apparently valid archive.
  await checkProducer();
  const offset=fs.fstatSync(fd).size;assert(offset>aad.length,"Backup vazio");
  fs.writeSync(fd,cipher.getAuthTag(),0,TAG,offset);fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;
  await open(partial,key); // read-back check before atomic publication
  fs.linkSync(partial,dest);linked=true;fs.unlinkSync(partial);
  if(process.platform!=="win32"){const parent=fs.openSync(path.dirname(dest),"r");try{fs.fsyncSync(parent);}finally{fs.closeSync(parent);}}
  return {meta,bytes:fs.statSync(dest).size};
 }catch(e){if(linked)try{fs.unlinkSync(dest);}catch{};throw e;}
 finally{if(fd!==undefined)try{fs.closeSync(fd);}catch{};try{fs.unlinkSync(partial);}catch(e){if(e.code!=="ENOENT")throw e;}}
}
async function open(file,key,sink=new Writable({write(_chunk,_enc,cb){cb();}})){
 checkedKey(key);
 const fd=fs.openSync(file,"r");
 try{
  assert(fs.fstatSync(fd).isFile(),"Backup nao e arquivo regular");
  const p=parse(fd);
  const decipher=crypto.createDecipheriv("aes-256-gcm",key,Buffer.from(p.meta.nonce,"hex"),{authTagLength:TAG});
  decipher.setAAD(p.aad);decipher.setAuthTag(p.tag);
  // Output remains UNTRUSTED until pipeline resolves. Only discard or isolated scratch sink allowed.
  await pipeline(fs.createReadStream(file,{fd,autoClose:false,start:p.start,end:p.end}),decipher,sink);
  return {meta:p.meta,bytes:p.size};
 }finally{try{fs.closeSync(fd);}catch{}}
}
async function model(){
 const os=require("node:os"),dir=fs.mkdtempSync(path.join(os.tmpdir(),"wjdr-model-")),key=crypto.randomBytes(32),file=path.join(dir,"model.wjdr");
 try{
  const fixture=crypto.randomBytes(1024*1024+11),chunks=[];
  await seal(Readable.from([fixture]),key,file,"model");
  const result=await open(file,key,new Writable({write(c,_e,cb){chunks.push(Buffer.from(c));cb();}}));
  assert.equal(result.meta.source,"model");assert(Buffer.concat(chunks).equals(fixture));
  assert(!fs.readFileSync(file).includes(fixture.subarray(0,64)));
  await assert.rejects(open(file,crypto.randomBytes(32)));
  const orig=fs.readFileSync(file);
  for(const [name,data] of [["tag",Buffer.from(orig)],["cipher",Buffer.from(orig)],["header",Buffer.from(orig)],["truncate",orig.subarray(0,orig.length-1)]]){
   if(name==="tag")data[data.length-1]^=1;if(name==="cipher")data[data.length-30]^=1;if(name==="header"){const index=data.indexOf(Buffer.from('"nonce":"'))+9;assert(index>9);data[index]=data[index]===48?49:48;}
   const p=path.join(dir,name);fs.writeFileSync(p,data);await assert.rejects(open(p,key));
  }
  await assert.rejects(seal(Readable.from([fixture]),key,file,"model"));assert.deepEqual(fs.readFileSync(file),orig);
  const bad=path.join(dir,"failed.wjdr");await assert.rejects(seal(Readable.from([fixture]),key,bad,"model",async()=>{throw Error("pg_dump failed");}));assert(!fs.existsSync(bad));
  assert(!fs.readdirSync(dir).some(x=>x.includes(".partial-")));
  console.log("PASS | AES-256-GCM streaming, autenticacao de metadados, chave incorreta, truncamento, adulteracao, falha de produtor e publicacao sem sobrescrita");
 }finally{key.fill(0);fs.rmSync(dir,{recursive:true,force:true});}
}
module.exports={seal,open,model,MAX_PAYLOAD};
