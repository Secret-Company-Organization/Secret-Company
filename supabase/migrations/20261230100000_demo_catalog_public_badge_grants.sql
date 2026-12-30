-- Issue #66/#71 (Ordem 10, item 5) — is_demo e verified_badge foram adicionadas em
-- 20261230090000_demo_homologation_profiles_infrastructure.sql sem nenhum grant de coluna para
-- anon/authenticated (só postgres/service_role tinham SELECT nelas), diferente de toda outra
-- coluna pública de sc_public_listings. PostgREST repassava 42501 (insufficient_privilege) a
-- qualquer visitante que pedisse essas duas colunas — achado do Codex na issue #71 (commit
-- 55f3118). Corrige disponibilizando só essas duas colunas, nada além: nenhuma outra coluna
-- administrativa (cover_storage_path, race_color, profile_category já eram e continuam
-- restritas) e nenhuma função staff-only (sc_admin_demo_profiles_status segue exigindo aal2 +
-- sc_is_staff()) foi tocada.
grant select (is_demo, verified_badge) on public.sc_public_listings to anon, authenticated;
