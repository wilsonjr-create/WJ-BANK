"use strict";
const homTarget=require("./wjbank-homologation-target.cjs");

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const infra = path.join(root, "infra");
const envPath = path.join(infra, ".env");
const keys = ["WJBANK_ADMIN_PASSWORD","WJBANK_MIGRATOR_PASSWORD","WJBANK_APP_PASSWORD"];
const compose = ["compose","--project-name","wjbank-local","--env-file",envPath,"-f",path.join(infra,"compose.yml")];

function readLocalConfig() {
  if (!fs.existsSync(envPath)) throw Error("Configuracao ausente. Execute configure.");
  const lines = fs.readFileSync(envPath,"utf8").split(/\r?\n/).filter(line=>line.trim() && !line.startsWith("#"));
  const values = {};
  for (const line of lines) {
    const match = line.match(/^([A-Z_]+)=([0-9a-f]{64})$/);
    if (!match || !keys.includes(match[1]) || Object.hasOwn(values,match[1])) throw Error("Arquivo de configuracao inesperado. Nenhuma credencial foi alterada.");
    values[match[1]] = match[2];
  }
  if (keys.some(key=>!values[key]) || new Set(Object.values(values)).size !== 3) throw Error("Credenciais locais invalidas ou repetidas. Nenhuma credencial foi alterada.");
  return values;
}
function configure() {
  fs.mkdirSync(infra,{recursive:true});
  if (fs.existsSync(envPath)) { readLocalConfig(); console.log("PASS | Configuracao local ja existente, preservada."); return; }
  fs.writeFileSync(envPath, keys.map(key=>key+"="+crypto.randomBytes(32).toString("hex")).join("\n")+"\n", {flag:"wx",mode:0o600});
  readLocalConfig();
  console.log("PASS | Tres credenciais locais distintas geradas. Valores nao exibidos.");
}
function run(command,args,options={}) {
  const result=spawnSync(command,args,{cwd:root,stdio:"inherit",...options});
  if(result.error)throw Error("Falha ao iniciar "+command+": "+result.error.message);
  if(result.status!==0)throw Error(command+" encerrou com codigo "+result.status);
}
function dc(args) { const values=readLocalConfig(); run("docker",[...compose,...args],{env:{...process.env,...values}}); }
function maven(goal,monitoring=false) {
  const values=readLocalConfig();
  const env={...process.env,SPRING_PROFILES_ACTIVE:monitoring?"local,monitoring":"local",WJBANK_APP_PASSWORD:values.WJBANK_APP_PASSWORD,WJBANK_MIGRATOR_PASSWORD:values.WJBANK_MIGRATOR_PASSWORD};
  if(monitoring&&!/^[a-f0-9]{64}$/.test(env.WJBANK_MONITORING_TOKEN||""))throw Error("Use wjbank-monitoring.cjs backend");
  const cwd=path.join(root,"services","banking-core");
  const cmd=process.platform==="win32"?"cmd.exe":"mvn";
  const args=process.platform==="win32"?["/d","/s","/c","mvn.cmd "+goal]:[goal];
  run(cmd,args,{cwd,env});
}
function psql(role,sql) {
  if(homTarget.active())return homTarget.raw(role,sql);
  const allowed = {
    app: 'export PGPASSWORD="$WJBANK_APP_PASSWORD"; exec psql -X -w -h 127.0.0.1 -U wjbank_app -d wjbank -qAt -v ON_ERROR_STOP=1',
    migrator: 'export PGPASSWORD="$WJBANK_MIGRATOR_PASSWORD"; exec psql -X -w -h 127.0.0.1 -U wjbank_migrator -d wjbank -qAt -v ON_ERROR_STOP=1'
  };
  if (!Object.hasOwn(allowed,role)) throw Error("Invalid verification role");
  const result=spawnSync("docker",[...compose,"exec","-T","postgres","sh","-c",allowed[role]],{cwd:root,env:{...process.env,...readLocalConfig()},input:sql,encoding:"utf8",maxBuffer:1024*1024});
  if(result.error)throw Error("Falha ao executar verificacao PostgreSQL: "+result.error.message);
  return result;
}
function expect(role,sql,expected,label) {
  const result=psql(role,sql);
  if(result.status!==0||result.stdout.trim()!==expected) throw Error(label+" falhou: "+(result.stderr||result.stdout||"sem resultado").trim());
  console.log("PASS | "+label);
}
function reject(role,sql,marker,label) {
  const result=psql(role,sql);
  if(result.status===0||!result.stderr.includes(marker)) throw Error(label+" nao retornou a restricao esperada: "+(result.stderr||result.stdout||"sem resultado").trim());
  console.log("PASS | "+label);
}
function fixture() {
  const [a,b,account,customer,funding,other,entry,p1,p2]=Array.from({length:9},()=>crypto.randomUUID());
  const q=id=>"'"+id+"'";
  const setup=`BEGIN;
INSERT INTO bank.banking_scope(id,kind,expires_at) VALUES (${q(a)},'DEMO',now()+interval '30 minutes'),(${q(b)},'DEMO',now()+interval '30 minutes');
INSERT INTO bank.bank_account(id,scope_id,public_ref) VALUES (${q(account)},${q(a)},'WJ-SIM-${account.toUpperCase()}');
INSERT INTO bank.ledger_account(id,scope_id,bank_account_id,kind) VALUES (${q(customer)},${q(a)},${q(account)},'CUSTOMER_LIABILITY'),(${q(funding)},${q(a)},NULL,'FUNDING_CLEARING'),(${q(other)},${q(b)},NULL,'FUNDING_CLEARING');
INSERT INTO bank.journal_entry(id,scope_id,operation_key,operation_type) VALUES (${q(entry)},${q(a)},'test-${entry}','OPENING_FUNDING');
`;
  const postings=(amount,secondAccount=customer)=>`INSERT INTO bank.journal_posting(id,scope_id,journal_entry_id,ledger_account_id,side,amount_minor) VALUES
(${q(p1)},${q(a)},${q(entry)},${q(funding)},'DEBIT',1250),(${q(p2)},${q(a)},${q(entry)},${q(secondAccount)},'CREDIT',${amount});\n`;
  const extraPosting=()=>`INSERT INTO bank.journal_posting(id,scope_id,journal_entry_id,ledger_account_id,side,amount_minor)
VALUES (${q(crypto.randomUUID())},${q(a)},${q(entry)},${q(funding)},'DEBIT',1);
`;
  return {setup,postings,extraPosting,entry,other};
}
async function verify() {
  if(homTarget.active())homTarget.verify();else readLocalConfig();
  const health=await fetch("http://127.0.0.1:8088/actuator/health",{signal:AbortSignal.timeout(5000)});
  if(!health.ok||(await health.json()).status!=="UP")throw Error("Backend indisponivel. Inicie backend em outro terminal.");
  console.log("PASS | Actuator UP");
  expect("migrator","SELECT count(*) FROM bank.flyway_schema_history WHERE version IN ('1','2','3') AND success;\n","3","Flyway V1/V2/V3 aplicadas");
  expect("app","SELECT current_user, (SELECT rolsuper FROM pg_roles WHERE rolname=current_user), has_table_privilege(current_user,'bank.journal_entry','INSERT'), has_table_privilege(current_user,'bank.bank_account','SELECT');\n","wjbank_app|f|f|f","Runtime sem superuser e sem acesso financeiro");
  const counts="SELECT (SELECT count(*) FROM bank.banking_scope),(SELECT count(*) FROM bank.bank_account),(SELECT count(*) FROM bank.ledger_account),(SELECT count(*) FROM bank.journal_entry),(SELECT count(*) FROM bank.journal_posting);\n";
  const initial=psql("migrator",counts);
  if(initial.status!==0)throw Error("Falha ao obter contagem inicial.");
  let f=fixture();
  expect("migrator",f.setup+f.postings(1250)+"SET CONSTRAINTS ALL IMMEDIATE; SELECT 'balanced'; ROLLBACK;\n","balanced","Lancamento equilibrado aceito (rollback)");
  f=fixture();
  reject("migrator",f.setup+f.postings(1200)+"SET CONSTRAINTS ALL IMMEDIATE; ROLLBACK;\n","WJBANK_LEDGER_UNBALANCED","Lancamento desequilibrado rejeitado");
  f=fixture();
  reject("migrator",f.setup+"SET CONSTRAINTS ALL IMMEDIATE; ROLLBACK;\n","WJBANK_LEDGER_UNBALANCED","Journal sem postings rejeitado");
  f=fixture();
  reject("migrator",f.setup+f.postings(1250)+"SET CONSTRAINTS ALL IMMEDIATE;\n"+f.extraPosting()+"ROLLBACK;\n","WJBANK_LEDGER_UNBALANCED","Posting adicional apos validacao imediata rejeitado");
  f=fixture();
  reject("migrator",f.setup+f.postings(1250)+"SET CONSTRAINTS bank.journal_must_balance IMMEDIATE;\n"+f.extraPosting()+"SET CONSTRAINTS ALL IMMEDIATE; ROLLBACK;\n","WJBANK_LEDGER_UNBALANCED","Posting adicional apos validar somente journal rejeitado");
  f=fixture();
  reject("migrator",f.setup+f.postings(1250,f.other)+"SET CONSTRAINTS ALL IMMEDIATE; ROLLBACK;\n","posting_ledger_fk","Lancamento cruzado entre escopos rejeitado");
  f=fixture();
  reject("migrator",f.setup+f.postings(1250)+"UPDATE bank.journal_entry SET operation_key='changed' WHERE id='"+f.entry+"'; ROLLBACK;\n","WJBANK_LEDGER_IMMUTABLE","Alteracao de journal rejeitada");
  expect("migrator",counts,initial.stdout.trim(),"Nenhum dado de teste persistido");
}
async function main(){
  const action=process.argv[2]||"";
  switch(action){
    case "configure": configure(); break;
    case "up": dc(["up","-d","--wait","--wait-timeout","120"]); console.log("PASS | PostgreSQL local iniciado."); break;
    case "status": dc(["ps"]); dc(["exec","-T","postgres","pg_isready","-h","127.0.0.1","-U","wjbank_admin","-d","wjbank"]); break;
    case "test": maven("test"); break;
    case "backend": maven("spring-boot:run"); break;
    case "backend-monitoring": maven("spring-boot:run",true); break;
    case "verify": await verify(); break;
    case "down": dc(["down"]); console.log("PASS | Containers parados, volume preservado."); break;
    default: throw Error("Use configure | up | status | test | backend | verify | down");
  }
}
main().catch(error=>{console.error("STOP | "+error.message);process.exitCode=1;});
