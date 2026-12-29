# ProntoID (#28/#29) — revisão de prontidão para implantação (não aplicado, não contratado)

Revisão feita a pedido de Max em 27/12/2026, **atualizada no mesmo dia** após Max confirmar
expressamente que **o serviço ainda não foi contratado**. Nada foi alterado em produção —
migration não aplicada, nenhum flag/credencial/serviço configurado, nenhuma contratação ou custo
gerado. A única mudança real desta rodada é uma correção de segurança no **código preparado**
(abaixo), testada em container isolado — nunca em produção.

## 1. Estado atual confirmado
- Migration `supabase/migrations/20261223150000_prontoid_verification.sql` **não aplicada** em
  produção — `sc_prontoid_verifications`/`sc_prontoid_quota_config` não existem no banco
  (confirmado por consulta direta em 27/12). Isso significa que, mesmo que alguma variável de
  ambiente estivesse incorretamente ligada, a integração não funcionaria — as tabelas que o código
  depende não existem.
- Código já integrado em `dev/v2-experiencia` desde PRs #30/#31/#32/#33 (22/12–24/12), sempre com
  `PRONTOID_FEATURE_ENABLED=false` por padrão. `apps/api/server.js` só liga a integração se
  **ambos** `PRONTOID_FEATURE_ENABLED=true` **e** `PRONTOID_SANDBOX=true`; se o sandbox estiver
  ligado com uma chave KYC que pareça de produção (`pk_live_`/`sk_live_`), o servidor recusa subir
  — não existe caminho de código para modo "ao vivo" nesta entrega.
- Em 24/12, Max pausou explicitamente o início do trial de 14 dias e proibiu configurar
  credenciais/flags/billing ou aplicar a migration "até nova ordem" (`memory/PROJECT_MEMORY.md`).
  Esta revisão não altera essa pausa — apenas prepara o terreno para quando Max autorizar.

## 2. Compatibilidade
- Rotas já previstas no contrato de frontend (`docs/v30-integration-contract.md`):
  `POST /v1/verification/prontoid/{age,kyc}/session`, `GET /v1/verification/prontoid/status`,
  webhooks `age/webhook` e `kyc/webhook`. Nunca testadas ponta-a-ponta com o frontend real
  publicado (nem Claude nem Codex o fizeram — ambos registraram isso como pendência).
