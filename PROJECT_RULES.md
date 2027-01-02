# Regras compartilhadas — Secret Company

## Objetivos
Economizar créditos, evitar retrabalho e impedir conflitos. Max autoriza tarefas e a integração. Preserve código existente e proteções de idade, identidade, consentimento, privacidade e moderação. Não use dados pessoais reais em testes ou logs.

## Branches e ambientes
| Branch | Responsável | Uso |
|---|---|---|
| main | Max | Referência de release; não presumir produção ativa |
| dev/v2-experiencia | Max/integrador | Homologação atual, conectada ao preview Railway |
| dev/agent-coordination | Max/integrador | Baseline de instruções e memória; sem deploy |
| dev/codex-frontend | Codex | Trabalho de interface em checkout independente |
| dev/claude-backend | Claude Code | Trabalho técnico/segurança em checkout independente |

Cada agente deve confirmar a branch e usar clone/worktree próprio. Não force push, não sobrescreva commits alheios, não mescle a branch do outro, não altere main ou preview sem autorização. Antes de iniciar nova tarefa, sincronize apenas a própria branch; atualização com integração mediante autorização. PR para dev/v2-experiencia; Max decide merge após revisar diff e aceite. O integrador incorpora primeiro o baseline de coordenação à integração se necessário. Branches não isolam bancos: nenhum teste de escrita no Supabase/Railway compartilhado sem autorização, janela exclusiva e estratégia de recuperação. Não crie recursos pagos, não faça deploy, não altere domínio, secrets, chaves ou configurações de nuvem sem autorização.

## Propriedade de arquivos
- Codex: CSS e apresentação/acessibilidade. Claude: apps/api/, supabase/ e controles de segurança do servidor.
- Compartilhados: index.html, assets/js/app.js, assets/js/routes.js, assets/js/workspaces.js, assets/js/catalog.js, assets/js/live.js, HTML de recuperação, configs/contratos API, documentação comum. Nenhum agente é dono exclusivo. Reserve o arquivo na issue antes de editar, confira reservas existentes e aguarde confirmação de Max em colisões. Não edite arquivo reservado pelo outro.
- Cada agente escreve somente no seu log. PROJECT_MEMORY.md, ROADMAP.md, PROJECT_RULES.md, AGENTS.md e CLAUDE.md ficam sob controle do integrador. Toda alteração de contrato deve ser registrada antes de implementação dependente.
- As regras são operacionais; branches não constituem permissões técnicas de escrita. Não tente contorná-las.

## Fluxo econômico
1. Receba uma tarefa explícita. Consulte a issue, regras, memória, último relatório pertinente de ambos os agentes e status remoto; não releia todo o repositório.
2. Confirme branch/escopo, registre na issue: EM EXECUÇÃO — agente, branch, arquivos previstos e reserva. Uma tarefa ativa por agente; pequenas entregas sem auditoria repetida. Se houver duplicidade ou dependência, pare e registre.
3. Edite o mínimo necessário; sem refatoração paralela, dependências novas ou chamadas pagas sem necessidade. Não reduza controles de segurança para poupar créditos. Para alterações sensíveis faça testes necessários de autorização, privacidade e regressão.
4. Teste apenas o necessário e reaproveite evidências válidas; registre o que não foi testado. Não declare sucesso sem evidência. Para documentação, confira diff/consistência, sem rodar testes da aplicação.
5. Append no log próprio antes de finalizar. Faça commit com ID da issue, push para branch própria; comente na issue o SHA, arquivos, resumo, testes e pendências. PR para integração (se houver alteração de código) e status PRONTO PARA INTEGRAÇÃO. Sem merge/deploy. Só marque CONCLUÍDO após aceite de Max/integrador.
6. Na outra sessão, ler o log atualizado na branch remota correspondente; não confiar em cópia antiga do log no próprio checkout. O integrador consolida a memória geral ao aceitar PRs. Não repetir tarefas fechadas sem nova evidência.

## Registro mínimo
Data; issue; agente; branch; resultado; arquivos; testes/resultado; lacunas; dependências e próximo passo; commit (SHA no comentário da issue; não inserir o SHA do próprio commit dentro dele); status. Sem tokens, senhas, dados pessoais, arquivos de identidade ou material sensível. O GitHub Issues é o quadro de controle canônico; não duplicar status em múltiplos lugares.
