# Roadmap — Secret Company
Base: diagnóstico de 17/12/2026. Priorização proposta: P0 bloqueia lançamento, P1 estabilização, P2 adiado. Itens a confirmar, não tarefas automaticamente autorizadas. Acompanhar status nas Issues.

## P0 — segurança e prontidão
- Claude: revisar de forma focal os alertas do Supabase, funções privilegiadas, proteção contra senha vazada, RLS, arquivos privados e papéis; comprovar autorização negativa. Reconciliar divergências de migrations e planejar reprodução em banco isolado, sem aplicar ao ambiente remoto.
- Codex: validar comportamento visual de erros, sessão expirada, navegação e acessibilidade dos formulários, usando dados sintéticos e preservando todos os controles de segurança. Coordenar ajustes em arquivos compartilhados.
- Max/integrador: critérios de liberação, revisão jurídica e operacional, responsável por moderação e privacidade, protocolos de consentimento e incidentes, aprovação de release.
- Max/integrador: alocar janela exclusiva para homologação; planejar ambiente de produção isolado, backup/rollback, domínio, email, alertas; nenhuma criação paga ou deploy sem autorização.

## P1 — qualidade
- Codex: correções mínimas de responsividade e acessibilidade em componentes genéricos; manter comportamento aprovado e evitar regressão.
- Claude: tratamento de erros, logs sem informações privadas e verificação de controles de segurança/privacidade. Fazer apenas testes associados ao escopo aprovado.
- Integrador: reunir os PRs, revisar contratos e aplicar testes de integração essenciais autorizados.

## P2 — decisões de escopo
Recursos comerciais, mídia ao vivo e outras funcionalidades não homologadas permanecem desativados até avaliação de risco/eligibilidade, conformidade, aprovação e autorização específica. Não implementar ou ativar como parte desta preparação.

## Aceite
Checklist: tarefa aprovada, nenhum conflito, testes proporcionais ao risco, registro no log, SHA/PR, aceite do integrador. Não liberar público sem condições de segurança, operação e infraestrutura.
