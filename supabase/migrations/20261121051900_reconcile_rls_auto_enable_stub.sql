-- Ordem 20 (#66), item 6 — reconciliação de drift #1 identificado na Ordem 19 (docs/v34-
-- pre-production-homologation-and-release-checklist.md §1): rls_auto_enable() é uma função
-- INTERNA da plataforma hospedada do Supabase (provisionada automaticamente pela infraestrutura
-- deles em todo projeto, fora de qualquer migration deste repositório) — presente em produção,
-- ausente em qualquer stack local self-hosted (`supabase start`). A migration
-- 20261121051910_restrict_internal_rls_event_trigger_execute.sql (já aplicada em produção,
-- "Already live; do not reapply") faz `revoke execute` sobre ela e falha nesse cenário local.
--
-- Esta migration NÃO recria a função real da plataforma (seria falsificar algo gerenciado pelo
-- Supabase, não pelo nosso schema) — cria, apenas quando ausente, um STUB local/dev inerte com a
-- mesma assinatura (event trigger vazio), só para que um replay do zero não trave em
-- 20261121051910. Em produção, onde a função real já existe, o bloco abaixo não faz nada (a
-- condição `not exists` é falsa) — zero efeito sobre o ambiente vivo. Nenhum dado é alterado.
do $$
begin
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'rls_auto_enable'
  ) then
    create function public.rls_auto_enable() returns event_trigger
      language plpgsql as $stub$ begin end; $stub$;
    comment on function public.rls_auto_enable() is
      'Stub local/dev apenas para reprodutibilidade de replay-do-zero (Ordem 20 #66, item 6). '
      'Em produção esta função é gerenciada pela plataforma Supabase; este stub nunca é criado '
      'lá, porque a função real já existe antes desta migration rodar.';
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end;
$$;
