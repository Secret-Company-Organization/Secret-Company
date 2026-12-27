# Runbook de aplicação em produção — Issue #45 (vinculada à #66)

**Status: APLICADO EM PRODUÇÃO em 2026-12-27, com autorização expressa de Max.** A migration
`20261227100000` e o redeploy da edge function `catalog-gallery` (v2) foram executados exatamente
como descrito abaixo. Evidências de validação na seção 3 e no comentário da issue #66. Este documento
permanece como registro do procedimento seguido; os comandos abaixo descrevem o que foi feito.
Projeto Supabase: `mqtzyuusvninahljvvwf` (`sa-east-1`, Postgres 17.12, `ACTIVE_HEALTHY`).

## 0. O que muda (consolidado)
1. `supabase/migrations/20261227100000_gallery_requires_verified_subscriber.sql` — já no repositório,
   sem alteração nesta rodada. `create or replace` das duas funções (mesma assinatura e tipo de
   retorno da versão em produção, verificado nesta etapa linha a linha), adicionando
   `and public.sc_is_verified_subscriber()` e trocando o grant de `service_role` para `authenticated`.
2. `supabase/functions/catalog-gallery/index.ts` — **ajustado nesta rodada**: passou a ler
   `SUPABASE_ANON_KEY` em vez de `SUPABASE_PUBLISHABLE_KEY`. Motivo: `SUPABASE_ANON_KEY` é injetada
   automaticamente pelo runtime de Edge Functions do Supabase (mesmo mecanismo que já fornece
   `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY`, confirmado ao vivo nesta etapa via
   `get_edge_function` — a função hoje em produção já usa as duas sem nunca ter tido um secret
   configurado manualmente para isso). Isso elimina a dependência registrada na rodada anterior
   ("precisa de um secret novo que eu não posso configurar") — **não é necessário configurar nenhum
   secret antes do deploy**. Nenhuma outra linha do arquivo mudou.
3. Nenhuma mudança no corpo das funções SQL testadas (os 10 testes positivos/negativos da rodada
   anterior continuam válidos sem repetição — a mudança desta rodada foi só a origem da chave anônima
   dentro da edge function, não a lógica de autorização SQL).

## 1. Backup (já capturado nesta etapa — estado exato de produção antes de qualquer mudança)

### 1a. Definição atual das duas funções (produção, capturada em 2026-12-27 via `execute_sql`, somente leitura)
```sql
CREATE OR REPLACE FUNCTION public.sc_public_gallery_items(p_listing_id uuid)
 RETURNS TABLE(id uuid, media_type text, mime_type text, is_cover boolean, display_order integer)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
 select m.id,m.media_type,m.mime_type,m.is_cover,m.display_order
 from public.sc_public_listings l
 join public.advertiser_media m on m.user_id=l.advertiser_id
 where l.id=p_listing_id and l.published and m.review_status='approved'
 and m.media_type in ('image','video')
 order by m.is_cover desc,m.display_order,m.created_at
$function$;

CREATE OR REPLACE FUNCTION public.sc_public_gallery_item_source(p_listing_id uuid, p_media_id uuid)
 RETURNS TABLE(storage_path text, mime_type text, media_type text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
 select m.storage_path,m.mime_type,m.media_type
 from public.sc_public_listings l
 join public.advertiser_media m on m.user_id=l.advertiser_id
 where l.id=p_listing_id and l.published and m.id=p_media_id
 and m.review_status='approved' and m.media_type in ('image','video')
 limit 1
$function$;

-- grants atuais (antes da correção): apenas postgres e service_role têm EXECUTE nas duas.
```

### 1b. Código atual da edge function em produção (versão 1, nunca redeployada desde a criação — capturado via `get_edge_function`)
Arquivo idêntico ao que está em `supabase/functions/catalog-gallery/index.ts` **antes** do commit
`b925e24` (a versão vulnerável, sem checagem de `Authorization`, chamando as RPCs com a service-role
key). Texto completo preservado no histórico do Git (qualquer commit anterior a `b925e24` neste
arquivo) e no `source_sha256` reportado pela API do Supabase:
`92dd68d81600d41aa8d5180a9320e49418e894ec38bd45fc40c6c71c14230e5f`.

