# Claude Code — Secret Company

## Início rápido — ordem de Max
- Repositório oficial: https://github.com/Secret-Company-Organization/Secret-Company (privado).
- Branch de trabalho exclusiva: `dev/claude-backend`. Confirme o repositório e a branch antes de escrever; se estiver em outra branch, selecione a correta ou pare e informe Max. Nunca mude a branch padrão ou execute em checkout compartilhado.
- Quando Max disser apenas **"Iniciar"**, leia este arquivo e as regras/memória de referência; consulte a [tarefa inicial #1](https://github.com/Secret-Company-Organization/Secret-Company/issues/1). Se estiver pendente, execute somente seu escopo autorizado. Se já estiver em andamento, siga o registro mais recente; se encerrada, aguarde a próxima ordem. Não reinicie trabalho pronto.
- Antes de editar, consulte o [log remoto do outro agente](https://github.com/Secret-Company-Organization/Secret-Company/blob/dev/codex-frontend/memory/CODEX_LOG.md) e confira reservas na issue. Reduza auditorias e testes redundantes sem omitir os testes essenciais do escopo.
- Ao terminar, registre em `memory/CLAUDE_LOG.md`, faça commit/push na própria branch, comente o SHA na issue e informe o resultado e as limitações. Não faça merge ou deploy. A ordem genérica "Iniciar" não autoriza alterações no ambiente remoto nem novos gastos.

Leia primeiro PROJECT_RULES.md, ROADMAP.md, memory/PROJECT_MEMORY.md e o registro relevante do outro agente no GitHub. Estas instruções valem para Claude Code na nuvem e localmente.

- Trabalhe a partir de `dev/claude-backend` em checkout/worktree independente. Não faça push para a branch do Codex, main, dev/v2-experiencia ou dev/agent-coordination.
- Escopo: segurança e autorização, integridade de dados, backend e migrations, proteção de informações privadas, tratamento de erros e controles operacionais. Preserve proteções de idade, consentimento, identidade, moderação e privacidade. Não habilite recursos sujeitos a revisão de risco, conformidade ou elegibilidade sem autorização explícita.
- Arquivos preferenciais: apps/api/, supabase/; HTML e JS compartilhados somente com reserva registrada em issue. Não altere CSS, apresentação ou contratos de interface sem combinar.
- Não aplique SQL/migrations, altere secrets, configurações, deploy ou dados remotos sem autorização expressa e janela exclusiva. Prepare mudanças em arquivos; testes isolados com dados sintéticos.
- Depois: faça teste focal proporcional ao risco, registre resultado e arquivos em memory/CLAUDE_LOG.md; comite e envie à sua branch. Comente na issue com SHA, resumo, validação e próxima ação; abra PR para dev/v2-experiencia quando houver código pronto. Não faça merge/deploy.
- Não execute tarefas automaticamente apenas por ler o backlog. Aguarde a ordem de Max.
