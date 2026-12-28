# Encerramento das pendências técnicas financeiras (#66, Ordem 17)

Referência: commit `626b467` (Ordem 15), apontamentos da Ordem 16 do Codex (issue #66, comentário
[8154845168](https://github.com/Secret-Company-Organization/Secret-Company/issues/66#issuecomment-8154845168))
e PR #65. Migration nova: `20261231130000_financial_closure_and_production_blockers.sql`, puramente
aditiva sobre as 10 migrations financeiras já existentes — nenhuma tabela/coluna/função anterior é
removida; duas funções mudam de conjunto de colunas de retorno e usam `DROP FUNCTION` explícito
antes do `CREATE OR REPLACE`, como já era o padrão desde a Ordem 14.

## 1. `sc_admin_provider_reconciliation_summary` — corrige o 42702

**Causa raiz real** (não só "faltava qualificar coluna"): a função devolve
`table(provider text, status text, ...)`, e todo `returns table` em PL/pgSQL cria um parâmetro OUT
implícito para cada coluna. A versão anterior tinha `where provider = pi.provider` em
subconsultas correlacionadas sem apelidar a tabela interna — o identificador solto `provider`
ficava ambíguo entre a COLUNA e a VARIÁVEL de saída de mesmo nome (SQLSTATE 42702,
`plpgsql.variable_conflict=error`, comportamento padrão do Postgres). Reescrita com `LEFT JOIN` e
apelidos que nunca coincidem com os parâmetros de saída (`provider_id`/`status_value` nas
subconsultas), eliminando a classe inteira do problema, não só a instância relatada. Mesma
assinatura, mesma semântica (refunds/chargebacks somados por provedor, repetidos por linha de
status). Testado com pagamentos sucedidos/falhos e reconfirmado sem o 42702.

## 2. Privilégio mínimo para `sc_charge_private_broadcast_minute`

A função já era `revoke all from public, anon, authenticated` (Ordem 11) com o comentário "só para
postgres/service_role" — mas nenhum `GRANT` a `service_role` tinha sido emitido; o comentário
descrevia uma intenção que o código nunca aplicou. Resultado real, reproduzido pelo Codex: chamar
como `service_role` (como `apps/api` de fato chama, com a service role key) negava com 42501 por
ausência de privilégio de `EXECUTE`. Corrigido com `grant execute ... to service_role` — só esse
papel, nunca `authenticated`/`anon` (a cobrança continua sempre mediada pelo backend).

## 3. Provedor secundário

`sc_admin_set_secondary_payment_provider(p_provider_id)` (null limpa a seleção). Exige
`lifecycle='adapter_ready'` e que seja diferente do provedor padrão atual. É só um registro de
configuração: nunca move, recria ou altera nenhum `sc_payment_intents`/`sc_payouts` já existente —
a coluna `provider` das duas tabelas continua imutável por trigger (Ordem 15). Serve para staff
saber, com antecedência, qual provedor usar manualmente se o padrão ficar indisponível — nunca um
failover automático. Visível em `sc_admin_payment_providers_list` (ganhou `is_secondary` e
`methods`).

## 4. Checkout autenticado do assinante/titular, restrito à simulação

`sc_my_checkout_simulate(p_purpose, p_idempotency_key, p_amount_cents, p_tier, p_period_days)` —
qualquer usuário autenticado (não só staff) confirma a própria recarga/assinatura, sempre através
do provedor `'simulator'` (hardcoded, nunca um parâmetro do chamador). Reaproveita
`sc_admin_create_payment_intent`/`sc_process_payment_webhook_event`, nunca duplica lógica.

**Achado de segurança corrigido nesta ordem:** um checkout que aceitasse `amount_cents` do cliente
para `purpose='subscription'` permitiria comprar qualquer tier por qualquer valor digitado. Preço
de assinatura agora **nunca** vem do chamador — é sempre lido de `sc_pricing_config` (Ordem 14),
fail-closed (55000) se tier/período não tiver preço configurado e ativo. Para `wallet_topup`, o
valor continua sendo escolha do próprio usuário (ele recarrega a própria carteira).

## 5. Métodos de pagamento

Tarifa e vigência de assinatura **já eram** configuráveis desde a Ordem 14
(`sc_pricing_config`/`sc_admin_set_pricing`/`sc_public_pricing`) — a lacuna real era só "métodos de
pagamento". Nova tabela `sc_payment_provider_methods` (pix/boleto/card/sandbox por provedor),
`sc_admin_set_payment_provider_method` (staff) e `sc_public_payment_methods()` (leitura pública,
só do provedor padrão ativo). Seed: `simulator` → `sandbox` habilitado.

## 6. Solicitação de repasse pelo acompanhante

`sc_my_payout_overview()` → `available_cents` (saldo bruto da carteira), `pending_cents` (repasses
próprios com `status='pending'`), `eligible_cents` e `has_pending_request`.
`sc_my_request_payout(p_amount_cents default null)` — pede o valor elegível (ou um valor menor
explícito), nunca mais que isso.

**`eligible_cents` é calculado só a partir do que o anunciante de fato GANHOU** na plataforma
(`gift_received` + `private_call_payout`, Ordens 11-13) menos o que já foi debitado em repasses
(`payout`) — nunca do saldo bruto da carteira. Isso é também a garantia de isolamento do item 9: uma
recarga (real OU simulada) nunca entra nessa conta.

**Proteção contra duplicidade**, duas camadas: (a) checagem explícita de pedido `pending` já
existente, com mensagem clara (55000); (b) o índice único `(advertiser_id, period_start,
period_end)` (Ordem 12) como última linha de defesa — devolve o repasse já existente em vez de
duplicar o débito.

## 7. Tarifa por minuto e comissão das transmissões privadas

`sc_my_live_minute_rate()` — qualquer autenticado lê `rate_cents_per_minute`, `active` e
`commission_bps` (escopo `live_minute`). Antes só staff conseguia ler essa configuração; nem o
pagador (sabendo quanto vai custar) nem o anfitrião (sabendo quanto recebe líquido) tinham acesso.
Mesma configuração global de hoje — nenhuma diferenciação por anunciante é inventada aqui (seria
decisão comercial nova, fora do escopo desta ordem).

## 8. `clawed_back_cents` nos relatórios

`sc_admin_refunds_and_chargebacks` ganhou a coluna `clawed_back_cents` (já existia na tabela desde
a Ordem 12, só não era exposta nesse relatório específico).

## 9. Capacidade de transferência do simulador + isolamento

`capabilities.transfer` do simulador estava `false` e a feature `'transfer'` nunca tinha sido
habilitada (Ordem 15 só habilitou charge/query/webhook/refund) — `sc_admin_create_payout(...,
p_provider:='simulator')` sempre recusava com 55000, então o repasse via provedor nunca podia ser
testado de ponta a ponta, só com fixture direta no banco. Corrigido: feature habilitada, capacidade
declarada, e `sc_admin_simulate_transfer(advertiser_id, amount_cents, mark_paid)` dá o mesmo atalho
de um passo que já existe para pagamento.

**Guarda de isolamento nova:** se já existir um repasse NÃO simulado para o mesmo anunciante/dia
(colisão no índice único), `sc_admin_simulate_transfer` nunca o marca como pago — senão uma
chamada de SIMULAÇÃO poderia confirmar o pagamento de um repasse REAL criado por outro caminho.

**Garantias de isolamento já estruturais** (não só documentais): (a)
`sc_admin_financial_overview`/`sc_admin_commission_summary` excluem `provider='simulator'` por
padrão (Ordem 15); (b) nenhum adaptador real aceita chamada de rede (Ordem 15); (c) o saldo
elegível para repasse (item 6) é calculado só a partir de ganhos de presente/minuto — nunca de
recarga — então dinheiro injetado via simulador não pode virar repasse disfarçado de ganho real.

**Limitação residual, documentada e não escondida:** o saldo bruto da carteira
(`sc_wallet.balance_cents`, "disponível" em `sc_my_payout_overview`) continua sendo um único número
fungível por usuário — não rastreia a origem de cada centavo — então uma recarga simulada ainda
pode ser GASTA em presente/minuto, e o destinatário recebe um ganho "real" aos olhos do sistema
(mas nunca sacável além do que ele de fato ganhou, já que `eligible_cents` olha só para
gift_received/private_call_payout). **Mitigação operacional, sem mudança de schema adicional:**
staff deve manter `sc_payment_provider_features.simulator.charge` habilitada só durante
homologação controlada e desligá-la
(`sc_admin_set_payment_provider_feature('simulator','charge',false)`) antes de liberar qualquer
cobrança comercial real — o mesmo interruptor fail-closed já usado no resto do sistema.

## Contrato atualizado para o Codex

### Painel Administrativo (novo/alterado nesta ordem)

| RPC | Uso |
|---|---|
| `sc_admin_set_secondary_payment_provider(provider_id)` | define/limpa o provedor secundário |
| `sc_admin_payment_providers_list()` | ganhou `is_secondary`, `methods` |
| `sc_admin_set_payment_provider_method(provider_id, method, enabled)` | habilita método por provedor |
| `sc_admin_provider_reconciliation_summary()` | corrigida (não falha mais com 42702) |
| `sc_admin_refunds_and_chargebacks(since)` | ganhou `clawed_back_cents` |
| `sc_admin_simulate_transfer(advertiser_id, amount_cents, mark_paid=true)` | repasse simulado de ponta a ponta |

Regras de UI inalteradas desde o §6 do v31: nenhum campo de senha/segredo real, badges de
disponibilidade, confirmação explícita de que trocar provedor (padrão ou secundário) só afeta
cobranças novas.

### Painel do Assinante/Titular (novo)

| RPC | Uso |
|---|---|
| `sc_my_checkout_simulate(purpose, idempotency_key, amount_cents?, tier?, period_days?)` | confirma a própria recarga/assinatura — sempre via simulador |
| `sc_public_payment_methods()` | métodos habilitados do provedor padrão atual |
| `sc_public_pricing()` | já existia (Ordem 14) — tarifa/vigência configuráveis |

UI deve: (a) nunca oferecer escolha de provedor ao assinante (é sempre interno); (b) para
assinatura, enviar só `tier`+`period_days`, nunca um valor — o preço vem do servidor; (c) exibir
claramente "ambiente de homologação" enquanto `sc_payment_provider_features.simulator.charge`
estiver habilitada, já que é o único caminho de checkout disponível hoje.

### Painel do Acompanhante (novo)

| RPC | Uso |
|---|---|
| `sc_my_payout_overview()` | disponível/pendente/elegível + indicador de pedido pendente |
| `sc_my_request_payout(amount_cents?)` | solicita o repasse do próprio saldo elegível |
| `sc_my_live_minute_rate()` | tarifa/comissão vigente da transmissão privada |
| `sc_my_payouts(limit?)` | já existia (Ordem 15) |

UI deve desabilitar o botão de solicitar repasse quando `has_pending_request=true` (já reforçado
pelo servidor, mas evita uma chamada fadada a falhar) e exibir sempre os três valores (disponível/
pendente/elegível) lado a lado, nunca só um.

## Evidência de testes desta ordem

16 verificações funcionais novas (uma por sub-garantia dos 9 itens técnicos, incluindo os dois
testes de isolamento: saldo elegível exclui recarga simulada, e `sc_admin_simulate_transfer`
rejeita um repasse real pré-existente no mesmo dia) + regressão completa de **44 verificações, 0
falhas** contra `assets/js/financial-client.mjs` real do Codex no commit `368915a` (sem
modificação) — cobrindo todas as 22 leituras do cliente atual (incluindo as 5 novas de provedores
introduzidas nas Ordens 15/16), as 3 leituras de tabela via `mine()`, e as 14 simulações de
escrita do cliente (incluindo as 6 novas de gerenciamento de provedor). Ambiente: container Docker
Postgres 17 descartável, removido ao final; nenhuma rede ou credencial real envolvida; nenhum
serviço contratado; nenhum valor comercial definido; ProntoID desativado; nenhuma alteração de
layout/frontend; nenhuma migration aplicada em produção.
