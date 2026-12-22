# WJ BANK | 04.07 — preparação cloud (simulação)
 
Nenhum recurso remoto foi provisionado por esta fase. Nenhum dado local é enviado.
A release pública depende de homologação separada em ambiente de teste.
 
## Topologia aprovada
 
Browser HTTPS → Vercel (Next.js, BFF mesma origem) → HTTPS Render (Spring Boot Java 25) → TLS verify-full Supabase (PostgreSQL, schema bank).
 
- Vercel: raiz apps/web; deploy somente após homologação. Uma origem canônica HTTPS por ambiente; previews desabilitados para acesso bancário, a menos que configurados com ambiente/banco próprios. O frontend não utiliza a Data API, Supabase Auth, chaves anon/service_role, nem JDBC.
- Render: serviço Docker, contexto services/banking-core, Dockerfile existente, Docker Command **cloud**, health path /actuator/health, uma instância inicial. O container continua sem root. Definir WJBANK_PATCH_EPOCH como identificador não secreto de build (renovar a cada candidato). Não colocar credenciais na imagem nem em argumentos de build. Configurar somente as credenciais de runtime como secrets no painel. Verificar limites de RAM e cold start.
- Supabase: novo projeto exclusivamente de simulação, PostgreSQL 17 confirmado, região próxima à do Render; manter schema bank fora da Data API e preferir desabilitar a Data API. Não usar projeto pessoal ou de produção. Obter CA pelo painel oficial. Não reaproveitar o administrador ou service_role como runtime.
- Não há integração bancária real, pagamento real ou dinheiro real. Manter avisos e dados fictícios; não solicitar documentos reais.
 
## Variáveis exigidas (valores nunca no Git)
 
| Serviço | Nome | Valor esperado |
|---|---|---|
| Vercel | WJBANK_CLOUD_MODE | 1 |
| Vercel | WJBANK_WEB_ORIGIN | origem HTTPS canônica, sem barra final |
| Vercel | WJBANK_CORE_ORIGIN | https://<nome>.onrender.com, sem barra final |
| Vercel / Render | WJBANK_SERVICE_TOKEN | mesmo segredo aleatório de 32 bytes em hexadecimal minúsculo |
| Render | WJBANK_CLOUD_HOST | <nome>.onrender.com (sem https://) |
| Render | WJBANK_DB_JDBC_URL | URL JDBC TLS estrita abaixo |
| Render | WJBANK_DB_APP_USER | wjbank_app (direto) ou wjbank_app.<ref> (pooler) |
| Render | WJBANK_DB_APP_PASSWORD | senha aleatória exclusiva, 32+ caracteres |
| Render | PORT | fornecida pela plataforma; default 10000 |
| Render | Secret File | /etc/secrets/supabase-ca.crt (CA do projeto; não credencial) |
| Processo separado e temporário de migração | WJBANK_DB_JDBC_URL, WJBANK_DB_MIGRATOR_USER, WJBANK_DB_MIGRATOR_PASSWORD | endpoint TLS, role wjbank_migrator ou wjbank_migrator.<ref>, senha exclusiva |
 
JDBC direto (IPv6 se suportado):
`jdbc:postgresql://db.<project-ref>.supabase.co:5432/postgres?sslmode=verify-full&sslrootcert=/etc/secrets/supabase-ca.crt`
 
JDBC pooler **session** (porta 5432, host exato fornecido pelo projeto):
`jdbc:postgresql://<pooler-host>.pooler.supabase.com:5432/postgres?sslmode=verify-full&sslrootcert=/etc/secrets/supabase-ca.crt`
 
Confirmar conectividade e login com role customizada. Pooler transaction/6543, sslmode=require, IP literal e URL com credenciais são recusados. Nenhuma role de migração no serviço permanente. Não usar prefixo NEXT_PUBLIC_ para segredo.
 
## Sequência operacional (não executar antes de aprovar o destino)
 
1. Homologar localmente o candidato, com modelo e bateria full/devops. Manter R4 e recuperação cifrada disponíveis.
2. Criar projeto Supabase dedicado, verificar versão e privilégios gerenciados. Revisar o script supabase-bootstrap.sql com o administrador; não alterar ACLs globais de serviços gerenciados sem validação. Se faltar isolamento de TEMP, CREATE, herança de roles ou Data API, **parar**.
3. Provisionar roles com senhas distintas por prompt psql; executar o container migrator a partir de ambiente temporário confiável com CA montada e somente credencial da migração. Usar a MESMA imagem candidata do core, comando migrate-cloud, sem passar senha em argumentos ou salvar em histórico. Validar V1–V18, privilégios e acesso do app. Não executar Flyway no runtime. Não usar restore de banco local como atalho.
4. Publicar o core em Render como serviço de teste com Docker Command cloud. Antes de publicar web, testar health limitado, acesso direto à API bloqueado, porta e TLS, ausência de credenciais de migração e logs sem segredos. Testar CA errada e credencial incorreta fora do serviço ativo.
5. Criar projeto Vercel com raiz apps/web e variáveis protegidas do ambiente alvo. Validar origem exata e cookies Secure/HttpOnly/SameSite, CSP, CSRF, login demo e cadastrado, isolamento, revogação de sessão, concorrência e operações de centavos com dois clientes fictícios. Não reaproveitar o relatório de carga local como prova online.
6. Somente liberar o link ao público após smoke completo, restore remoto separado, scan da imagem efetivamente implantada, avaliação de abusos/cotas e checagem visual em desktop/celular. Falha → suspender divulgação; rollback do código e migração compatível via procedimento aprovado, nunca Flyway clean.
 
## Limites do ambiente gratuito
 
Render gratuito pode dormir após inatividade, demorar a acordar, reiniciar sessões em memória ou não comportar a JVM no limite de RAM. Os registros no Supabase persistem; sessões podem exigir novo login. O BFF mantém limites de tempo, não repete mutações automaticamente. Sem promessas de disponibilidade, SLA, desempenho remoto, PITR, HA ou custo zero permanente. Prometheus privado local permanece disponível no ambiente de homologação; métricas do core cloud não são publicadas na internet. Produção financeira real não está no escopo.

O launcher cloud valida a role efetiva e rejeita privilégios de tabela, TEMP/CREATE e associação a outras roles antes de iniciar o Spring. Projetos gerenciados podem exigir revisão administrativa específica; essa barreira não deve ser relaxada para fazer um deploy passar.
