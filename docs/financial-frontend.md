# Financeiro V30 • Ordem 18

Implementação da Ordem 16 atualizada pelo [contrato V33 da Ordem 17](https://github.com/Secret-Company-Organization/Secret-Company/blob/4cf64b7/docs/v33-financial-closure-and-codex-contract.md). O seletor dos painéis carrega financial-panels.mjs sob demanda e remove seu conteúdo ao navegar. O cliente financeiro usa a sessão Supabase e valida operação, parâmetros, titular e, na administração, staff e AAL2.

## Simulação

As escritas da interface exigem página e cliente em loopback numérico. Abrir o site localmente com a conexão remota original não libera operações. Usar exclusivamente banco descartável, sem dados ou chaves reais. O saldo bruto inclui simulações. A elegibilidade para repasse vem da RPC e exclui recargas.

- O checkout verifica o método sandbox do simulador principal e envia uma chave de idempotência. Na assinatura, envia plano e vigência. O preço vem do servidor. Sem configuração não há opção de contratar. Os meios Pix, cartão e boleto na central são configurações do simulador. O contrato de checkout não aceita escolha de método ou provedor.
- A central permite selecionar ou limpar o secundário entre adaptadores aptos. A troca do principal só afeta operações futuras. A conciliação mostra totais de estornos uma vez por provedor, separados das intenções por estado. O relatório de estornos usa diretamente clawed_back_cents.
- O acompanhante vê os três saldos e o histórico. Pedido pendente ou saldo inelegível bloqueia a solicitação. Simular transferência no administrativo é uma operação separada. A RPC recusa colisão com pedido do titular no mesmo dia.
- A tarifa e a comissão exibidas são as vigentes. O extrato mostra os lançamentos efetivos. Configuração de planos, presentes, comissões e tarifas limitada ao laboratório. Nenhum valor comercial foi definido.

## Reprodução

Com Node, Chrome, Playwright, Docker, postgres:17 em cache e o commit 4cf64b7 disponível localmente, executar em PowerShell a partir da raiz.

```powershell
node --test tests/financial-client.test.mjs
$env:SC_TEST_LOCAL_PG='1'
$env:SC_TEST_BROWSER='1'
node --test tests/financial-postgres.test.mjs
```

O runner executa 11 migrations em PostgreSQL descartável sem rede ou portas publicadas. O Chrome intercepta todas as requisições. As RPCs financeiras são encaminhadas por uma ponte de teste ao psql com usuários e níveis de autenticação sintéticos. Sessões, consultas diretas de tabelas no navegador e falhas de transporte são simuladas. O teste SQL verifica RLS separadamente. Os vetores de teste da Ordem 16 não representam condições comerciais. Não há validação de MFA real, PostgREST em rede ou PSP externo.

[Capturas das telas alteradas](../memory/evidence/finance18/) em 390 e 1366 px.
