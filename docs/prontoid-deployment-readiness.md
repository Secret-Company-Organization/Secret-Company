# ProntoID (#28/#29) — revisão de prontidão para implantação (não aplicado)

Revisão feita a pedido de Max em 27/12/2026. **Nada foi alterado em produção nesta revisão** —
migration não aplicada, nenhum flag/credencial/serviço configurado. Aguarda autorização própria e
específica para a implantação em si.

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
- **Achado ainda aberto, nunca corrigido**: `sc_create_prontoid_session(text)` tem
  `grant execute ... to authenticated` — qualquer usuário autenticado pode chamá-la diretamente
  (sem passar pelo `apps/api`), o que ainda reserva uma vaga de cota (mesmo não podendo alterar o
  limite). Isso foi sinalizado no review da PR #33 como algo a restringir **antes de qualquer
  ativação pública**, e segue sem correção. Se Max autorizar a implantação, recomenda-se uma
  migration focal adicional para isso antes de ligar o flag — não incluída nesta revisão, que é só
  leitura.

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

## 5. O que "implantar" exigiria, quando Max autorizar especificamente
1. Corrigir o achado aberto da seção 2 (restringir a reserva direta de cota) numa migration focal.
2. Aplicar `20261223150000_prontoid_verification.sql` (+ a correção acima) em produção.
3. Max obter e configurar no Railway as credenciais sandbox reais da ProntoID (`PRONTOID_AGE_*`,
   `PRONTOID_KYC_*`) e `PRONTOID_FEATURE_ENABLED=true`.
4. Confirmar com a ProntoID o esquema de assinatura do webhook KYC e só então
   `PRONTOID_KYC_SIGNATURE_CONFIRMED=true`.
5. Definir `PRONTOID_TRIAL_EXPIRES_AT` (início real do trial de 14 dias) e o cap de KYC desejado.
6. Redeploy do Node; validação ponta-a-ponta com conta de teste autenticada antes de qualquer uso
   real.
7. Decisão separada, ainda não tomada: se/como ligar o resultado do ProntoID a
   `verified()`/`advertiserEligible()`.

**Nenhum destes passos foi executado.** Esta revisão é só leitura e preparação documental.
