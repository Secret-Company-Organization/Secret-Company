# Consolidação financeira e preparação final para produção (#66, Ordem 15)

> Em cima de `docs/v30-financial-integration-contract.md` (Ordens 11-14) e
> `docs/v31-payment-provider-architecture.md` (arquitetura multiprovedor) — leia os três juntos.
> Esta ordem não repete nada do que já estava testado e documentado; só adiciona o que faltava.
>
> **Atualização (Ordem 17):** `docs/v33-financial-closure-and-codex-contract.md` fecha as
> pendências técnicas apontadas pelo Codex na Ordem 16 (42702 na conciliação por provedor,
> privilégio da cobrança por minuto, provedor secundário, checkout do assinante, métodos de
> pagamento, repasse self-service do acompanhante, tarifa/comissão de transmissão privada,
> `clawed_back_cents` e isolamento do simulador) e traz o contrato atualizado para o Codex.

## 1-2. Confirmação do conflito de migration e da estrutura de produção

Reconfirmado por introspecção somente-leitura do projeto Supabase real (`list_migrations`), sem
nenhuma escrita: **nenhuma mudança** desde a Ordem 14 — nenhuma migration financeira está aplicada
em produção, e a última migration de planos aplicada continua sendo `plan_tier_quota_infrastructure`
(versão `20261227142554`, conteúdo de dois tiers). Nenhum apontamento novo do Codex na issue #66
desde o comentário já respondido na Ordem 14. O conflito reportado continua resolvido; nada a
corrigir de novo.

A cadeia completa de **10 migrations financeiras** (as 9 já existentes + a nova
`20261231120000_financial_consolidation_and_production_readiness.sql`) foi reaplicada do zero em
container `postgres:17` descartável, incluindo o cenário de dado pré-existente da Ordem 14 (linha
`premium` simulando produção, inserida **antes** da migration de expansão) — preservada
corretamente até o fim da cadeia. Ver §5 para a evidência completa.

## 3. Consolidação do gerenciamento multiprovedor

Três RPCs novas em `20261231120000_financial_consolidation_and_production_readiness.sql`,
complementando as da Ordem 14 (seleção via `sc_admin_set_default_payment_provider`, já existente):

| RPC | Função |
|---|---|
| `sc_admin_set_payment_provider_lifecycle(id, lifecycle, reason)` | **Suspensão** real de um provedor individual (nunca do simulador, protegido explicitamente). Suspender (`lifecycle = 'disabled'`) desliga de verdade toda funcionalidade habilitada daquele provedor — não é só uma etiqueta. Se o provedor suspenso/rebaixado era o padrão, o sistema cai automaticamente de volta para o simulador (nunca para outro adaptador escolhido implicitamente) |
| `sc_admin_replace_default_payment_provider(new_id, suspend_old, reason)` | **Substituição**: troca o padrão e, opcionalmente, suspende o antigo numa única chamada auditável — reaproveita as duas RPCs acima, sem duplicar validação |
| `sc_admin_payment_provider_history(id, limit)` | **Histórico de operações**: combina o histórico de configuração (`sc_payment_provider_audit_log`, já existente) com a atividade de transação (intenções de pagamento e repasses) daquele provedor numa única linha do tempo — o painel não precisa juntar duas fontes na tela |

## 4. Alternativas internacionais documentadas (sem adaptador)

Segpay, CCBill e Epoch.com entram no catálogo (`lifecycle = 'planned'`) com a mesma disciplina das
seis extensões planejadas da Ordem 14 — toda capacidade não comprovada marcada explicitamente,
nenhum adaptador implementado:

| Provedor | O que foi confirmado | O que não foi confirmado |
|---|---|---|
| **CCBill** | API RESTful com OAuth bearer token (registro via suporte ao lojista); webhooks event-driven com allowlist de IP documentada | Esquema de assinatura do webhook, endpoints de cobrança/consulta/estorno/split/repasse, sandbox |
| **Segpay** | Postbacks HTTP (POST/GET) com allowlist de IP, strings de sucesso/erro configuráveis, resposta esperada em 10-30s; JWT é só para a requisição **de saída** ao Hosted Pay Page, não para autenticar o postback de entrada; Segpay Reporting Service existe para conciliação | Esquema de assinatura do postback, endpoints de cobrança/estorno/split/repasse, sandbox |
| **Epoch.com** | Existência confirmada por fontes de terceiros (modelo facilitador, atua desde 1996, foco em conteúdo adulto/internacional) | Toda a API — nenhuma documentação oficial pública localizada nesta pesquisa |

