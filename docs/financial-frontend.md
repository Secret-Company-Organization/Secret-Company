# Preparação financeira dos painéis V30

Referência da [Ordem 13](https://github.com/Secret-Company-Organization/Secret-Company/blob/23648dd/docs/v30-financial-integration-contract.md) e [especificação administrativa](https://github.com/Secret-Company-Organization/Secret-Company/blob/23648dd/docs/v30-financial-admin-panel-spec.md). O módulo não é importado por nenhuma página. Nenhuma configuração comercial foi definida.

## Compatibilidade e reaproveitamento

| Painel | Componentes existentes | Contrato e limites |
|---|---|---|
| Acompanhante | Visão geral, Meu anúncio, Galeria, Estatísticas e Studio em workspaces.js e live.js | Manter sc_my_plan e sc_my_media_quota_status. Usar effective_tier para vigência, inclusive em expiração. Plano não atribui posição na vitrine. Saldo e extrato são do titular. Não expor a lista administrativa de repasses. |
| Assinante | Conta, notificações, navegação de salas, perfil e contatos | sc_wallet_balance e sc_wallet_statement não aceitam ID de terceiro. sc_public_gifts e sc_public_pricing são consultas. Manter gates de acesso à mídia e ao vivo. Sem envio de presente ou cobrança por minuto. |
| Administrativo | Seletor de seção, resumo com indicadores, filtros de histórico do suporte, auditoria, scRequireReviewAccess e desafio MFA em routes.js | As dez áreas da especificação podem reaproveitar o shell. Indicadores, alertas, conciliação, configurações e comissões usam relatórios. Filtros de período, status e titular servem para planos, carteiras, pagamentos, repasses e estornos. A tarifa de transmissão não tem leitura administrativa dedicada no contrato. Não inferir um valor. |

## Comunicação

`assets/js/financial-client.mjs` exporta `createFinancialClient(client)`. O cliente é a instância Supabase autenticada do projeto. `call('sc_wallet_statement', {limit: 20})` envia `p_limit` via PostgREST. O módulo não cria rotas HTTP, não guarda sessão ou saldo e não aceita RPC arbitrária. Preserva listas vazias, nulos e valores em centavos. Preço ausente ou inativo significa “não configurado”.

O módulo permite 19 consultas públicas, pessoais ou administrativas, incluindo a consulta de quota existente. O usuário logado é revalidado antes e depois de leituras privadas. Para staff também se exige AAL2 e sc_is_staff. A autoridade permanece no banco. Os catálogos públicos não autorizam a abertura de uma tela administrativa.

Somente as três RPCs do simulador admitem escrita, com opção explícita `isolatedSimulator: true` e cliente de teste com destino local de loopback. O simulador efetivamente altera o banco usado. Nunca usar um proxy para ambiente compartilhado. A chamada direta exige desfecho explícito. O fluxo em duas etapas devolve o ID da intenção e recebe o desfecho separadamente. Uma intenção pode ficar pendente durante suspensão, mas a confirmação foi rejeitada com 55000. Não repetir automaticamente uma operação com resultado incerto.

42501 indica recusa, 22023 entrada inválida, 23514 integridade ou saldo, 55000 estado ou configuração. PGRST202 indica RPC indisponível. Falhas de transporte não expõem detalhes internos. Operações financeiras reais, inclusive cancelamentos, alterações administrativas, webhook e débito por minuto, estão fora da lista.

## Evidência técnica e bloqueio de implantação

- `node --test tests/financial-client.test.mjs` cobre permissões, mudança de sessão, validação, desativação e erros.
- Com Docker local, imagem postgres:17 já disponível e os dois commits da branch backend no Git local, executar em PowerShell `$env:SC_TEST_LOCAL_PG='1'; node --test tests/financial*.test.mjs`. O teste lê as seis migrations via Git e executa SQL por psql em contêiner descartável sem rede, sem montagem do projeto e sem porta publicada. Usuários, JWT e staff sintéticos. Valores sentinela são exclusivos do teste. Não houve autenticação MFA real nem transporte HTTP PostgREST.
- Em base limpa passaram isolamento de saldo e extrato, staff/AAL2, recarga simulada, estorno parcial, recusa, assinatura, relatórios, alertas e suspensão.
- **Atualização bloqueada.** A versão de 159999e já contém 20261228130000. Aplicar o arquivo homônimo de 23648dd sobre ela reproduz 42P07 em sc_advertiser_plan. Pular o arquivo também omite objetos novos. O backend precisa de migração incremental que preserve os dados e trate a mudança de retorno de sc_my_plan. O teste confirma a colisão em transação descartada. Não houve intervenção na base compartilhada.

## Pendências exclusivamente visuais para Max

- Acompanhante e Assinante — posição e hierarquia dos futuros resumos e extratos nas seções existentes, no celular e desktop.
- Administração — agrupamento das dez áreas no menu, densidade de indicadores e tabelas, disposição móvel de filtros e detalhes.
- Simulador — diferenciação visual do ambiente de teste, hierarquia dos avisos de suspensão e apresentação das confirmações críticas.

Nenhum layout foi criado. A correção incremental do banco e a homologação autenticada são dependências técnicas distintas do aceite visual.