Este backup (1a + 1b) é suficiente para restaurar o estado exato de produção, se algum dia necessário.

## 2. Ordem de aplicação (minimiza a janela de indisponibilidade, nunca reabre o vazamento)
A migration e o deploy da edge function não podem ser aplicados como uma transação única (são dois
sistemas diferentes). Durante a janela entre os dois passos, qualquer chamada à função retorna
**503 "unavailable"** (fail-closed) — nunca volta a expor dados. Ordem recomendada, para fechar o
vazamento no instante mais cedo possível:

1. **Aplicar a migration primeiro.** A partir deste instante, mesmo a função antiga (que ainda chama
   com a service-role key) já não consegue mais executar as RPCs — `service_role` perde `EXECUTE` —
   e passa a devolver 503 para qualquer chamador. O vazamento do #45 está fechado a partir daqui,
   antes mesmo do deploy da função.
2. **Redeploy da edge function imediatamente em seguida** (mesma sessão, sem pausa), restaurando o
   serviço normal para assinantes verificados.
3. Janela esperada entre os dois passos: segundos a poucos minutos, dependendo de quem executa.
   Impacto real esperado: muito baixo — nos últimos dias só houve 1 chamada real à função (ver
   `docs/gallery-security-fix-45.md`).

### Comandos — via Supabase CLI (a partir da raiz do repositório, com o CLI já autenticado e linkado a `mqtzyuusvninahljvvwf`)
```bash
# 1) aplicar a migration (empurra TODAS as migrations locais pendentes, incluindo o hardening
#    independente 20261227110000 — harmless, sem relação com preço, já revisado nesta etapa)
supabase db push --linked

# 2) redeploy da função corrigida
supabase functions deploy catalog-gallery --project-ref mqtzyuusvninahljvvwf
```
Se Max preferir aplicar **só** a migration do #45, sem o hardening junto:
```bash
supabase migration up --linked --include-all=false 20261227100000
```
(ajustar a sintaxe exata à versão do CLI instalada; alternativa segura é copiar o conteúdo do arquivo
`20261227100000_gallery_requires_verified_subscriber.sql` e rodá-lo manualmente via
`supabase db execute` ou pelo SQL Editor do painel, registrando a versão aplicada depois).

### Comandos — via MCP Supabase (alternativa, mesma sessão/conta já conectada)
1. `apply_migration` com `project_id=mqtzyuusvninahljvvwf`, `name=gallery_requires_verified_subscriber`,
   `query=<conteúdo de supabase/migrations/20261227100000_gallery_requires_verified_subscriber.sql>`.
2. `deploy_edge_function` com `project_id=mqtzyuusvninahljvvwf`, `slug=catalog-gallery`, arquivo
   `supabase/functions/catalog-gallery/index.ts` (conteúdo atual deste repositório, já com
   `SUPABASE_ANON_KEY`).

Nenhum dos dois foi chamado nesta etapa.

## 3. Validação pós-deploy (somente leitura / não destrutiva)

1. **Grants mudaram como esperado:**
   ```sql
   select routine_name, grantee, privilege_type
   from information_schema.routine_privileges
   where routine_name in ('sc_public_gallery_items','sc_public_gallery_item_source')
   order by routine_name, grantee;
   ```
   Esperado: só `authenticated` (nenhum `service_role`, nenhum `anon`).

2. **Função realmente exige o verificador:**
   ```sql
   select proname, prosrc ilike '%sc_is_verified_subscriber%' as has_gate
   from pg_proc where proname in ('sc_public_gallery_items','sc_public_gallery_item_source');
   ```
   Esperado: `true` nas duas linhas.

3. **Edge function redeployada:** `get_edge_function` deve reportar `version` > 1 (hoje é 1) e o
   código-fonte deve conter `SUPABASE_ANON_KEY`, não `SUPABASE_PUBLISHABLE_KEY`.

