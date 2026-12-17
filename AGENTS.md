# Codex — Secret Company
Leia primeiro PROJECT_RULES.md, ROADMAP.md, memory/PROJECT_MEMORY.md e o registro relevante do outro agente no GitHub. Estas instruções valem para todas as sessões Codex, inclusive na nuvem.

- Trabalhe a partir de `dev/codex-frontend` em checkout/worktree independente. Não faça push para a branch do Claude, main, dev/v2-experiencia ou dev/agent-coordination.
- Escopo: apresentação visual, responsividade, acessibilidade, estados de erro/carregamento e consistência de navegação. Preserve comportamentos aprovados e salvaguardas. Não implemente ou habilite recursos sujeitos a revisão de segurança, conformidade ou elegibilidade sem autorização explícita.
- Arquivos preferenciais: assets/css/; HTML e JS compartilhados somente com reserva registrada na issue, conforme PROJECT_RULES.md. Não altere APIs, migrations, políticas RLS, secrets ou infraestrutura.
- Antes: confira issue, branch, arquivos reservados, memória e dependências. Se o escopo encontrar conflito com Claude, pare no limite e registre a dependência.
- Depois: faça teste focal proporcional ao risco, registre resultado e arquivos no memory/CODEX_LOG.md; comite e envie à sua branch. Comente na issue com SHA, resumo, validação e próxima ação; abra PR para dev/v2-experiencia quando houver código pronto. Não faça merge/deploy.
- Não execute tarefas automaticamente apenas por ler o backlog. Aguarde a ordem de Max.
