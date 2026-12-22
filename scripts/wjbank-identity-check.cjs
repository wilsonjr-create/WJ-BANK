"use strict";
const homTarget=require("./wjbank-homologation-target.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const base = "http://127.0.0.1:8088";
const sessionName = "WJBANK_SESSION";
const created = new Set();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const log = label => console.log("PASS | " + label);

class Client {
  constructor() { this.cookie = ""; this.lastCookie = ""; }
  async request(method, route, headers = {}) {
    const response = await fetch(base + route, {
      method, redirect: "manual", signal: AbortSignal.timeout(10000),
      headers: { ...headers, ...(this.cookie ? { Cookie: this.cookie } : {}) }
    });
    for (const line of response.headers.getSetCookie()) {
      if (!line.startsWith(sessionName + "=")) continue;
      this.lastCookie = line;
      this.cookie = /(?:^|;)\s*Max-Age=0(?:;|$)/i.test(line) ? "" : line.split(";")[0];
    }
    return response;
  }
  async csrf() {
    const response = await this.request("GET", "/api/v1/auth/csrf");
    assert.equal(response.status, 200, "CSRF endpoint");
    assert.match(response.headers.get("cache-control") || "", /no-store/);
    const body = await response.json();
    assert.equal(body.headerName, "X-CSRF-TOKEN");
    assert(body.token && this.cookie);
    return { [body.headerName]: body.token };
  }
  async open() {
    const csrf = await this.csrf();
    const before = this.cookie;
    const response = await this.request("POST", "/api/v1/auth/demo", csrf);
    assert([200, 201].includes(response.status), "demo response " + response.status);
    const body = await response.json();
    assert(uuid.test(body.scopeId), "scope identifier");
    if (response.status === 201) created.add(body.scopeId);
    assert.equal(body.kind, "DEMO");
    assert(new Date(body.expiresAt).getTime() > Date.now());
    if (response.status === 201) {
      assert.notEqual(this.cookie, before, "session fixation protection");
      assert.match(this.lastCookie, /;\s*HttpOnly(?:;|$)/i);
      assert.match(this.lastCookie, /;\s*SameSite=Strict(?:;|$)/i);
    }
    return { ...body, status: response.status };
  }
}

// Only remove scopes created and returned by THIS local test invocation.
// No financial entries or other demo scopes are deleted.
function cleanup() {
  if (!created.size) return;
  const ids = [...created];
  assert(ids.every(id=>uuid.test(id)));
  const sql = `DELETE FROM bank.banking_scope
WHERE kind='DEMO' AND id IN (${ids.map(id=>"'"+id+"'::uuid").join(",")})
AND NOT EXISTS (SELECT 1 FROM bank.bank_account a WHERE a.scope_id=bank.banking_scope.id)
AND NOT EXISTS (SELECT 1 FROM bank.ledger_account a WHERE a.scope_id=bank.banking_scope.id)
AND NOT EXISTS (SELECT 1 FROM bank.journal_entry j WHERE j.scope_id=bank.banking_scope.id);
SELECT count(*) FROM bank.banking_scope WHERE id IN (${ids.map(id=>"'"+id+"'::uuid").join(",")});
`;
  const r = homTarget.active()?homTarget.raw("migrator",sql):(()=>{
  const envPath = path.join(root, "infra", ".env");
  const values = Object.fromEntries(fs.readFileSync(envPath,"utf8").split(/\r?\n/)
    .filter(line=>/^[A-Z_]+=[0-9a-f]{64}$/.test(line)).map(line=>line.split("=")));
    return spawnSync("docker", [
    "compose","--project-name","wjbank-local","--env-file",envPath,"-f",path.join(root,"infra","compose.yml"),
    "exec","-T","postgres","sh","-c",
    'export PGPASSWORD="$WJBANK_MIGRATOR_PASSWORD"; exec psql -X -w -h 127.0.0.1 -U wjbank_migrator -d wjbank -qAt -v ON_ERROR_STOP=1'
  ], {cwd:root, env:{...process.env,...values}, input:sql, encoding:"utf8", timeout:15000});
  })();
  assert.equal(r.status,0,"test scope cleanup failed");
  assert.equal(r.stdout.trim(),"0","test scope remains; existing financial records were not removed");
  log("Escopos criados pelo teste removidos, sem tocar em contas ou journals");
}

async function main() {
  const a = new Client();
  const b = new Client();
  try {
    assert.equal((await a.request("GET","/api/v1/auth/session")).status,401);
    log("Sessao ausente rejeitada");
    assert.equal((await a.request("POST","/api/v1/auth/demo")).status,403);
    log("POST sem CSRF rejeitado");
    const one = await a.open();
    assert.equal(one.status,201);
    log("Demo A criada com cookie HttpOnly, SameSite Strict e rotacao de sessao");
    const again=await a.open();
    assert.equal(again.status,200);
    assert.equal(one.scopeId,again.scopeId);
    log("Reabertura da mesma sessao nao duplica escopo");
    const two=await b.open();
    assert.equal(two.status,201);
    assert.notEqual(one.scopeId,two.scopeId);
    log("Demo B possui escopo independente");
    for(const [client,expected] of [[a,one],[b,two]]) {
      const response=await client.request("GET","/api/v1/auth/session");
      assert.equal(response.status,200);
      assert.equal((await response.json()).scopeId,expected.scopeId);
    }
    log("Sessao autenticada resolve somente seu proprio escopo");
    assert.equal((await a.request("POST","/api/v1/auth/logout")).status,403);
    log("Logout sem CSRF rejeitado");
    const csrf=await a.csrf();
    assert.equal((await a.request("POST","/api/v1/auth/logout",csrf)).status,204);
    assert.equal((await a.request("GET","/api/v1/auth/session")).status,401);
    assert.equal((await b.request("GET","/api/v1/auth/session")).status,200);
    log("Logout A invalida apenas sua sessao");
    assert.equal((await b.request("GET","/api/v1/accounts")).status,403);
    log("Endpoint financeiro nao autorizado permanece bloqueado");
    const csrfB=await b.csrf();
    assert.equal((await b.request("POST","/api/v1/auth/logout",csrfB)).status,204);
  } finally { cleanup(); }
}
main().catch(error => { console.error("STOP | "+error.message); process.exitCode=1; });
