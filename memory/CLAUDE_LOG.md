# Registro do Claude Code
Append-only operacional; apenas Claude Code edita este arquivo na branch dev/claude-backend. Consulte o log do Codex na branch remota antes de trabalhar em dependências. Não registrar segredos/dados pessoais.

## 17/12/2026 — Inicialização
Branch: dev/claude-backend. Status: aguardando ordem de Max. Nenhuma tarefa funcional executada.

## 20/12/2026 — #1 — revisão focal de autorização e migrations (estática)
- Agente / branch: Claude Code, dev/claude-backend. Ordem de Max: mesma base compartilhada, somente backend, sem tocar PR #4, sem merge/deploy.
- Resultado e arquivos: leitura integral de supabase/migrations/*.sql (15 arquivos), supabase/functions/catalog-cover/index.ts, apps/api/server.js, apps/api/package.json, apps/api/.env.example. Nenhum arquivo de código alterado. Achados:
  1. Divergência de migrations: repositório tem 15 arquivos (26/11 a 15/12); diagnóstico de 17/12 registrou 37 migrations no banco ao vivo. ~22 migrations anteriores não estão neste checkout — não é possível reconciliar o histórico completo sem acesso ao projeto Supabase correto.
  2. Conector Supabase MCP desta sessão aponta para outro projeto (plataforma médica, ref usihurogvphtjedyhyfl), não Secret Company — Advisor/tabelas/roles não puderam ser reconsultados ao vivo; achados de 17/12 (14 avisos SECURITY DEFINER, 6 tabelas sem política, proteção de senha vazada desativada) não reverificados.
  3. Risco de moderação: sc_save_advertiser_revision (20261128140155) auto-aprova e publica edições de texto (stage_name, displayed_age, city, state, neighborhood, bio) direto em sc_public_listings quando o anunciante já tem um published=true, sem revisão humana do novo conteúdo e sem registro em tabela de auditoria. displayed_age também pode divergir da idade real do documento (só confere o booleano age_verified, não o valor). Precisa confirmação se é decisão de produto aceita ou lacuna a corrigir.
  4. supabase/migrations/20261215053000_catalog_search_attributes.sql adiciona colunas sensíveis (race_color, body_type, profile_category) em sc_public_listings sem nenhum GRANT (nem select) para anon/authenticated nesta migration, mas assets/js/catalog.js já monta filtros de busca para as três. Sem acesso ao projeto correto não dá para confirmar se algum grant de tabela anterior (fora deste checkout) cobre essas colunas; se não cobrir, o filtro de busca está quebrado (falha fechada, não é exposição) — se cobrir, falta confirmar a base de consentimento para race_color (dado sensível).
  5. Pontos positivos: todas as 9 funções SECURITY DEFINER usam search_path=''; checagens de auth.uid()/aal2/sc_is_staff() presentes nas funções administrativas (sc_admin_document_queue, sc_admin_approve_documents, sc_review_media); idade mínima 18 validada em sc_save_advertiser_revision; bloqueio de conversas (sc_conversation_blocks) corretamente bidirecional; catalog-cover edge function valida UUID, usa service_role só no servidor, confere mime/tamanho antes de servir; apps/api/server.js exige verified()/advertiserEligible() antes de mídia ao vivo, não expõe a service role key, .env.example sem segredo real.
- Validação realizada e resultado: leitura e revisão estática completa dos arquivos listados; git grep no repositório por padrões de chave/token (nenhum encontrado). Sem execução de SQL, sem teste funcional, sem chamada ao banco de produção.
- Não testado / limitações: Advisor, lista de tabelas/políticas e lista de migrations ao vivo (conector apontando para projeto errado); grants de colunas herdados de migrations anteriores a 26/11; dependências npm não auditadas; nenhum teste de penetração ou reprodução em banco isolado.
- Dependências / próximo passo: (a) reconectar o MCP Supabase ao projeto correto do Secret Company para reconferir Advisor/grants/migrations; (b) decisão de Max/integrador sobre o achado 3 (auto-publicação sem revisão) — se for bug, abrir tarefa de correção mínima; (c) confirmar grants reais das colunas do achado 4.
- PR ou SHA: sem alteração de código nesta rodada; apenas este registro. SHA será informado no comentário da issue após o commit deste arquivo.
- Status: PRONTO PARA REVISÃO DE MAX — achados reportados, nenhuma correção aplicada (nenhuma foi autorizada ainda).

## 20/12/2026 — #1 — correção do achado 3 (auto-aprovação de edições de anunciante)
- Agente / branch: Claude Code, dev/claude-backend. Ordem de Max: corrigir somente o item 3, só nesta branch, sem acessar banco, sem merge, sem deploy.
- Resultado e arquivos: nova migration supabase/migrations/20261220221500_require_review_for_published_advertiser_edits.sql (arquivo, não aplicada a nenhum banco). Substitui sc_save_advertiser_revision para parar de marcar review_status='approved' e republicar em sc_public_listings automaticamente; uma edição de perfil já aprovado agora vira 'submitted' (aguardando revisão) e o anúncio público publicado permanece com o conteúdo antigo até revisão. Rascunhos em draft/submitted/under_review mantêm o próprio status ao salvar (sem reset). Adiciona sc_admin_publish_advertiser_revision(p_user_id) — função nova, staff-only (checa aal2 e sc_is_staff(), mesmo padrão de sc_admin_approve_documents/sc_review_media) — que publica a revisão revisada no anúncio público, reconferindo as mesmas condições de elegibilidade (aplicação aprovada, identidade/idade verificada) que o caminho removido verificava.
- Validação realizada e resultado: revisão estática linha a linha do SQL novo (parênteses/$$ balanceados, mesma assinatura da função substituída, mesmas checagens de validação de perfil preservadas). Sem execução em banco local ou remoto — não autorizado nesta tarefa. Sem acesso ao projeto Supabase correto para rodar `supabase db lint`/dry-run.
- Não testado / limitações: não aplicada a nenhum ambiente; sem teste funcional real; não há ainda interface/rota para staff chamar sc_admin_publish_advertiser_revision (função RPC pronta, sem UI — mesma situação de sc_admin_document_queue/sc_admin_approve_documents, que também não têm UI visível neste checkout); comportamento exato de "not found" no segundo UPDATE (elegibilidade falhou) replica o silêncio do código original removido, não foi alterado.
- Dependências / próximo passo: aplicar a migration no projeto Supabase correto (autorização e janela exclusiva necessárias, fora do escopo desta tarefa); eventualmente expor sc_admin_publish_advertiser_revision em alguma tela/rota de staff; item 4 do achado anterior (colunas sensíveis sem GRANT) segue pendente, não foi pedido nesta rodada.
- PR ou SHA: commit nesta branch; SHA e link do PR (dev/claude-backend → dev/v2-experiencia, sem merge) no comentário da issue.
- Status: PRONTO PARA INTEGRAÇÃO — correção preparada e revisada estaticamente; aguardando autorização de Max para aplicar ao banco e aceite do integrador.

## Modelo para cada tarefa
- Data / issue / tarefa:
- Agente / branch:
- Resultado e arquivos:
- Validação realizada e resultado:
- Não testado / limitações:
- Dependências / próximo passo:
- PR ou SHA (registrar SHA no comentário da issue após commit):
- Status:
