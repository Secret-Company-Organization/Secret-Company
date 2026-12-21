# Memória central — Secret Company
Atualização inicial: 17/12/2026. Curadoria: integrador autorizado por Max. Logs de trabalho são independentes; consulte as versões remotas:

- Codex: https://github.com/Secret-Company-Organization/Secret-Company/blob/dev/codex-frontend/memory/CODEX_LOG.md
- Claude Code: https://github.com/Secret-Company-Organization/Secret-Company/blob/dev/claude-backend/memory/CLAUDE_LOG.md

## Estado de referência
- Repo privado Secret-Company-Organization/Secret-Company. Base de desenvolvimento: dev/v2-experiencia, commit e7662749f9a87631512f550f4a4409106e4b9a22 (15/12/2026). main padrão; na auditoria anterior, desenvolvimento 178 commits à frente de main.
- Railway na consulta de 17/12: ambiente preview, secret-company-web e secret-live-api online; ambos ligados a dev/v2-experiencia. Não existe produção independente identificada. Não alterar preview neste setup.
- Supabase: consulta de metadados em 17/12 encontrou 28 tabelas públicas com RLS habilitada, 37 migrations e catálogo público com 0 linhas nos metadados; não presume estado funcional. Advisor: 14 avisos de exposição de funções SECURITY DEFINER (13 nomes distintos), 6 tabelas sem políticas (podem ser intencionais), proteção de senha vazada desativada. Não houve teste funcional nem exploração de vulnerabilidades.
- Código existente para autenticação, painéis, moderação, verificação documental, catálogo e base de mídia; presença de código não representa homologação. Preservar salvaguardas e dados privados. Recursos não homologados não devem ser liberados.
- O plano de pendências de 17/12/2026 está nos arquivos do projeto ChatGPT; ROADMAP.md resume as ações autorizáveis. Não duplicar auditorias.

## Decisões
Divisão de agentes e economia de créditos conforme PROJECT_RULES.md. Logs individuais em suas branches próprias; usar Issues e PRs para coordenação, reservar arquivos mistos. Sem deploy, merge ou recursos pagos nesta preparação. Novas tarefas dependem de ordem de Max.

## Registro inicial
17/12/2026 — preparação de documentação de coordenação e separação planejada das branches. Não houve alteração de funcionalidades, credenciais, banco ou infraestrutura. Validar branches e arquivos via GitHub após publicação. Nenhuma tarefa de desenvolvimento executada neste setup.
