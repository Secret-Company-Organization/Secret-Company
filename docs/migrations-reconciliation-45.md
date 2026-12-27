# Regularização das 22 migrations ausentes

## Diagnóstico (sessão anterior, confirmado)
`supabase_migrations.schema_migrations` (ledger remoto do projeto `mqtzyuusvninahljvvwf`) tinha 60
entradas; o repositório tinha 38 arquivos em `supabase/migrations/`. As 22 ausentes (`20261121044500`
a `20261121081348`) foram aplicadas diretamente ao projeto remoto em 2026-11-21, cerca de 2h após a
criação do projeto (`created_at` 2026-11-21T02:36:31Z). O primeiro arquivo de migration só entrou no
Git em 2026-11-26 (commit `4ad7e19`). Ou seja: essas 22 migrations nunca foram perdidas — elas nunca
chegaram a existir em nenhum commit, porque o diretório `supabase/migrations/` não era versionado
ainda quando foram aplicadas.

## Recuperação do material original
O Postgres CLI do Supabase grava o SQL efetivamente executado na coluna
`supabase_migrations.schema_migrations.statements` (array de texto). Essa coluna estava preenchida
para as 22 versões ausentes — ou seja, o material original (não uma reconstrução aproximada) estava
disponível. Cada uma foi lida via `execute_sql` (somente leitura) e gravada, **verbatim**, em um novo
arquivo `supabase/migrations/<version>_<name>.sql`, com um comentário de cabeçalho identificando a
origem e deixando explícito que a migration já está aplicada em produção e não deve ser reaplicada.

## Estratégia de sincronização (sem reaplicar nada)
- Nenhum SQL foi executado contra o projeto remoto nesta etapa — apenas leitura (`execute_sql` com
  `select`) e escrita de arquivos locais no worktree `dev/claude-backend`.
- Os 22 arquivos recuperados não entram em nenhum fluxo de `supabase db push` / `migration up`: eles
  documentam o que já está live. Se alguém algum dia rodar `supabase db push` neste branch, o CLI vai
  comparar versões por timestamp e pular as que já constam no ledger remoto (não há conflito), mas o
  ideal é que qualquer novo ambiente (staging, review app) seja inicializado a partir de um dump real
  do schema atual, não de um replay destas 22 migrations em um banco vazio — algumas delas dependem de
  estado transitório (ex.: línguas antigas de função que foram substituídas por `create or replace`
  em migrations posteriores) e replay completo do zero não foi testado nesta etapa.
- Resultado: `ls supabase/migrations/*.sql` agora lista 61 arquivos = 60 migrations já aplicadas no
  remoto + 1 (`20261227100000_gallery_requires_verified_subscriber.sql`) preparada nesta mesma sessão
  e **ainda não aplicada**, aguardando autorização de Max (ver achado #45).

## Pendências / decisão de Max
- Nenhuma. A reconciliação está completa e é puramente documental/histórica; não há migration a
  aplicar como resultado deste item.
- Recomendação (não aplicada): qualquer novo ambiente de staging deveria ser provisionado via
  `pg_dump`/restore do schema atual do projeto remoto, não via replay de todas as 61 migrations do
  zero, até que esse replay completo seja validado.
