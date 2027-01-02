# Retorno da conciliação Revant Pay

Para parar sem desfazer: desligar a consulta de contingência em Provedores (equipe com MFA). O agendador deixa de chamar a API.

Para parar o agendador:

```sql
select cron.unschedule(jobname) from cron.job
where jobname in ('sc-payment-housekeeping','sc-payment-sweep','sc-subscription-notices','sc-cron-log-retention');
```

Para voltar as funções, reaplicar só a função (não a migration inteira) e, em seguida, **sempre** `20270102060000_restrict_payment_webhook_function.sql`:

| Função | Definição anterior |
|---|---|
| `sc_process_payment_webhook_event` | `20261231240000` |
| `sc_checkout_attach_provider_reference` | `20261231220000` |
| `sc_admin_financial_reconciliation` | `20261230140000` |
| `sc_admin_financial_alerts` | `20261231100000` |

As tabelas `sc_payment_reconciliation` e `sc_payment_incidents`, em `sc_private`, podem permanecer. Não apagar dados financeiros.

## Meios de pagamento, estorno, saque e relatórios (`20270102100000` a `20270102120000`)

Para parar sem desfazer, em Provedores (equipe com MFA): desligar a função correspondente (Boleto, Cartão, Estornos, Saques). Nenhum código muda. O acompanhamento de um estorno ou saque já enviado continua, para não perder dinheiro em trânsito.

Para parar tudo: Emergência, Suspender operações (inclui o Pix).

Para voltar funções, reaplicar só a definição anterior e, em seguida, o REVOKE/GRANT dela:

| Função | Definição anterior |
|---|---|
| `sc_process_payment_webhook_event`, `sc_claim_payment_reconciliation` (exige `drop function`) | `20270102070000` |
| `sc_payment_housekeeping`, `sc_payment_reconciliation_due`, `sc_admin_financial_alerts` | `20270102080000` |
| `sc_public_payment_methods` | `20261231130000` |
| `sc_my_request_payout`, `sc_dispatch_subscription_notices` | `20261231170000` |
| `sc_my_withdrawal_terms` | `20261231180000` |
| `sc_admin_mark_payout_paid` | `20261230130000` |

As tabelas `sc_refund_requests`, `sc_payout_transfers` e `sc_payment_fees`, em `sc_private`, são registro financeiro: não apagar.