- RPCs (`sc_create_prontoid_session`, `sc_my_prontoid_status`, `sc_admin_prontoid_status`) já
  revisadas em 3 rodadas de correção focal (PR #30→#33): contexto JWT por requisição corrigido,
  liveness/limite 18+ corrigido, verificação KYC obrigatória corrigida, condição de corrida na
  sessão pendente corrigida (índice único parcial), cota mensal com reserva atômica corrigida
  (trava de linha), HMAC em bytes crus corrigido.
- **Achado corrigido nesta rodada (27/12/2026)**: `sc_create_prontoid_session(text)` tinha
  `grant execute ... to authenticated` e rodava como o próprio chamador (`auth.uid()`) — qualquer
  usuário autenticado podia chamá-la diretamente, fora do `apps/api`, reservando uma vaga de cota
  (sem poder alterar o limite) sem nunca concluir uma verificação real; em loop, isso esgotava
  sozinho toda a cota mensal da plataforma. Sinalizado desde a PR #33, nunca corrigido até agora.
  **Correção aplicada ao arquivo da migration (ainda não aplicada a nenhum banco)**: a função passou
  a exigir `auth.role() = 'service_role'` (claim do JWT que só a service role key produz; nenhum
  usuário comum consegue forjá-la) e recebe `p_user_id` explícito em vez de `auth.uid()`. Grant
  trocado de `authenticated` para `service_role`. `apps/api/server.js` ajustado para chamar a RPC
  pelo client de service role (`db.rpc(...)`), passando o `user.id` já resolvido por `userFrom(req)`
  — nenhuma mudança de contrato HTTP para o frontend. Testado em container Postgres 17 isolado: 7
  cenários (chamada direta autenticada rejeitada 42501; chamada via service role cria sessão;
  sessão duplicada pendente rejeitada 55000; KYC com cota fechada rejeitada 55001; `p_user_id` nulo
  rejeitado 22023; `sc_my_prontoid_status` — não alterada, intocada — segue funcionando; contagens
  finais batem). `node --check apps/api/server.js` OK.

## 3. Segurança
- Webhook de idade: assinatura HMAC verificada contra `PRONTOID_AGE_WEBHOOK_SECRET` (esquema
  documentado pelo provedor).
- Webhook de KYC: **endpoint recusa toda chamada enquanto `PRONTOID_KYC_SIGNATURE_CONFIRMED` não
  for `"true"`**, porque a ProntoID não documenta o esquema de assinatura do KYC. Confirmar esse
  esquema diretamente com o provedor é prioridade antes de qualquer ativação de KYC — não é algo
  que este agente possa resolver sozinho (depende de contato externo com a ProntoID).
- Nenhum dado sensível (imagem de documento, template biométrico, payload bruto do provedor) é
  armazenado — só booleanos, idade estimada e campos de correlação (comentário da própria tabela).
- Cap mensal fail-closed: nenhuma linha de configuração para um `kind` ⇒ cota = 0 (fechado), nunca
  "sem limite".
- `verified()`/`advertiserEligible()` em `apps/api/server.js` (os gates reais de elegibilidade)
  **não leem `sc_prontoid_verifications`** — essa integração, mesmo ativada, não mudaria sozinha
  quem pode anunciar ou transmitir; ligar os resultados do ProntoID a esses gates seria uma decisão
  de integração separada, ainda não tomada.

## 4. Custos
- Nenhum caminho de código permite chamada "ao vivo"/faturada enquanto `PRONTOID_SANDBOX=true`
  (único modo suportado nesta entrega) — o servidor recusa subir com chave KYC de produção.
- Idade: limite gratuito documentado de 100 verificações/mês, plataforma inteira (não por
  usuário); ao atingir o limite, novas sessões são recusadas (503) — nunca cobrança automática por
  excedente.
- KYC: sem tier gratuito documentado pela ProntoID; cap default = 0 (fechado — toda sessão é
  recusada) até Max definir um valor explícito. Nenhuma sobra automática paga.
- **Dependência externa, fora do controle deste agente**: para sequer testar o sandbox, Max precisa
  obter credenciais de teste (`pk_test_`/`sk_test_`) diretamente com a ProntoID — nenhuma
  ferramenta aqui cria ou simula essas chaves.
- Condições comerciais (franquia, cancelamento, cobrança após o trial) não confirmadas com a
  ProntoID — pendência comercial/jurídica de Max, não técnica.

## 5. Procedimento de ativação — só depois da contratação com a ProntoID

Pré-requisito de Max, fora do alcance de qualquer agente: **contratar o serviço com a ProntoID**
(conta comercial, condições de franquia/cancelamento/cobrança após o trial, confirmadas por
contrato). Nenhum dos passos abaixo pode começar antes disso.

### 5.1 O que confirmar/obter diretamente com a ProntoID (depende só do fornecedor)
1. Credenciais de sandbox reais (`pk_test_`/`sk_test_`) para idade e para KYC.
2. Esquema de assinatura do webhook de KYC (o de idade já é documentado pelo fornecedor;
   `apps/api/server.js` recusa todo webhook de KYC até isso ser confirmado e
   `PRONTOID_KYC_SIGNATURE_CONFIRMED=true` ser definido).
3. Confirmar se `verification_url` realmente vem na resposta da sessão de idade (a documentação da
   ProntoID é inconsistente sobre isso — o código tem um fallback construído a partir do padrão de
   redirect documentado, nunca confirmado contra uma resposta real de sandbox).
4. Confirmar o `platform_id` da integração, se a ProntoID atribuir um (opcional,
   `PRONTOID_AGE_PLATFORM_ID` — sem ele, essa checagem cruzada é só pulada, não é vulnerabilidade).
5. Condições comerciais por escrito: franquia gratuita real (hoje documentada como 100
   verificações de idade/mês, KYC sem tier gratuito), o que acontece ao fim do trial de 14 dias, e
   como cancelar sem renovação automática.

### 5.2 Sequência técnica, só depois de 5.1 resolvido e Max autorizar especificamente
1. Aplicar `20261223150000_prontoid_verification.sql` (já com a correção de segurança desta
   rodada) em produção.
2. Configurar no Railway (nunca neste chat/commit): `PRONTOID_FEATURE_ENABLED=true`,
   `PRONTOID_SANDBOX=true`, as credenciais reais de sandbox (idade e KYC), `PRONTOID_AGE_PLATFORM_ID`
   se houver, `PRONTOID_KYC_SIGNATURE_CONFIRMED=true` (só após 5.1.2), `PRONTOID_TRIAL_EXPIRES_AT`
   (início real do trial de 14 dias) e o cap de KYC desejado (`PRONTOID_KYC_MONTHLY_CAP`).
3. Redeploy do Node.
4. Validação ponta-a-ponta com uma conta de teste autenticada real (sessão de idade e de KYC,
   webhook de cada uma, status) antes de qualquer uso por usuário real.
5. Decisão separada, ainda não tomada: se/como ligar o resultado do ProntoID a
   `verified()`/`advertiserEligible()` em `apps/api/server.js` — hoje a integração, mesmo ativa, não
   muda sozinha quem pode anunciar ou transmitir.

**Nenhum passo desta seção foi executado.** O único código que mudou nesta rodada foi a correção de
segurança da seção 2, preparada e testada isoladamente, não aplicada a nenhum banco.
