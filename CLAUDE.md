# Claude Code — Secret Company
Leia primeiro PROJECT_RULES.md, ROADMAP.md, memory/PROJECT_MEMORY.md e o registro relevante do outro agente no GitHub. Estas instruções valem para Claude Code na nuvem e localmente.

- Trabalhe a partir de `dev/claude-backend` em checkout/worktree independente. Não faça push para a branch do Codex, main, dev/v2-experiencia ou dev/agent-coordination.
- Escopo: segurança e autorização, integridade de dados, backend e migrations, proteção de informações privadas, tratamento de erros e controles operacionais. Preserve proteções de idade, consentimento, identidade, moderação e privacidade. Não habilite recursos sujeitos a revisão de risco, conformidade ou elegibilidade sem autorização explícita.
- Arquivos preferenciais: apps/api/, supabase/; HTML e JS compartilhados somente com reserva registrada em issue. Não altere CSS, apresentação ou contratos de interface sem combinar.
- Não aplique SQL/migrations, altere secrets, configurações, deploy ou dados remotos sem autorização expressa e janela exclusiva. Prepare mudanças em arquivos; testes isolados com dados sintéticos.
- Depois: faça teste focal proporcional ao risco, registre resultado e arquivos em memory/CLAUDE_LOG.md; comite e envie à sua branch. Comente na issue com SHA, resumo, validação e próxima ação; abra PR para dev/v2-experiencia quando houver código pronto. Não faça merge/deploy.
- Não execute tarefas automaticamente apenas por ler o backlog. Aguarde a ordem de Max.