4. **Smoke test manual (2–3 chamadas reais, não destrutivas):**
   - `GET /functions/v1/catalog-gallery?listing=<uuid publicado>` **sem** header `Authorization` →
     esperado `401`.
   - Mesma chamada **com** `Authorization: Bearer <JWT de uma conta assinante verificada de teste>` →
     esperado `200` e um array JSON (pode ser vazio se aquele anúncio não tiver mídia aprovada).
   - Opcional, com JWT de conta **não verificada** → esperado `200` com array **vazio** (o gate está
     dentro do filtro SQL, não é um erro de permissão — uma resposta vazia é o comportamento correto,
     não uma falha).

5. **Monitorar `function_edge_logs` por ~30–60 min** após o deploy, procurando por qualquer pico de
   5xx além da janela breve esperada no passo 2.

## 4. Rollback seguro

### Nível 1 — preferido (algo quebrou na função nova; a migration está OK)
Redeploy do código **anterior** salvo em 1b (ou `git revert` do commit que trocar o arquivo, seguido
de `supabase functions deploy catalog-gallery`). Isso mantém a migration aplicada — a função volta a
falhar fechada (503) para quem não tiver o novo fluxo, nunca reabre o vazamento. Alternativa ainda
mais rápida, sem deploy nenhum: desativar a função pelo painel do Supabase (Edge Functions →
`catalog-gallery` → disable) enquanto se investiga.

### Nível 2 — só em último caso, reabre o #45 deliberadamente
Reverter também a migration, restaurando exatamente o estado de 1a:
```sql
create or replace function public.sc_public_gallery_items(p_listing_id uuid)
 returns table(id uuid, media_type text, mime_type text, is_cover boolean, display_order int)
 language sql stable security definer set search_path='' as $$
 select m.id,m.media_type,m.mime_type,m.is_cover,m.display_order
 from public.sc_public_listings l join public.advertiser_media m on m.user_id=l.advertiser_id
 where l.id=p_listing_id and l.published and m.review_status='approved'
 and m.media_type in ('image','video') order by m.is_cover desc,m.display_order,m.created_at
$$;
revoke all on function public.sc_public_gallery_items(uuid) from public, anon, authenticated, service_role;
grant execute on function public.sc_public_gallery_items(uuid) to service_role;
-- (mesmo padrão para sc_public_gallery_item_source, usando o corpo de 1a)
```
Este SQL é dado aqui só de referência de emergência — **deliberadamente não existe como arquivo em
`supabase/migrations/`**, para não ser aplicado por engano num `db push` de rotina. Qualquer uso deste
nível deve ser registrado no `CLAUDE_LOG.md` e na issue #66/#45 como reabertura temporária e deliberada
da vulnerabilidade, nunca silenciosa.

## 5. Compatibilidade com o ambiente atual de produção — verificado nesta etapa
- Projeto `ACTIVE_HEALTHY`, Postgres 17.12 (mesma versão major usada nos testes isolados desta
  sessão, 17).
- `public.sc_is_verified_subscriber()` já existe em produção e já está em uso por
  `sc_public_contact_links` (migration `20261224100000`, já ao vivo) — não é uma dependência nova.
- Única mudança de assinatura/retorno: nenhuma — `create or replace` preserva tipo de retorno e
  argumentos idênticos aos hoje em produção (comparado linha a linha nesta etapa via
  `pg_get_functiondef`).
- Nenhum outro consumidor no repositório chama `sc_public_gallery_items`/`sc_public_gallery_item_source`
  além de `catalog-gallery/index.ts` (confirmado via busca em todo `apps/api/` e
  `supabase/functions/*/index.ts`) — logo não há risco de quebrar `apps/api/server.js` ou outra
  função.
- `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` já são injetadas automaticamente no runtime da função
  hoje (confirmado ao vivo); `SUPABASE_ANON_KEY` é injetada pelo mesmo mecanismo padrão do Supabase —
  não requer nenhuma configuração manual de secret antes do deploy.

