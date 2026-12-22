# Memória central — Secret Company
Atualização inicial: 17/12/2026. Curadoria: integrador autorizado por Max. Logs de trabalho são independentes; consulte as versões remotas:

- Codex: https://github.com/Secret-Company-Organization/Secret-Company/blob/dev/codex-frontend/memory/CODEX_LOG.md
- Claude Code: https://github.com/Secret-Company-Organization/Secret-Company/blob/dev/claude-backend/memory/CLAUDE_LOG.md

## Estado de referência
- Repo Secret-Company-Organization/Secret-Company (visibilidade pública desde a decisão expressa de Max em 21/12/2026). Base de desenvolvimento original: dev/v2-experiencia, commit e7662749f9a87631512f550f4a4409106e4b9a22 (15/12/2026). main padrão; na auditoria anterior, desenvolvimento 178 commits à frente de main.
- Railway na consulta de 17/12: ambiente preview, secret-company-web e secret-live-api online; ambos ligados a dev/v2-experiencia. Não existe produção independente identificada. Não alterar preview neste setup.
- Supabase: consulta de metadados em 17/12 encontrou 28 tabelas públicas com RLS habilitada, 37 migrations e catálogo público com 0 linhas nos metadados; não presume estado funcional. Advisor: 14 avisos de exposição de funções SECURITY DEFINER (13 nomes distintos), 6 tabelas sem políticas (podem ser intencionais), proteção de senha vazada desativada. Não houve teste funcional nem exploração de vulnerabilidades.
- Código existente para autenticação, painéis, moderação, verificação documental, catálogo e base de mídia; presença de código não representa homologação. Preservar salvaguardas e dados privados. Recursos não homologados não devem ser liberados.
- O plano de pendências de 17/12/2026 está nos arquivos do projeto ChatGPT; ROADMAP.md resume as ações autorizáveis. Não duplicar auditorias.

## Decisões
Divisão de agentes e economia de créditos conforme PROJECT_RULES.md. Logs individuais em suas branches próprias; usar Issues e PRs para coordenação, reservar arquivos mistos. Sem deploy, merge ou recursos pagos nesta preparação. Novas tarefas dependem de ordem de Max.

## Registro inicial
17/12/2026 — preparação de documentação de coordenação e separação planejada das branches. Não houve alteração de funcionalidades, credenciais, banco ou infraestrutura. Validar branches e arquivos via GitHub após publicação. Nenhuma tarefa de desenvolvimento executada neste setup.

## 21/12/2026 — integração autorizada por Max
- Visibilidade: pública por decisão expressa de Max; não alterada pelo integrador.
- Integração efetuada na branch dev/v2-experiencia, com merges normais preservando ancestrais e histórico: PR #4 (Codex, issues #3/#5/#9), head 700fc10ad3f4a2697d74ea14e0eef9c620ebc139, merge c5fad16731e2fb6b24ec2cf389013fb95c475725; depois PR #8 (Claude, issues #1/#6/#7), head dbc4375b18582191b6cef3fe16c512be5a49876c, merge 9fb377557ffeba435c886616679fc579596891a1. GitHub confirmou ambos merged; não houve conflito nem alteração funcional do integrador. Branch main intocada.
- Frontend: homologação focal sintética #3 18/18 e #5 9/9 em navegador real, além de testes simulados anteriores; #9 filtros protegidos ausentes e aviso preservado. Não certifica E2E real, leitor de tela ou sequência integral de foco.
- Backend: 14 cenários sintéticos em PostgreSQL isolado aprovados, inclusive concorrência; 77 verificações prévias de privilégios #7 reaproveitadas. Duas discussões de revisão resolvidas com evidência de correção #1 (rejeitado→draft) e #9 (catálogo já integrado). Nenhum teste PostgREST/JWT real; não repetir a validação já aprovada sem mudança relevante.
- Os logs individuais na base correspondem exatamente aos blobs dos heads aprovados. GitHub excluiu automaticamente as branches próprias após merge (delete_branch_on_merge ativo); integrador restaurou os dois refs exatamente aos heads anteriores, sem reescrever histórico ou editar seu conteúdo. Configuração de exclusão automática não foi modificada. Próxima sincronização com base integrada somente após autorização, em checkouts próprios.
- Migrations: os quatro arquivos foram incorporados ao Git, não executados. Histórico 20261220223010 e 20261220224315 aplicado anteriormente conforme logs; 20261220221500 e 20261220235900 aguardam reconciliação histórica e autorização/janela exclusiva antes de aplicação. Não reexecutar migrations já aplicadas. Nenhuma consulta ou escrita no Supabase nesta integração.
- Preview Railway ligado à base e pode atualizar automaticamente; nenhum deploy manual/produção executado ou verificado. Próxima etapa: reconciliar migrations sem escrita, aprovar plano e janela de aplicação, validar integração de forma focal em ambiente isolado e aprovar produção separadamente. Issues mantidas abertas até decisão sobre seus escopos e pendências reais.

## 22/12/2026 — integração final de código autorizada por Max
- PR #14 (follow-up #4) integrado em `dev/v2-experiencia`, merge `7e484de885bff96affb2f14e808bc441645906cb`, head `9136819205c7e4e956189d276d268537487c1c88`. Além do contrato de revisão, foi feita correção focal administrativa: visualizar e confirmar o snapshot exato dos seis campos públicos antes da publicação; versão ausente/incompleta bloqueia aprovação. Testes de sintaxe e DOM sintético aprovados; sem E2E real, navegador ou usuário real nesta correção.
- PR #15 (follow-up #8/#12) integrado na mesma branch, merge `fc8f1b2d027d28a10b1d180fdda990b93fc10dcd`, head `1e2ddeeabee604b221972a01aff82a36c939d1e1`; três renomeações sem mudança de conteúdo e log backend incorporados.
- GitHub confirmou os merges; blobs de app.js/log Codex coincidem com os publicados. As branches exclusivas foram restauradas exatamente aos respectivos heads após exclusão automática. `main` permaneceu em `19d73640df4ff21782683d66c49cd346e797e154`. Preview associado à branch pode atualizar automaticamente; nenhum deploy manual ou de produção solicitado.
- Aceite de escopo e fechamento das issues #3, #5, #9 e #7, reaproveitando homologações anteriores (incluindo 77/77 grants); #1, #6 e #12 mantidas abertas. Nenhuma reaplicação de migrations históricas.
- Max autorizou aplicação das duas pendentes somente após recuperação verificável, dry-run exato e validação prévia. Em 22/12 ainda não há evidência de backup restaurável ou dry-run concluído; nenhuma SQL foi aplicada. Autenticação local precisava ser concluída e a aplicação tem janela própria. Não liberar produção até compatibilidade, moderação e validação focal pós-aplicação. Nenhuma compra ou ajuste de infraestrutura.