Nenhum dos três tem documentação suficiente para um adaptador real hoje — exatamente a restrição
do item 4 ("sem implementar adaptadores sem documentação oficial suficiente").

## 5. Contratos de integração por painel

### Administrativo
Ver `docs/v31-payment-provider-architecture.md` §6, acrescido das três RPCs da seção 3 acima e de
`sc_admin_financial_overview`/`sc_admin_commission_summary`, que agora recebem um segundo parâmetro
opcional `p_include_simulator` (default `false`) — o painel deve expor isto como um interruptor
claramente rotulado ("Incluir dados do simulador") e **nunca** ligado por padrão em telas de
relatório comercial.

### Acompanhante (anunciante)
| RPC | Uso |
|---|---|
| `sc_my_plan()` | Tier atual, vigência, status, renovação automática |
| `sc_cancel_my_plan()` | Cancelar a própria assinatura (imediato ou ao fim do período) |
| `sc_my_media_quota_status()` | Cota de mídia do tier atual |
| `sc_wallet_balance()` / `sc_wallet_statement()` | Saldo e extrato dos próprios ganhos (presentes, minutos de transmissão privada) |
| `sc_my_payouts()` **(novo)** | Histórico dos próprios repasses — antes só existia leitura direta da tabela via RLS, sem uma RPC própria como todo outro dado self-service; fecha essa lacuna |

### Assinante
| RPC | Uso |
|---|---|
| `sc_public_pricing()` / `sc_public_gifts()` | Catálogo de preços e presentes, público |
| `sc_financial_system_status()` | Aviso de manutenção/suspensão de emergência, público |
| `sc_wallet_balance()` / `sc_wallet_statement()` | Saldo e extrato do próprio consumo (recargas, presentes enviados, minutos pagos) |

Não existe hoje nenhuma RPC pública para o **assinante iniciar** uma recarga real — ver item 8,
primeiro ponto.

## 6. Garantia de separação do simulador (item 6)

Achado real ao revisar os relatórios administrativos: `sc_admin_financial_overview` e
`sc_admin_commission_summary` (Ordens 11/13) somavam **todo** `sc_payment_intents`/`sc_payouts`,
sem excluir o provedor `simulator`. Inofensivo hoje (zero linhas em produção), mas contaminaria
receita/comissão reportada no dia em que staff usasse o simulador para homologar um provedor real
já em produção. Corrigido: as duas RPCs agora excluem `provider = 'simulator'` por padrão,
com `p_include_simulator` para quando o próprio teste em produção for o que se quer medir.
Assinaturas ativas/expiradas e o passivo total de carteira continuam fora desse filtro
deliberadamente — não são atribuíveis a um provedor específico com segurança (documentado no
comentário da função, para não parecer um descuido).

## 7. Implantação — backup, sequência, validação e rollback

Runbook consolidado (substitui e estende `docs/v30-financial-integration-contract.md` §11):

1. **Backup**: antes de qualquer aplicação, snapshot do banco real (procedimento já padrão do
   projeto, fora deste repositório — Max/Roxane). Das 10 migrations financeiras, só
   `20261228130100_plan_tier_expansion_for_financial_backend.sql` altera tabela com dado real
   (`sc_advertiser_plan`/`sc_plan_media_quota`); todas as outras 9 só criam objetos novos.
2. **Sequência de aplicação** (a partir do estado real de produção, que já tem
   `20261227142554`/`plan_tier_quota_infrastructure` com o nome de arquivo
   `20261228130000_plan_tier_quota_infrastructure.sql` — **não reaplicar esse arquivo**, ele já
   está em produção byte a byte igual):
   1. `20261228130100_plan_tier_expansion_for_financial_backend.sql`
   2. `20261229092000_media_quota_status_rpc.sql` *(se ainda não aplicado — confirmar por nome, não por timestamp, já que a numeração local diverge da versão real do Supabase)*
   3. `20261230110000_financial_operational_controls.sql`
   4. `20261230120000_financial_wallet_credits.sql`
   5. `20261230130000_financial_billing_payouts.sql`
   6. `20261230140000_financial_admin_reporting.sql`
   7. `20261231100000_financial_payment_simulator.sql`
   8. `20261231110000_financial_provider_manager.sql`
   9. `20261231120000_financial_consolidation_and_production_readiness.sql`
