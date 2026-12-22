"use strict";
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),crypto=require("node:crypto"),assert=require("node:assert/strict");
const {spawn,spawnSync}=require("node:child_process");
const archive=require("./wjbank-recovery-archive.cjs"),target=require("./wjbank-homologation-target.cjs");
const root=path.resolve(__dirname,".."),mode=process.argv[2],args=process.argv.slice(3);
const migrations=Array.from({length:18},(_,i)=>i+1).join(","),wait=ms=>new Promise(r=>setTimeout(r,ms));
const RTO_MS=180000,RPO_MS=24*60*60*1000,uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
let interrupted=false,activeChild=null;
for(const signal of ["SIGINT","SIGTERM"])process.on(signal,()=>{interrupted=true;if(activeChild)activeChild.kill();console.error("INFO | Interrupcao solicitada; limpeza do destino isolado");});
function docker(a,opts={}){
 const r=spawnSync("docker",a,{cwd:root,encoding:"utf8",windowsHide:true,timeout:60000,maxBuffer:16*1024*1024,...opts});
 if(r.error||r.status!==0)throw Error("Docker "+a[0]+" falhou ("+(r.status??"timeout")+")");
 return r.stdout.trim();
}
function inspect(id){const x=JSON.parse(docker(["inspect",id]));assert.equal(x.length,1);return x[0];}
function ensureNotInterrupted(){assert(!interrupted,"Operacao interrompida");}
// Local/homologation continue using the existing Debian image. CI must use only
// the candidate corresponding to its own disposable project, never the main DB.
function assertSourceImage(kind,c,project){
 assert(["main","homologation","ci"].includes(kind),"Origem de backup invalida");
 if(kind!=="ci"){assert.equal(c.Config.Image,"postgres:17");return;}
 assert(/^wjbank-cicd-[a-f0-9]{16}$/.test(project));
 const token=project.slice("wjbank-cicd-".length);
 assert.equal(c.Config.Image,"wjbank-ci-postgres:"+token);
 assert.equal(c.Config.Labels["org.wjbank.candidate"],token);
 assert.equal(c.Config.Labels["org.wjbank.postgres.layout"],"repacked-alpine-rootfs-v1");
 assert.equal(c.Config.Labels["org.opencontainers.image.base.name"],"docker.io/library/postgres:17-alpine");
}
function sourceImageModel(){
 const token="0123456789abcdef",project="wjbank-cicd-"+token;
 const c={Config:{Image:"wjbank-ci-postgres:"+token,Labels:{"org.wjbank.candidate":token,"org.wjbank.postgres.layout":"repacked-alpine-rootfs-v1","org.opencontainers.image.base.name":"docker.io/library/postgres:17-alpine"}}};
 const local={Config:{Image:"postgres:17",Labels:{}}};
 assertSourceImage("ci",c,project);assertSourceImage("main",local);assertSourceImage("homologation",local);
 assert.throws(()=>assertSourceImage("ci",local,project));assert.throws(()=>assertSourceImage("main",c));
 assert.throws(()=>assertSourceImage("ci",c,"wjbank-cicd-ffffffffffffffff"));
 for(const k of Object.keys(c.Config.Labels)){
  const clone=JSON.parse(JSON.stringify(c));delete clone.Config.Labels[k];
  assert.throws(()=>assertSourceImage("ci",clone,project));
 }
 console.log("PASS | Recovery: origem local e imagem CI R2 identificadas; candidato cruzado ou sem labels recusado");
}
function source(kind,id,project){
 function verify(){
  ensureNotInterrupted();
  if(kind==="homologation"){id=target.verify();}
  if(kind==="main"){
   const got=docker(["ps","--no-trunc","--filter","label=com.docker.compose.project=wjbank-local","--filter","label=com.docker.compose.service=postgres","--format","{{.ID}}"]);assert(/^[a-f0-9]{64}$/.test(got),"Banco principal unico nao encontrado");
   if(id)assert.equal(got,id,"Instancia principal mudou");id=got;
  }
  assert(/^[a-f0-9]{64}$/.test(id),"ID PostgreSQL invalido");
  const c=inspect(id);assert.equal(c.Id,id);assert.equal(c.State.Running,true);assertSourceImage(kind,c,project);
  if(kind==="main"){
   assert.equal(c.Config.Labels["com.docker.compose.project"],"wjbank-local");assert.equal(c.Config.Labels["com.docker.compose.service"],"postgres");
   assert.deepEqual(c.NetworkSettings.Ports["5432/tcp"],[{HostIp:"127.0.0.1",HostPort:"5548"}]);
   assert(c.Mounts.some(m=>m.Type==="volume"&&m.Name==="wjbank-local_postgres_data"),"Volume principal inesperado");
  }
  if(kind==="ci"){assert(/^wjbank-cicd-[a-f0-9]{16}$/.test(project));assert.equal(c.Config.Labels["com.docker.compose.project"],project);assert.equal(c.Config.Labels["com.docker.compose.service"],"postgres");assert(!Object.values(c.NetworkSettings.Ports||{}).some(Boolean));assert(c.Mounts.some(m=>m.Type==="volume"&&m.Name===project+"_pg_data"));}
  if(kind==="homologation")assert.equal(c.Config.Labels["org.wjbank.homologation"],process.env[target.TOKEN]);
  return c;
 }
 const initial=verify(),image=initial.Image;
 return {kind,image,verify,exec(a,opts){const c=verify();assert.equal(c.Image,image);return docker(["exec","-i",c.Id,...a],opts);},stream(a){const c=verify();assert.equal(c.Image,image);return ["exec","-i",c.Id,...a];}};
}
function credential(kind,role){
 assert(["app","migrator","admin"].includes(role));
 if(role==="admin")return 'export PGPASSWORD="$POSTGRES_PASSWORD"';
 return kind==="ci"?'export PGPASSWORD="$(cat /run/secrets/'+role+'_password)"':'export PGPASSWORD="$WJBANK_'+role.toUpperCase()+'_PASSWORD"';
}
function sql(s,role,query,{write=false}={}){
 assert(!write||s.kind==="restore","Escrita proibida fora do destino restaurado");
 const cmd=credential(s.kind,role)+'; exec psql -X -w -h 127.0.0.1 -U wjbank_'+role+' -d wjbank -qAt -v ON_ERROR_STOP=1';
 return s.exec(["sh","-ec",cmd],{input:write?query:"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSET LOCAL TIME ZONE 'UTC';\n"+query+"\nCOMMIT;\n",timeout:120000});
}
function assertVersion(s){
 assert.equal(sql(s,"migrator","SELECT current_setting('server_version_num')::int/10000;"),"17");
 assert.equal(sql(s,"migrator","SELECT string_agg(version,',' ORDER BY installed_rank) FROM bank.flyway_schema_history WHERE success AND version IS NOT NULL;"),migrations,"V1-V18 obrigatorias");
 assert.equal(sql(s,"migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE NOT success;"),"0");
}
function fingerprint(s,ignoreXid=false){
 const rowExpr=ignoreXid?"CASE WHEN tablename='journal_entry' THEN 'to_jsonb(t)-''created_xid''' ELSE 'to_jsonb(t)' END":" 'to_jsonb(t)' ";
 const q=`SELECT format($q$SELECT %L,count(*),md5(coalesce(string_agg(md5((%s)::text),'' ORDER BY md5((%s)::text)),'')) FROM %I.%I t;$q$,tablename,${rowExpr},${rowExpr},schemaname,tablename)
FROM pg_tables WHERE schemaname='bank' ORDER BY tablename
\\gexec`;
 const result=sql(s,"migrator",q);assert(result.split(/\r?\n/).length>=24,"Inventario incompleto");
 return crypto.createHash("sha256").update(result).digest("hex");
}
// V9/V11/V15 use BETWEEN nested in AND. Dump deparses BETWEEN to
// comparisons; restoring can flatten that associative Boolean tree. Preserve
// the raw fingerprint for every object and allow only these exact CHECKs to
// be proven equivalent against independent migration reference expressions.
// PostgreSQL may auto-name multi-column CHECKs "<table>_check", even
// where the migration wrote the CHECK inline with a single column.
const CHECK_ROUNDTRIP=Object.freeze([
 {table:"investment_asset",columns:["cycle"],reference:"investment_asset_cycle_check"},
 {table:"investment_trade",columns:["gross_minor","price_minor","units"],reference:"investment_trade_gross_minor_check"},
 {table:"pocket",columns:["name"],reference:"pocket_name_check"},
 {table:"saved_recipient",columns:["label"],reference:"saved_recipient_label_check"}
]);
// Restrict catalog candidates by exact table and exact referenced column set.
// Sort in C collation to make identifiers independent of database locale.
const checkCandidates=CHECK_ROUNDTRIP.map(({table,columns})=>
 `(c.relname='${table}' AND ARRAY(SELECT a.attname::text FROM unnest(x.conkey) AS k(attnum) JOIN pg_attribute a ON a.attrelid=x.conrelid AND a.attnum=k.attnum ORDER BY a.attname::text COLLATE "C")=ARRAY[${[...columns].sort().map(n=>"'"+n+"'").join(",")}]::text[])`
).join(" OR ");
const canonicalKey=identity=>"constraint-canonical|"+identity;
// PostgreSQL itself removes redundant parentheses while preserving operators,
// literals, precedence and casts. Include catalog flags, not just syntax.
const canonicalCheckHash=alias=>`md5(jsonb_build_array(pg_get_constraintdef(${alias}.oid,true),${alias}.contype::text,${alias}.convalidated,${alias}.condeferrable,${alias}.condeferred,${alias}.connoinherit)::text)`;
function schemaInventory(s){
 const q=`SELECT kind,identity,definition FROM (
 SELECT 'function' AS kind,p.oid::regprocedure::text AS identity,md5(pg_get_functiondef(p.oid)||'|'||p.prosecdef::text||'|'||has_function_privilege('wjbank_app',p.oid,'EXECUTE')::text||'|'||pg_get_userbyid(p.proowner)) AS definition FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='bank' AND p.prokind='f'
 UNION ALL SELECT 'function-definition',p.oid::regprocedure::text,md5(pg_get_functiondef(p.oid)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='bank' AND p.prokind='f'
 UNION ALL SELECT 'function-access',p.oid::regprocedure::text,md5(p.prosecdef::text||'|'||pg_get_userbyid(p.proowner)||'|'||has_function_privilege('wjbank_app',p.oid,'EXECUTE')::text) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='bank' AND p.prokind='f'
 UNION ALL SELECT 'function-acl',p.oid::regprocedure::text,md5(coalesce((SELECT string_agg(concat_ws(':',CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,pg_get_userbyid(a.grantor),a.privilege_type,a.is_grantable),',' ORDER BY CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,pg_get_userbyid(a.grantor),a.privilege_type,a.is_grantable) FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a),'')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='bank' AND p.prokind='f'
 UNION ALL SELECT 'trigger',c.relname||'.'||t.tgname,md5(pg_get_triggerdef(t.oid)||'|'||t.tgenabled::text) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='bank' AND NOT t.tgisinternal
 UNION ALL SELECT 'constraint',c.relname||'.'||x.conname,md5(pg_get_constraintdef(x.oid)||'|'||x.convalidated::text) FROM pg_constraint x JOIN pg_class c ON c.oid=x.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='bank'
 UNION ALL SELECT 'constraint-canonical',c.relname||'.'||x.conname,${canonicalCheckHash("x")} FROM pg_constraint x JOIN pg_class c ON c.oid=x.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='bank' AND x.contype='c' AND (${checkCandidates})
 UNION ALL SELECT 'index',indexname,md5(indexdef) FROM pg_indexes WHERE schemaname='bank'
 UNION ALL SELECT 'table',c.relname,md5(pg_get_userbyid(c.relowner)||'|'||has_table_privilege('wjbank_app',c.oid,'SELECT')::text||'|'||has_table_privilege('wjbank_app',c.oid,'INSERT')::text||'|'||has_table_privilege('wjbank_app',c.oid,'UPDATE')::text||'|'||has_table_privilege('wjbank_app',c.oid,'DELETE')::text||'|'||has_table_privilege('wjbank_app',c.oid,'TRUNCATE')::text) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='bank' AND c.relkind='r'
 ) inventory ORDER BY kind,identity;`;
 const result=sql(s,"migrator",q);
 const rows=result.split(/\r?\n/);
 assert(rows.length>=50,"Inventario de schema incompleto");
 return parseSchemaRows(rows);
}
function parseSchemaRows(rows){
 const inventory=new Map();
 for(const line of rows){
  const [kind,identity,hash,...extra]=line.split("|");
  assert(["function","trigger","constraint","constraint-canonical","index","table","function-acl","schema-acl","table-acl","column","index-state","function-definition","function-access"].includes(kind)&&identity&&identity.length<=500&&!extra.length,"Inventario estrutural invalido");
  // pg_get_constraintdef may be null for a constraint trigger, which is
  // independently covered by the trigger row from the same catalog.
  assert(/^[a-f0-9]{32}$/.test(hash)||(kind==="constraint"&&hash===""),"Digest estrutural invalido");
  const key=kind+"|"+identity;
  assert(!inventory.has(key),"Identidade estrutural duplicada");inventory.set(key,hash);
 }
 return inventory;
}
function assertSchema(actual,expected,label,reference=null){
 const diffs=[],equivalent=[];
 if(reference){
  assert.equal(reference.size,CHECK_ROUNDTRIP.length,"Quantidade de CHECKs de referencia invalida");
  for(const {table} of CHECK_ROUNDTRIP){
   const keys=[...reference.keys()].filter(key=>key.startsWith(canonicalKey(table+".")));
   assert.equal(keys.length,1,"CHECK de referencia ausente ou ambiguo: "+table);
   const key=keys[0],hash=reference.get(key),identity=key.slice("constraint-canonical|".length);
   // A known constraint must exist under the same actual catalog name on
   // both sides and match the original independent reference.
   assert(hash&&actual.get(key)===hash&&expected.get(key)===hash,"CHECK diverge da migracao original: "+identity);
  }
 }
 for(const key of new Set([...expected.keys(),...actual.keys()])){
  if(!actual.has(key))diffs.push("missing "+key);
  else if(!expected.has(key))diffs.push("extra "+key);
  else if(actual.get(key)!==expected.get(key)){
   const identity=key.startsWith("constraint|")?key.slice("constraint|".length):null;
   const canonical=canonicalKey(identity);
   if(reference&&reference.has(canonical)
      &&actual.get(canonical)===reference.get(canonical)&&expected.get(canonical)===reference.get(canonical))equivalent.push(identity);
   else diffs.push("changed "+key);
  }
 }
 if(diffs.length){
  // Only object identities from bank catalogs, never SQL definitions, ACL
  // contents, password hashes, data, or user-controlled values.
  const safe=x=>x.replace(/[^a-zA-Z0-9_.| (),\[\]-]/g,"?").slice(0,180);
  console.error("INFO | Divergencias estruturais: "+diffs.length);
  for(const diff of diffs.slice(0,30))console.error("DIFF | "+safe(diff));
  throw Error(label+"; "+diffs.length+" objeto(s); "+safe(diffs[0]));
 }
 if(equivalent.length)console.log("PASS | "+equivalent.length+" CHECKs equivalentes a migracao original apos round-trip PostgreSQL: "+equivalent.join(", "));
}
function canonicalReference(s,actual){
 // Temporary, rollback-only DDL inside the sealed restore container, NEVER
 // executed against the source. Original four CHECK expressions from V9,
 // V11 and V15, with exactly the same column types. No financial rows.
 assert.equal(s.kind,"restore");
 const cols="cycle integer,gross_minor bigint,price_minor bigint,units integer,name text,label text";
 const checks=[
  ["investment_asset_cycle_check","cycle BETWEEN 30 AND 90 AND cycle%2=0","cycle BETWEEN 28 AND 90 AND cycle%2=0"],
  ["investment_trade_gross_minor_check","gross_minor BETWEEN 1 AND 100000000 AND gross_minor=price_minor*units","gross_minor BETWEEN 1 AND 100000000 AND gross_minor>=price_minor*units"],
  ["pocket_name_check","char_length(name) BETWEEN 1 AND 64 AND name=btrim(name) AND name !~ '[[:cntrl:]]'","char_length(name) BETWEEN 1 AND 65 AND name=btrim(name) AND name !~ '[[:cntrl:]]'"],
  ["saved_recipient_label_check","char_length(label) BETWEEN 1 AND 64 AND label=btrim(label) AND label !~ '[[:cntrl:]]'","char_length(label) BETWEEN 1 AND 64 AND label=btrim(label)"]
 ];
 const ddl=(table,index)=>"CREATE TEMP TABLE "+table+"("+cols+","+checks.map(c=>"CONSTRAINT "+c[0]+" CHECK ("+c[index]+")").join(",")+");";
 const select=(table,prefix)=>`SELECT '${prefix}',x.conname,${canonicalCheckHash("x")} FROM pg_constraint x WHERE x.conrelid='pg_temp.${table}'::regclass ORDER BY x.conname;`;
 const result=sql(s,"admin",["BEGIN;","SET LOCAL search_path=pg_catalog,bank,pg_temp;",ddl("wjbank_dr_check_ref",1),ddl("wjbank_dr_check_bad",2),select("wjbank_dr_check_ref","ref"),select("wjbank_dr_check_bad","bad"),"ROLLBACK;"].join("\n"),{write:true});
 const groups={ref:new Map(),bad:new Map()};
 for(const line of result.split(/\r?\n/)){
  const [kind,name,hash,...extra]=line.split("|");
  assert(Object.hasOwn(groups,kind)&&checks.some(c=>c[0]===name)&&/^[0-9a-f]{32}$/.test(hash)&&!extra.length&&!groups[kind].has(name),"Referencia de CHECK invalida");
  groups[kind].set(name,hash);
 }
 assert.equal(groups.ref.size,4);assert.equal(groups.bad.size,4);
 const reference=resolveCheckReference(actual,groups.ref,groups.bad);
 console.log("PASS | Quatro CHECKs conferidos contra V9/V11/V15; quatro variantes enfraquecidas rejeitadas");
 console.log("INFO | CHECKs identificados por tabela/colunas: "+[...reference.keys()].map(k=>k.slice("constraint-canonical|".length)).join(", "));
 return reference;
}
function resolveCheckReference(actual,original,negative){
 const reference=new Map();
 for(const {table,columns,reference:name} of CHECK_ROUNDTRIP){
  const candidates=[...actual.keys()].filter(k=>k.startsWith(canonicalKey(table+".")));
  // Inventory includes canonical candidates only if actual catalog columns
  // match the spec exactly. Reject missing or ambiguous matches.
  assert(candidates.length===1,"CHECK ausente ou ambiguo: "+table+" ("+columns.join(",")+")");
  const key=candidates[0],hash=original.get(name),bad=negative.get(name);
  assert(hash&&bad&&hash!==bad,"Comparacao aceitou CHECK propositalmente enfraquecido: "+table);
  assert(actual.get(key)===hash,"CHECK restaurado nao corresponde a migracao original: "+key.slice("constraint-canonical|".length));
  reference.set(key,hash);
 }
 return reference;
}
function schemaModel(){
 const hash="a".repeat(32),other="b".repeat(32);
 const first=parseSchemaRows(["function|bank.test(uuid)|"+hash,"table|journal_entry|"+other]);
 const reordered=parseSchemaRows(["table|journal_entry|"+other,"function|bank.test(uuid)|"+hash]);
 assertSchema(reordered,first,"modelo");
 const out=console.error;try{
  console.error=()=>{};
  assert.throws(()=>assertSchema(parseSchemaRows(["function|bank.test(uuid)|"+other,"table|journal_entry|"+other]),first,"modelo"),/changed function/);
  assert.throws(()=>assertSchema(parseSchemaRows(["function|bank.test(uuid)|"+hash]),first,"modelo"),/missing table/);
  assert.throws(()=>assertSchema(parseSchemaRows(["function|bank.test(uuid)|"+hash,"table|journal_entry|"+other,"index|extra|"+hash]),first,"modelo"),/extra index/);
  const identities=CHECK_ROUNDTRIP.map(x=>x.table+"."+(x.table==="investment_trade"?"investment_trade_check":x.reference));
  const orig=new Map(CHECK_ROUNDTRIP.map(x=>[x.reference,hash])),bad=new Map(CHECK_ROUNDTRIP.map(x=>[x.reference,other]));
  const candidates=new Map(identities.map(x=>[canonicalKey(x),hash]));
  const ref=resolveCheckReference(candidates,orig,bad);
  const before=new Map(ref);for(const x of identities)before.set("constraint|"+x,hash);
  const after=new Map(before);for(const x of identities)after.set("constraint|"+x,other);
  const noCandidate=new Map(candidates);noCandidate.delete(canonicalKey(identities[1]));
  assert.throws(()=>resolveCheckReference(noCandidate,orig,bad),/ausente ou ambiguo/);
  const ambiguous=new Map(candidates);ambiguous.set(canonicalKey("investment_trade.other_check"),hash);
  assert.throws(()=>resolveCheckReference(ambiguous,orig,bad),/ausente ou ambiguo/);
  const drift=new Map(candidates);drift.set(canonicalKey(identities[1]),other);
  assert.throws(()=>resolveCheckReference(drift,orig,bad),/nao corresponde/);
  assert.throws(()=>resolveCheckReference(candidates,orig,orig),/enfraquecido/);
  const renamed=new Map(after);renamed.delete(canonicalKey(identities[1]));renamed.set(canonicalKey("investment_trade.renamed_check"),hash);
  assert.throws(()=>assertSchema(renamed,before,"modelo",ref),/CHECK diverge/);
  assert.throws(()=>assertSchema(after,before,"modelo"),/changed constraint/);
  const saveLog=console.log;try{console.log=()=>{};assertSchema(after,before,"modelo",ref);}finally{console.log=saveLog;}
  const weakened=new Map(after);weakened.set(canonicalKey(identities[0]),other);
  assert.throws(()=>assertSchema(weakened,before,"modelo",ref),/CHECK diverge/);
  const missing=new Map(after);missing.delete("constraint|"+identities[0]);
  assert.throws(()=>assertSchema(missing,before,"modelo",ref),/missing constraint/);
  const unsupported=new Map(before),unsupportedAfter=new Map(after);
  unsupported.set("constraint|journal_entry.some_other_check",hash);
  unsupportedAfter.set("constraint|journal_entry.some_other_check",other);
  assert.throws(()=>assertSchema(unsupportedAfter,unsupported,"modelo",ref),/changed constraint/);
  const changedSource=new Map(before);changedSource.set(canonicalKey(identities[0]),other);
  assert.throws(()=>assertSchema(weakened,changedSource,"modelo",ref),/CHECK diverge/);
 }finally{console.error=out;}
 assert.throws(()=>parseSchemaRows(["function|bank.test(uuid)|"+hash,"function|bank.test(uuid)|"+hash]));
 console.log("PASS | Inventario estrito por tabela/colunas e nome real; equivalencia, nome automatico, ambiguidade, alteracao, ausencia, extra e duplicata");
}
function assertSecurity(s){
 const q="SELECT current_user,rolsuper,rolcreaterole,rolcreatedb,rolreplication,rolbypassrls FROM pg_roles WHERE rolname=current_user;";
 assert.equal(sql(s,"app",q),"wjbank_app|f|f|f|f|f");
 assert.equal(sql(s,"app","SELECT has_table_privilege(current_user,'bank.journal_entry','INSERT'),has_table_privilege(current_user,'bank.registered_identity','SELECT'),has_function_privilege(current_user,'bank.read_primary_account(uuid)','EXECUTE'),has_function_privilege(current_user,'bank.execute_internal_transfer(uuid,text,bigint,uuid)','EXECUTE');"),"f|f|t|t");
 assert.equal(sql(s,"migrator","SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE n.nspname='bank' AND a.grantee=0 AND a.privilege_type='EXECUTE';"),"0","EXECUTE publico indevido em funcao bancaria");
 assert.equal(sql(s,"app","SELECT has_database_privilege('wjbank_migrator','wjbank','CREATE'),has_database_privilege(current_user,'wjbank','CREATE'),has_schema_privilege(current_user,'bank','CREATE');"),"f|f|f","Privilegio de criacao inesperado");
 assert.equal(sql(s,"migrator","SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='bank' AND NOT t.tgisinternal AND t.tgenabled='D';"),"0");
 assert.equal(sql(s,"migrator","SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='bank' AND t.tgname IN ('journal_no_update_delete','posting_no_update_delete','posting_entry_open_transaction','journal_must_balance','transfer_must_match') AND t.tgenabled='O';"),"5");
}
function ledger(s){
 const result=sql(s,"migrator","SELECT (SELECT count(*) FROM bank.internal_transfer),(SELECT count(*) FROM bank.journal_entry),(SELECT count(*) FROM bank.journal_posting),(SELECT count(*) FROM (SELECT j.id FROM bank.journal_entry j LEFT JOIN bank.journal_posting p ON p.journal_entry_id=j.id GROUP BY j.id HAVING count(p.id)<2 OR count(DISTINCT p.ledger_account_id)<2 OR coalesce(sum(p.amount_minor) FILTER (WHERE p.side='DEBIT'),0)<=0 OR coalesce(sum(CASE p.side WHEN 'DEBIT' THEN p.amount_minor WHEN 'CREDIT' THEN -p.amount_minor ELSE 0 END),0)<>0) bad);");
 const n=result.split("|").map(Number);assert(n.length===4&&n.every(Number.isSafeInteger)&&n[3]===0,"Ledger nao reconciliado");return n.slice(0,3);
}
function streamDocker(a,stdin){
 const child=spawn("docker",a,{cwd:root,windowsHide:true,stdio:[stdin?"pipe":"ignore",stdin?"ignore":"pipe","ignore"]});
 activeChild=child;let timer;
 const finished=new Promise((resolve,reject)=>{
  child.once("error",()=>reject(Error("Processo Docker nao iniciou")));
  child.once("close",code=>code===0&&!interrupted?resolve():reject(Error("Processo Docker falhou ("+code+")")));
  timer=setTimeout(()=>child.kill(),600000);timer.unref();
 });
 // The promise may reject before the stream finishes; attach handler immediately.
 finished.catch(()=>{});
 return {child,finished,stop(){clearTimeout(timer);if(activeChild===child)activeChild=null;if(child.exitCode===null&&child.signalCode===null)child.kill();}};
}
async function makeBackup(s,key,file){
 assertVersion(s);ensureNotInterrupted();
 const started=performance.now();
 const command=credential(s.kind,"migrator")+'; export PGOPTIONS="-c default_transaction_read_only=on"; exec nice -n 10 pg_dump -w -h 127.0.0.1 -U wjbank_migrator -d wjbank --format=custom --compress=1 --schema=bank --strict-names --lock-wait-timeout=5s';
 const proc=streamDocker(s.stream(["sh","-ec",command]),false);
 try{
  const r=await archive.seal(proc.child.stdout,key,file,s.kind,()=>proc.finished);
  ensureNotInterrupted();return {...r,backupMs:Math.round(performance.now()-started)};
 }finally{proc.stop();}
}
function targetContainer(image){
 assert(/^sha256:[a-f0-9]{64}$/.test(image),"Imagem de Postgres invalida");
 const token=crypto.randomBytes(16).toString("hex"),name="wjbank-dr-"+token,
 values={POSTGRES_DB:"wjbank",POSTGRES_USER:"wjbank_admin",POSTGRES_PASSWORD:crypto.randomBytes(32).toString("hex"),WJBANK_APP_PASSWORD:crypto.randomBytes(32).toString("hex"),WJBANK_MIGRATOR_PASSWORD:crypto.randomBytes(32).toString("hex"),POSTGRES_INITDB_ARGS:"--auth-host=scram-sha-256"};
 let id=null;
 function verify(){
  const c=inspect(id);assert.equal(c.Id,id);assert.equal(c.Name,"/"+name);assert.equal(c.Config.Labels["org.wjbank.recovery"],token);assert.equal(c.Image,image);
  assert.equal(c.HostConfig.NetworkMode,"none");assert(!Object.values(c.NetworkSettings.Ports||{}).some(Boolean));assert(c.HostConfig.AutoRemove===true&&c.HostConfig.Privileged===false);assert(!c.Mounts.some(m=>m.Type==="bind"));
  return c;
 }
 const s={kind:"restore",name,exec(a,opts){ensureNotInterrupted();return docker(["exec","-i",verify().Id,...a],opts);},stream(a){ensureNotInterrupted();return ["exec","-i",verify().Id,...a];},async start(){
  console.log("INFO | Destino descartavel: "+name);
  id=docker(["run","--pull=never","--rm","--detach","--name",name,"--label","org.wjbank.recovery="+token,"--network","none","--memory","768m","--cpus","1.5","--security-opt","no-new-privileges:true","--tmpfs","/dr:rw,nosuid,nodev,noexec,size=272m,mode=0700",...Object.keys(values).flatMap(k=>["-e",k]),image],{env:{...process.env,...values},timeout:120000});
  assert(/^[a-f0-9]{64}$/.test(id));verify();
  for(let i=0;i<90;i++){ensureNotInterrupted();try{s.exec(["pg_isready","-h","127.0.0.1","-U","wjbank_admin","-d","wjbank"],{timeout:5000});break;}catch{if(i===89)throw Error("PostgreSQL de recovery nao iniciou");await wait(1000);}}
  s.exec(["bash","-s"],{input:fs.readFileSync(path.join(root,"infra/postgres/init/01-roles.sh"),"utf8").replace(/\r\n/g,"\n")});
  // Only the empty schema created by the init script, without CASCADE.
  assert.equal(sql(s,"admin","SELECT count(*) FROM pg_tables WHERE schemaname='bank';"),"0");
  sql(s,"admin","DROP SCHEMA bank;\n",{write:true});
 },cleanup(){
  if(id){const c=verify();docker(["stop","-t","3",c.Id],{timeout:30000});id=null;}
 }};
 return s;
}
function rejectHistoricalWrites(s){
 sql(s,"migrator",`DO $check$
DECLARE msg text;
BEGIN
 IF EXISTS(SELECT 1 FROM bank.journal_posting) THEN
  BEGIN
   INSERT INTO bank.journal_posting(id,scope_id,journal_entry_id,ledger_account_id,side,amount_minor)
   SELECT gen_random_uuid(),scope_id,journal_entry_id,ledger_account_id,side,amount_minor FROM bank.journal_posting LIMIT 1;
   RAISE EXCEPTION 'recovered journal unexpectedly open';
  EXCEPTION WHEN check_violation THEN
   GET STACKED DIAGNOSTICS msg=MESSAGE_TEXT;
   IF msg<>'WJBANK_LEDGER_ENTRY_CLOSED' THEN RAISE; END IF;
  END;
 END IF;
 IF EXISTS(SELECT 1 FROM bank.journal_entry) THEN
  BEGIN
   UPDATE bank.journal_entry SET created_xid=created_xid WHERE id=(SELECT id FROM bank.journal_entry LIMIT 1);
   RAISE EXCEPTION 'recovered journal unexpectedly mutable';
  EXCEPTION WHEN check_violation THEN
   GET STACKED DIAGNOSTICS msg=MESSAGE_TEXT;
   IF msg<>'WJBANK_LEDGER_IMMUTABLE' THEN RAISE; END IF;
  END;
 END IF;
END;$check$;
`,{write:true});
}
function testNewTransfer(s){
 const a=sql(s,"migrator",`SELECT i.scope_id FROM bank.registered_identity i CROSS JOIN LATERAL bank.read_primary_account(i.scope_id) a WHERE i.enabled AND a.status='ACTIVE' AND a.balance_minor>0 ORDER BY i.scope_id LIMIT 1;`);
 assert(uuid.test(a),"Fixture sem saldo positivo");
 const login=sql(s,"migrator","SELECT username FROM bank.registered_identity WHERE scope_id='"+a+"'::uuid;");
 assert(/^[a-z0-9][a-z0-9._-]{3,31}$/.test(login),"Alias de fixture invalido");
 assert.equal(sql(s,"app","SELECT count(*) FROM bank.find_registered_identity('"+login+"') WHERE scope_id='"+a+"'::uuid AND left(password_hash,4) IN ('$2a$','$2b$','$2y$');"),"1");
 assert.equal(sql(s,"app","SELECT count(*) FROM bank.read_primary_account('"+a+"'::uuid) WHERE balance_minor>0;"),"1");

 const b=sql(s,"migrator","SELECT a.public_ref FROM bank.bank_account a JOIN bank.primary_account p ON p.account_id=a.id JOIN bank.registered_identity i ON i.scope_id=p.scope_id WHERE i.enabled AND a.status='ACTIVE' AND i.scope_id<>'"+a+"'::uuid ORDER BY a.id LIMIT 1;");
 assert(/^WJ-SIM-[0-9A-F-]{36}$/.test(b),"Fixture sem destinatario");
 const key=crypto.randomUUID();
 assert.equal(sql(s,"app","BEGIN; SELECT result_code FROM bank.execute_internal_transfer('"+a+"'::uuid,'"+b+"',1,'"+key+"'::uuid); SET CONSTRAINTS ALL IMMEDIATE; ROLLBACK;\n",{write:true}),"COMPLETED");
}
async function restore(file,key,image,{expectedExact,expectedFinancial,expectedSchema,probe=false}={}){
 const started=performance.now(),s=targetContainer(image);
 let data,stage="authenticate";
 try{
  // Authenticate once BEFORE even launching a restore target.
  const checked=await archive.open(file,key);assert.notEqual(checked.meta.source,"model");
  stage="start isolated target";await s.start();
  stage="authenticate into tempfs";const proc=streamDocker(s.stream(["sh","-ec","umask 077; cat > /dr/archive.dump"]),true);
  try{
   // Authenticate again on the same bytes written to isolated tmpfs. No SQL before success.
   const staged=await archive.open(file,key,proc.child.stdin);await proc.finished;assert.equal(staged.meta.backupId,checked.meta.backupId);
  }finally{proc.stop();}
  // Restore as the original object owner so default privileges are applied
  // at CREATE time by the same role. Only the disposable, empty target can
  // temporarily authorize CREATE SCHEMA. Never elevate the bank app role.
  const restoreCmd=credential("restore","migrator")+'; exec pg_restore -w -h 127.0.0.1 -U wjbank_migrator -d wjbank --single-transaction --exit-on-error ';
  // Data is restored before user triggers exist. Preserve and compare original rows;
  // fence historical cluster-local xid8 values before installing post-data triggers.
  stage="restore pre-data and data";sql(s,"admin","GRANT CREATE ON DATABASE wjbank TO wjbank_migrator;\n",{write:true});
  try{s.exec(["sh","-ec",restoreCmd+"--section=pre-data --section=data /dr/archive.dump"],{timeout:180000});}
  finally{sql(s,"admin","REVOKE CREATE ON DATABASE wjbank FROM wjbank_migrator;\n",{write:true});}
  stage="verify restored rows";assertVersion(s);
  const original=fingerprint(s);if(expectedExact)assert.equal(original,expectedExact,"Dados restaurados divergem do snapshot de teste");
  const financial=fingerprint(s,true);if(expectedFinancial)assert.equal(financial,expectedFinancial,"Dados financeiros divergem");
  assert.equal(sql(s,"admin","SELECT count(*) FROM pg_trigger WHERE tgrelid='bank.journal_entry'::regclass AND NOT tgisinternal;"),"0","Triggers de journal ja instalados; fencing recusado");
  stage="fence historical XIDs";sql(s,"admin","BEGIN; UPDATE bank.journal_entry SET created_xid='0'::xid8; COMMIT;\n",{write:true});
  stage="restore post-data";s.exec(["sh","-ec",restoreCmd+"--section=post-data /dr/archive.dump"],{timeout:180000});
  s.exec(["rm","-f","/dr/archive.dump"]);
  stage="verify restored permissions";assertVersion(s);assertSecurity(s);
  stage="verify schema and CHECKs";const actualSchema=schemaInventory(s),reference=canonicalReference(s,actualSchema);
  if(expectedSchema)assertSchema(actualSchema,expectedSchema,"Definicoes ou privilegios restaurados divergentes",reference);
  stage="verify XID fence and rows";assert.equal(sql(s,"migrator","SELECT count(*) FROM bank.journal_entry WHERE created_xid<>'0'::xid8;"),"0");
  assert.equal(fingerprint(s,true),financial,"Fencing alterou dados de negocio");
  stage="reconcile recovered ledger";const counts=ledger(s);
  stage="reject historical writes";rejectHistoricalWrites(s);
  if(probe){stage="test new transfer rollback";assert(counts[0]>0&&counts[1]>0,"Backup de teste vazio");testNewTransfer(s);}
  stage="confirm rollback and RTO";assert.equal(fingerprint(s,true),financial,"Sonda modificou dados restaurados");
  data={rtoMs:Math.round(performance.now()-started),rpoAgeMs:Math.max(0,Date.now()-Date.parse(checked.meta.createdAt)),transfers:counts[0],journals:counts[1],postings:counts[2],newTransferRollback:probe,originalRowsMatched:!!expectedExact,technicalXidFenced:true};
  if(probe){assert(data.rtoMs<=RTO_MS,"RTO excedeu 180 segundos");assert(data.rpoAgeMs<=RPO_MS,"Idade do ponto excedeu 24 horas");}
  return data;
 }catch(e){throw Error(stage+": "+String(e.message||"Falha").replace(/\x1b\[[0-9;]*m/g,""));}
 finally{s.cleanup();}
}
function external(p){
 assert(typeof p==="string"&&p.length>0,"Caminho externo obrigatorio");
 const full=path.resolve(p);
 const realParent=fs.realpathSync(path.dirname(full)),resolved=path.join(realParent,path.basename(full));
 const relative=path.relative(fs.realpathSync(root),resolved);
 assert(relative.startsWith(".."+path.sep)||path.isAbsolute(relative),"Dados e chaves devem ficar fora do checkout");
 if(fs.existsSync(resolved)){const real=fs.realpathSync(resolved),rel=path.relative(fs.realpathSync(root),real);assert(rel.startsWith(".."+path.sep)||path.isAbsolute(rel),"Link para checkout recusado");assert(!fs.lstatSync(resolved).isSymbolicLink(),"Link simbolico recusado");}
 return resolved;
}
function keyfile(p){const file=external(p),stat=fs.statSync(file);assert(stat.isFile()&&stat.size>=64&&stat.size<=66,"Arquivo de chave invalido");if(process.platform!=="win32")assert((stat.mode&0o077)===0,"Permissoes de chave devem ser 0600");const raw=fs.readFileSync(file,"utf8").trim();assert(/^[a-f0-9]{64}$/.test(raw),"Chave invalida");return {file,key:Buffer.from(raw,"hex")};}
function separate(dir,keyPath){const r=path.relative(dir,keyPath);assert(r.startsWith(".."+path.sep)||path.isAbsolute(r),"Armazene chave separadamente da pasta de backups");}
function report(data){
 const folder=path.join(root,"reports");fs.mkdirSync(folder,{recursive:true});
 const file=path.join(folder,"WJ-BANK-RECOVERY-"+Date.now()+"-"+crypto.randomBytes(4).toString("hex")+".json");
 fs.writeFileSync(file,JSON.stringify({phase:"04.06-R4",...data,finishedAt:new Date().toISOString()},null,2)+"\n",{flag:"wx"});
 console.log("REPORT | "+file);
}
async function drill(s){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"wjbank-drill-")),file=path.join(dir,"fixture.wjdr"),key=crypto.randomBytes(32);
 const startedAt=new Date().toISOString();
 try{
  assertVersion(s);assertSecurity(s);const original=fingerprint(s),financial=fingerprint(s,true),schema=schemaInventory(s),before=ledger(s);assert(before[0]>0,"Fixture sem transferencias");
  const backed=await makeBackup(s,key,file);
  console.log("PASS | Backup PostgreSQL on-line cifrado e autenticado; "+backed.bytes+" bytes; "+backed.backupMs+" ms");
  const restored=await restore(file,key,s.image,{expectedExact:original,expectedFinancial:financial,expectedSchema:schema,probe:true});
  assert.equal(fingerprint(s),original,"Fonte descartavel mudou durante recovery");assert.deepEqual(ledger(s),before);assertSchema(schemaInventory(s),schema,"Estrutura da fonte descartavel mudou");
  console.log("PASS | Restauracao isolada, V1-V18, ACL, dados originais, ledger, fencing XID e nova transferencia com rollback");
  console.log("PASS | RTO "+restored.rtoMs+" ms (alvo 180000); idade do ponto "+restored.rpoAgeMs+" ms; fonte preservada");
  report({result:"PASS",mode:s.kind,startedAt,backupMs:backed.backupMs,archiveBytes:backed.bytes,...restored,limits:{rtoMs:RTO_MS,rpoMs:RPO_MS,maxArchivePayload:archive.MAX_PAYLOAD}});
 }catch(e){report({result:"FAIL",mode:s.kind,startedAt,error:String(e.message||"Falha").replace(/[\r\n]+/g," ").slice(0,240)});throw e;}
 finally{key.fill(0);fs.rmSync(dir,{recursive:true,force:true});}
}
async function main(){
 if(mode==="model"){assert.equal(args.length,0);sourceImageModel();schemaModel();await archive.model();return;}
 if(mode==="drill"){assert.equal(args.length,0);assert(target.active(),"Drill requer destino isolado da homologacao");await drill(source("homologation"));return;}
 if(mode==="drill-ci"){assert.equal(args.length,2);await drill(source("ci",args[0],args[1]));return;}
 if(mode==="keygen"){assert.equal(args.length,1);const dest=external(args[0]),key=crypto.randomBytes(32);try{fs.writeFileSync(dest,key.toString("hex")+"\n",{flag:"wx",mode:0o600});console.log("PASS | Chave criada sem sobrescrita; custodie fora da pasta de backups");}finally{key.fill(0);}return;}
 assert(["backup","verify","restore-test","status"].includes(mode)&&args.length===2,"Use model | keygen <keyfile> | backup <folder> <keyfile> | verify <archive> <keyfile> | restore-test <archive> <keyfile> | status <folder> <keyfile>");
 assert(!target.active(),"Operacao manual recusada dentro da homologacao");
 const location=external(args[0]),{file:keyPath,key}=keyfile(args[1]);
 try{
  if(mode==="backup"||mode==="status"){assert(fs.statSync(location).isDirectory());separate(location,keyPath);}else{assert(fs.statSync(location).isFile());separate(path.dirname(location),keyPath);}
  if(mode==="backup"){
   const file=path.join(location,"WJ-BANK-"+new Date().toISOString().replace(/[:.]/g,"-")+"-"+crypto.randomBytes(8).toString("hex")+".wjdr");
   const lock=path.join(location,".wjbank-backup.lock");const fd=fs.openSync(lock,"wx",0o600);
   try{fs.writeFileSync(fd,String(process.pid));const r=await makeBackup(source("main"),key,file);console.log("PASS | Backup cifrado e autenticado em "+file);report({mode,result:"PASS",backupId:r.meta.backupId,createdAt:r.meta.createdAt,archiveBytes:r.bytes,backupMs:r.backupMs});}finally{fs.closeSync(fd);fs.unlinkSync(lock);}
  }else if(mode==="verify"){
   const r=await archive.open(location,key);console.log("PASS | Integridade e autenticidade; ponto "+r.meta.createdAt);report({mode,result:"PASS",backupId:r.meta.backupId,createdAt:r.meta.createdAt,archiveBytes:r.bytes});
  }else if(mode==="restore-test"){
   const image=inspect("postgres:17").Id;const r=await restore(location,key,image);console.log("PASS | Restauracao validada no banco descartavel; RTO medido "+r.rtoMs+" ms");report({mode,result:"PASS",...r});
  }else{
   const names=fs.readdirSync(location).filter(x=>/^WJ-BANK-.*\.wjdr$/.test(x));assert(names.length>0&&names.length<=100,"Inventario vazio ou acima de 100 arquivos; revise retencao");
   let latest=0;for(const name of names){const p=path.join(location,name);assert(fs.lstatSync(p).isFile());const r=await archive.open(p,key);assert.equal(r.meta.source,"main");latest=Math.max(latest,Date.parse(r.meta.createdAt));}
   const age=Date.now()-latest;assert(age>=0&&age<=RPO_MS,"Backup mais recente fora do objetivo de 24h");console.log("PASS | "+names.length+" backups autenticados; idade do mais recente "+age+" ms");report({mode,result:"PASS",backupCount:names.length,latestAgeMs:age,rpoBudgetMs:RPO_MS});
  }
 }finally{key.fill(0);}
}
main().catch(e=>{console.error("STOP | "+String(e.message||"Falha").replace(/[\r\n]+/g," ").slice(0,400));process.exitCode=1;});
