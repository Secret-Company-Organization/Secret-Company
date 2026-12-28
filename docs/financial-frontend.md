# Financeiro V30 • Ordem 16

Contrato de referência em [626b467](https://github.com/Secret-Company-Organization/Secret-Company/tree/626b467/docs). Inclui a especificação administrativa V30, o gerenciador V31 e a consolidação V32. A expansão incremental dfef2e0 resolve a colisão apontada na preparação anterior.

## Operação

O seletor de cada painel carrega financial-panels.mjs sob demanda e remove a seção ao navegar. O cliente reutiliza a sessão Supabase, valida a lista de funções e parâmetros e confere o titular antes e depois das consultas privadas. A administração exige staff e AAL2. Nenhuma interface pede credenciais de provedor. O histórico descarta o conteúdo JSON das configurações.

Todas as escritas exigem página e cliente de teste em loopback numérico. Abrir o site em localhost com a conexão remota original não libera operações. A sessão administrativa usa o simulador para recargas e assinaturas, com intenção e desfecho separados ou pagamento imediato. Nenhuma repetição automática após incerteza. O provedor da intenção permanece imutável. Os relatórios de visão geral e comissão incluem simulação somente no laboratório.

| Área | Entregue | Limites |
|---|---|---|
| Administração | Indicadores, período, alertas, planos e vigências, extrato por titular, ajustes, simulador, cobranças, comissões, catálogo, repasses, estornos, conciliação, auditoria e suspensão com motivo e confirmação | Edição de preços, catálogo, comissões e tarifa privada bloqueada até aprovação. Sem leitura da tarifa. Valor recuperado calculado apenas nas divergências identificadas. O simulador padrão não habilita transferências. |
| Provedores | Principal, substituição com suspensão opcional, disponibilidade manual, funcionalidades do simulador, ambientes, pendências, histórico unificado e resumo | Sem ativação de provedores reais. Sem secundário configurável, métodos ou tarifas por provedor. O resumo falha com SQLSTATE 42702. |
| Acompanhante | Plano vigente, renovação e cancelamento, comparação, quotas, carteira, extrato, presentes, comissão sobre presentes, ganhos líquidos de transmissão e próprios repasses | Sem saldo elegível ou pendente separado, comissão por minuto individual ou criação de solicitação pelo titular. |
| Assinante | Saldo, extrato, histórico de assinaturas, pagamentos e estornos, presentes, consumo privado e formulário de recarga | Sem contrato de vigência de assinante nem checkout self-service. Pix, cartão e boleto permanecem bloqueados. |

## Reprodução isolada

- Executar `node --test tests/financial-client.test.mjs`.
- Com o commit backend local e postgres:17 em cache, usar PowerShell `$env:SC_TEST_LOCAL_PG='1'; node --test tests/financial-postgres.test.mjs`. Dez migrations lidas via Git. PostgreSQL descartável sem rede, volumes persistentes ou portas. JWT, staff e valores aritméticos sintéticos. Minuto executado pelo proprietário do banco. A role service_role sem grants adicionais não executou a função. Transferência habilitada somente na fixture descartável do simulador. A regressão 42702 é registrada explicitamente no teste.
- Com Playwright e Chrome locais, executar `node tests/financial-browser.cjs`. Todas as requisições são interceptadas, inclusive Supabase. As [capturas](../memory/evidence/finance16/) mostram as seções em janelas de 390 e 1366 px. O teste usa sessões sintéticas. Não cobre MFA real, PostgREST em rede ou provedor comercial.

[Bloqueios na issue #66](https://github.com/Secret-Company-Organization/Secret-Company/issues/66#issuecomment-8154845168). O histórico unificado e a leitura de repasses foram incorporados após a atualização de contrato.