3. **Validação pós-aplicação**: confirmar por leitura (nunca escrita) que `sc_payment_providers`
   tem 13 linhas, `simulator` com `is_default = true`, e as três extensões/adaptadores preparados
   com `active = false` e toda funcionalidade `enabled = false` (nenhuma cobrança real possível
   mesmo depois de aplicado) — exatamente o estado confirmado nos testes isolados desta ordem.
4. **Rollback**: as 9 migrations puramente aditivas (tudo menos `20261228130100`) revertem
   simplesmente não sendo aplicadas; depois de aplicadas, qualquer configuração pontual (provedor
   padrão errado, funcionalidade ligada por engano) se desfaz pela própria RPC administrativa que a
   criou — nunca por uma migration nova. O rollback específico de `20261228130100` (a única que
   altera dado real) continua documentado em `docs/v30-financial-integration-contract.md` §5.

## 8. Pendências técnicas reais para operação comercial

Verificação explícita pedida pelo item 8 — o que **ainda falta tecnicamente**, além das decisões
comerciais já documentadas (v30 §6):

1. **Não existe RPC pública de criação de intenção de pagamento iniciada pelo próprio assinante**
   — hoje só staff/simulador cria `sc_payment_intents` (`sc_admin_create_payment_intent`), por
   desenho desde a Ordem 11 ("utilizar exclusivamente valores e transações simulados"). Um
   checkout real precisa de uma RPC self-service (validando contra `sc_pricing_config`, atribuindo
   o provedor padrão ativo) antes de qualquer cobrança real ser possível.
2. **Nenhum adaptador tem chamada real habilitada** — bloqueio incondicional por desenho (Ordens
   14/15); correto até decisão comercial, mas remover esse bloqueio é trabalho deliberado e
   revisado, não uma flag de ambiente.
3. **Nenhuma credencial real existe** em nenhum lugar — depende de contrato comercial assinado.
4. **Nenhum endpoint de webhook real está roteado** em `apps/api/server.js` — os adaptadores
   existem como módulos preparados, nunca importados.
5. **Preços, comissões e moeda** continuam pendentes de decisão de Max (v30 §6).
6. **Nenhuma migration financeira está em produção** — pré-condição mais básica, pendente só de
   autorização e janela, não de trabalho técnico adicional.
7. **Indicador de disponibilidade é manual** (`sc_admin_report_payment_provider_health`) — não há
   nenhuma automação que consulte a API do provedor periodicamente; aceitável para o lançamento
   inicial, registrado aqui como melhoria futura, não um bloqueio.
8. **Painéis visuais** (Administrativo/Acompanhante/Assinante) ainda não foram implementados pelo
   Codex sobre este contrato — entregue, implementação pendente.

## Evidência de testes desta ordem

Container `postgres:17` descartável, recriado do zero: cadeia completa de 10 migrations aplicada
limpa, inclusive com o cenário de dado pré-existente da Ordem 14. **44 verificações funcionais**
(33 já confirmadas das Ordens 14/15 reconfirmadas sem alteração + 11 novas: suspensão real com
desligamento de funcionalidades, proteção do simulador contra mudança de lifecycle, fallback
automático de padrão, substituição suspendendo o antigo, histórico de operações com entradas reais,
separação do simulador nos dois relatórios com e sem o filtro, `sc_my_payouts` exigindo sessão e
devolvendo só as próprias linhas) — **0 falhas**. Regressão completa contra o `financial-client.mjs`
real do Codex (mesmo commit, sem modificação): **21/21**, confirmando que
`sc_admin_financial_overview()`/`sc_admin_commission_summary()` chamadas sem argumento (como o
cliente já faz) resolvem corretamente para os novos overloads de dois parâmetros. Containers
removidos ao final; nenhuma conexão de rede real a nenhum provedor; nenhuma credencial real.
