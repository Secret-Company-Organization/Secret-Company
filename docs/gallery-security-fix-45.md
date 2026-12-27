# Issue #45 — galeria autorizada expunha mídia privada sem autenticação

## Status
**APLICADA EM PRODUÇÃO em 2026-12-27**, com autorização expressa de Max. Migration e redeploy da
edge function executados; evidências de validação (grants, corpo das funções, smoke tests ao vivo,
logs) em `docs/gallery-fix-45-production-runbook.md` seção 8 e no comentário da issue #66.

## Alcance confirmado (dados reais, leitura apenas)
- `sc_public_gallery_items`/`sc_public_gallery_item_source` (migration
  `20261224110000_profile_comments_and_authorized_gallery.sql`) não tinham o gate
  `sc_is_verified_subscriber()` que suas funções-irmãs no mesmo arquivo têm, e a edge function
  `catalog-gallery` as chamava com a service-role key, `verify_jwt:false`, sem checar `Authorization`.
  Qualquer pessoa na internet com o UUID de um anúncio publicado podia enumerar/baixar fotos e vídeos
  privados aprovados do anunciante.
- Exposição real: 2 anúncios publicados, 6 itens de mídia aprovados alcançáveis (consulta SQL
  somente leitura, 2026-12-27).
- Uso real: exatamente **1** invocação de `catalog-gallery` em todo o histórico de logs disponível
  (24/12–27/12), em 2026-12-26T17:22:36, só metadados (sem `media=`, ou seja, nenhum arquivo foi
  efetivamente baixado), ao lado de chamadas normais a `catalog-cover` — padrão consistente com
  navegação de homologação, não com exploração.

## Correção preparada (commit `b925e24`)
- `supabase/migrations/20261227100000_gallery_requires_verified_subscriber.sql`: adiciona
  `sc_is_verified_subscriber()` às duas funções e muda o grant de `service_role` para `authenticated`
  (a função PostgREST precisa rodar como o chamador real para que `auth.uid()` funcione).
- `supabase/functions/catalog-gallery/index.ts`: exige `Authorization`, cria um client Supabase com a
  chave anônima (`SUPABASE_ANON_KEY`, injetada automaticamente pelo runtime de Edge Functions —
  nenhum secret novo precisa ser configurado antes do deploy) + o JWT do chamador para as duas RPCs,
  mantém a service-role key só para o download final do Storage.

## Testes positivos e negativos (concluído nesta etapa)
Executados em container Postgres 17 descartável, com schema sintético mínimo reproduzindo as tabelas
e as duas versões (vulnerável e corrigida) das funções, **corpo de função idêntico** ao da migration
real. 10/10 casos no resultado esperado:
- T0: reproduz a falha original (service_role sem identidade → 2 linhas vazadas).
- T1, T7: assinante verificado continua com acesso completo (itens + resolução de `storage_path`).
- T2, T3, T6, T8, T9: assinante não verificado, sem sessão, anúncio não publicado, mídia não aprovada,
  e verificado-mas-item-não-aprovado → 0 linhas em todos os casos.
- T4, T5: `anon` e `service_role` agora recebem `insufficient_privilege` estrutural (confirma que a
  edge function não pode mais usar a service-role key — por isso o encaminhamento do JWT é
  obrigatório, não opcional).

## Bloqueio preventivo reversível (não aplicado — opções para Max)
Do mais rápido/reversível ao mais completo:

1. **Pausar a função no painel do Supabase** (Edge Functions → `catalog-gallery` → disable). Reversível
   em um clique, sem deploy, sem tocar no banco. Interrompe toda a função (inclusive qualquer uso
   legítimo futuro dela), mas não quebra nada hoje porque não há consumidor de produção dependendo
   dela agora (apenas 1 chamada real, metadados, nos últimos dias). **Opção recomendada se Max quiser
   uma contenção imediata antes de revisar a correção completa.**
2. **Revogar o grant do `service_role` na função SQL** (sem tocar na edge function): aplicar só
   `revoke execute on function public.sc_public_gallery_items(uuid) from service_role; revoke execute
   on function public.sc_public_gallery_item_source(uuid,uuid) from service_role;`. Isso quebra a
   função imediatamente (ela passa a devolver erro de permissão) sem publicar nenhuma mudança de
   código. Reversão: `grant execute ... to service_role;` (volta exatamente ao estado — vulnerável —
   anterior; por isso essa reversão só deve ser usada para investigação rápida, nunca como estado
   final).
3. **Aplicar a correção completa** (migration + redeploy da edge function, ambos já prontos nesta
   branch): esta é a única opção que preserva o acesso legítimo dos assinantes verificados enquanto
   fecha o buraco. Requer autorização explícita de Max para rodar contra produção.

Nenhuma das três opções foi executada. A decisão de qual aplicar — e quando — é de Max.

## Plano de rollback
- **Se a correção completa (opção 3) for aplicada e algo quebrar**: o sintoma mais provável é algum
  consumidor legítimo (ex.: o próprio painel do anunciante, se algum dia vier a reusar essa RPC)
  recebendo 401/403 inesperado. Rollback seguro = reverter **apenas a edge function** para a versão
  anterior do `catalog-gallery/index.ts` (git revert do commit), mantendo a migration aplicada. Isso
  deixa a função retornando erro (fail-closed) em vez de reabrir o vazamento — nunca fazer rollback da
  migration sozinha, pois isso reintroduziria a exposição original.
- **Se for necessário reverter tudo**: `git revert` do commit da migration + do commit da edge
  function, seguido de nova migration que restaura os grants antigos. Documentar explicitamente no
  commit de rollback que isso reabre o Issue #45 como vulnerabilidade ativa, para não ser esquecido.
- **Verificação pós-deploy recomendada** (quando Max autorizar aplicar em produção): checar
  `function_edge_logs` por 24h após o deploy procurando por picos de 401 (esperado para tráfego não
  autenticado que antes passava) e confirmar manualmente que uma conta de assinante verificado
  continua enxergando a galeria de um anúncio publicado.