## 6. Custos e contratação de serviços — confirmado: nenhum
- A migration só altera duas funções SQL já existentes no banco já contratado (`mqtzyuusvninahljvvwf`,
  plano já ativo) — não cria tabela, extensão ou recurso novo que mude o consumo de armazenamento/
  compute de forma relevante.
- O redeploy da edge function é do **mesmo slug já existente** (`catalog-gallery`), não cria uma
  função nova nem um novo serviço — o volume de invocações observado (1 chamada real em dias) não
  se aproxima de nenhum limite de plano.
- Nenhuma chave, secret ou credencial nova precisa ser contratada ou gerada — `SUPABASE_ANON_KEY` já
  existe e já é pública (mesma chave embutida em `index.html`).
- Nenhum provedor externo (PSP, serviço de e-mail, CDN, etc.) é tocado por esta correção.

## 7. Risco residual (para a decisão de Max)
- Janela de alguns segundos/minutos de 503 na galeria entre os dois passos do item 2 — fail-closed,
  sem exposição de dados, impacto real esperado mínimo dado o volume de uso observado.
- Nenhum teste dinâmico foi rodado contra o Postgres **de produção** (os 10 testes rodaram num
  container isolado com o mesmo corpo de função) — a validação pós-deploy do item 3 é o que confirma
  o comportamento real em produção depois da aplicação.
- Se qualquer outro consumidor não documentado neste repositório (ex.: um script interno, um teste
  manual do painel administrativo) chamar essas RPCs esperando a service-role key, ele passará a
  receber erro de permissão após a migration — não identificado nenhum candidato nesta verificação.

## 8. Execução real — 2026-12-27 (registro do que de fato aconteceu)
- Migration aplicada via MCP (`apply_migration`, nome `gallery_requires_verified_subscriber`),
  conteúdo idêntico ao arquivo `20261227100000_gallery_requires_verified_subscriber.sql`. Confirmado
  logo em seguida por leitura: grants das duas funções passaram de `postgres,service_role` para
  `postgres,authenticated`; `pg_get_functiondef` confirmou os dois corpos com
  `and public.sc_is_verified_subscriber()`, byte-idêntico ao já testado 10/10 vezes.
- Edge function redeployada via MCP (`deploy_edge_function`, `verify_jwt=false` — mantido
  deliberadamente igual ao valor já em produção, a função faz sua própria checagem de
  `Authorization`). Nova versão: 2 (anterior: 1, nunca redeployada desde a criação do projeto).
  Fonte confirmada byte-idêntica ao arquivo local `supabase/functions/catalog-gallery/index.ts`.
- Smoke tests reais (não destrutivos, sem impersonar nenhum usuário real): sem `Authorization` → 401;
  `Authorization` malformado/inválido → 503 (também fail-closed — o erro do PostgREST ao validar um
  JWT inválido é tratado pelo mesmo caminho de erro genérico da função, nunca retorna dados); UUID de
  listing inválido sem `Authorization` → 401 (confirma que a checagem de auth roda antes da checagem
  de formato). Os três resultados foram confirmados de novo via `function_edge_logs`.
- **Não testado ao vivo**: o caminho positivo (assinante verificado real recebendo 200 com dados).
  Evitei deliberadamente simular a identidade de qualquer assinante real (mesmo só para leitura) por
  ser uma ação que toca dados de um usuário real sem o conhecimento dele, fora do escopo exato
  autorizado ("executar exclusivamente a migration e a atualização da função"). A evidência para o
  caminho positivo é indireta, porém forte: o corpo da função agora em produção é byte-idêntico ao
  que os testes T1/T7 (assinante verificado mantém acesso completo) já validaram 10/10 vezes num
  ambiente isolado com o mesmo corpo de função. Se Max quiser uma prova end-to-end com uma conta real,
  pode testar diretamente pelo site, ou autorizar a criação de uma conta de teste isolada numa
  próxima rodada.
