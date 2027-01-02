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
