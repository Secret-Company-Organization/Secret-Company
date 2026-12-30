# Ordem 26 · Integração V38

Backend isolado em `1a77801`, frontend em `dev/codex-frontend`. Autenticação GoTrue com JWT de contas sintéticas e TOTP real para a equipe. Capturas em 390 e 1366 px. Os dados não são de produção.

| Tela | Verificação |
| --- | --- |
| [Comercial](admin-390.jpg) | Staff AAL2, categorias, catálogo, campanha inativa |
| [Destaque](destaque-390.jpg) | Bronze em SP, prazo, preço e vagas retornados pela cotação |
| [Carteira](bonus-390.jpg) | Recarga simulada de R$ 500, saldo pago e bônus de R$ 50 separados |
| [Contribuição](contribuicao-390.jpg) | Controle montado com ID de sala sintética ativa, recibo de R$ 10 e líquido de R$ 8 verificado via RPC |
| [Regularização](regularizacao-390.jpg) | URL direta com assinatura vencida, painel normal fechado |
| [Saída financeira](saida-390.jpg) | Pix e repasses em canal separado sem histórico do painel |

## Escopo da validação

- Checkout de backend exportado para diretório temporário. A imagem oficial do banco foi consolidada localmente em uma camada por causa do custo de disco do Docker VFS. A CLI aplicou 88 migrations, incluindo a de 31/12 às 17h. O relatório do backend informa 89. O seed oficial isolado retornou sucesso e 43 preços. O modo permaneceu em simulação, campanha e promoção desligadas, zero intenções de provedor real.
- As sondas internas de Auth e Storage ficaram sem saúde. A CLI foi iniciada com `--ignore-health-check`. Cadastro, sessão, MFA, PostgREST e API de elegibilidade foram verificados diretamente. Storage e transporte de mídia não homologados.
- Chromium local com os endpoints redirecionados apenas no teste, SDK Supabase local e destinos externos bloqueados. Larguras 320, 360, 375, 390, 430, 768 e 1366. Consulta pública com 20 cartões na primeira página. Testes repetíveis de interface com `node tests/order26-browser.cjs` e `node tests/commercial-browser.cjs` usam dados sintéticos sem rede externa.
- `tests/homologation/frontend-backend-contract.mjs` da branch do Cláudio contra o cliente atualizado e o banco isolado verificou 111 RPCs sem divergência de parâmetros. Testes focais locais usaram as funções auxiliares de `order25-commercial-launch.mjs`, sem executar casos que ativam a campanha.
- Concorrência em MG resultou em 20 posições e uma recusa 53400 para 21 solicitações. Compra concorrente em RJ com a mesma chave retornou a mesma intenção e direito de Destaque. Pix aprovado, mínimo de 14999/15000 centavos, recusa da segunda solicitação e aprovação do saque verificados.
- Expiração durante a sessão removeu o painel. URLs de Studio, contatos, financeiro e perfil redirecionadas para regularização. As RPCs protegidas recusaram acesso com 42501. A API mudou canHost de verdadeiro para falso com identidade verificada. A varredura identificou a sala e a contribuição foi recusada com 55000. Sem LiveKit, não houve ensaio de revogação de mídia externa. A revogação de WhatsApp preservou Telegram. Após checkout, a autorização do painel foi consultada de novo e liberada.

## Impedimento de homologação integral

No banco recriado, uma conversa e quatro mensagens existiam. Após regularização, com assinatura ativa, ambos os participantes obtiveram HTTP 200 e zero linhas em sc_conversations e sc_conversation_messages. O catálogo pg_policies mostrou INSERT permissivo e ALL restritivo, sem SELECT permissivo nas duas tabelas. Realtime chegou a SUBSCRIBED, mas não entregou o evento autorizado nem o bloqueado. A ausência de vazamento no caso vencido não comprova isolamento com controle positivo ausente. Solicitar ao Cláudio a revisão do replay e das políticas de leitura, preservando o bloqueio comercial. Nenhuma política foi alterada.
