-- #52: contrato backend para os 9 itens pendentes da taxonomia definitiva de
-- especialidades (Brotheragem, Beijo na boca, Podo (trampling, footjob, dirty feet),
-- BDSM, Ator pornô, Homem Trans, Atendo em dupla, Atendo mulheres, Atendo Casais),
-- somados às 6 já aprovadas em 20261224170000/180000/190000 (preservadas sem mudança
-- de ID, rótulo, ordem ou comportamento).
--
-- Autorização (issue #52, comentário "ORDEM DE MAX" e confirmação direta de Max nesta
-- sessão): decisão de produto de Max é disponibilizar as 15 opções. Max confirmou
-- expressamente que isso NÃO autoriza contornar a LGPD, os controles de privacidade
-- ou as regras de segurança já existentes -- este arquivo implementa o desenho
-- conservador pedido, reaproveitando ao máximo a infraestrutura já aprovada (consentimento
-- = autodeclaração, moderação staff+aal2, revogação = remoção imediata, verificação de
-- idade/identidade via sc_is_verified_subscriber(), NÃO via ProntoID).
--
-- O que muda:
-- 1. sc_specialty_options ganha duas colunas: `category` (documentação interna da
--    separação pedida -- serviço/logística, vida sexual, identidade de gênero
--    autodeclarada; identidade não é prática sexual) e `access_tier` (o que de fato
--    controla acesso: 'public' = igual aos 6 já existentes, sem gate; 'eligible_only' =
--    exige visitante autenticado E com sc_is_verified_subscriber() = true).
-- 2. Os 9 itens pendentes são inseridos ativos (não placeholders inertes -- são
--    funcionalmente testáveis para quem é elegível), access_tier='eligible_only',
--    sort_order 1-9 (posição exata da referência final de Max; os 6 existentes
--    continuam 10-15, sem mudança).
-- 3. sc_catalog_specialty_match/sc_catalog_specialty_matches (assinatura inalterada)
--    passam a negar anon e autenticado-não-verificado para qualquer id 'eligible_only',
--    com errcode '42501' (distinto de '22023' para id inexistente/inativo, já existente
--    desde 20261224190000). Nunca expõem colunas sensíveis: só devolvem advertiser_id,
--    igual a antes.
-- 4. sc_catalog_specialty_options() e sc_my_advertiser_specialties() (mesmo nome, novas
--    colunas na saída -- requer DROP+CREATE, não apenas CREATE OR REPLACE, porque
--    Postgres não permite mudar o tipo de retorno de uma função existente) passam a
--    devolver access_tier (a primeira) e category+access_tier (a segunda), para o
--    frontend diferenciar a UI de busca (item disponível só para elegíveis) e a UI de
--    autodeclaração no perfil (consentimento específico e destacado para os itens
--    sensíveis) sem adivinhar pela lista de ids.
-- 5. sc_set_advertiser_specialty ganha um terceiro parâmetro opcional,
--    p_sensitive_consent boolean default false: declarar um item de categoria
--    'sexual_life' ou 'gender_identity' exige explicitamente p_sensitive_consent=true,
--    senão falha com '42501'. Isso é reforço técnico (não só UI) do pedido de
--    "consentimento específico e destacado" -- um front que chamar a função do jeito
--    antigo (2 argumentos) continua funcionando normalmente para os itens não sensíveis,
--    mas nunca ativa um item sensível por engano/reaproveitamento de código.
--
-- O que NÃO muda: sc_admin_specialty_queue, sc_admin_decide_specialty (moderação
-- staff+aal2 já genérica, reaproveitada sem alteração para os 9 novos itens),
-- sc_race_color_options, toda a proteção de etnia (#6/#9/#52), o filtro público de
-- etnia (continua não implementado, mesma recomendação jurídica já registrada em
-- 20261224170000), ProntoID (não tocado), e nenhum dado pessoal passa a ser logado em
-- mensagem de erro (todas as exceptions usam apenas specialty_id, nunca valor
-- declarado ou identificador de usuário).
--
-- Por que sc_is_verified_subscriber() e não ProntoID: é o mecanismo de verificação de
-- idade/identidade já em produção desde o #44/#45 (revisão documental por staff via
-- sc_identity_reviews), não um campo de UI. ProntoID (#28) está em arquivo mas
-- explicitamente desligado da aplicação e não deve ser ativado por esta tarefa.
--
-- Pendências jurídicas/técnicas que este arquivo NÃO resolve (fora do escopo técnico
-- de uma migration; registradas também em memory/CLAUDE_LOG.md e no comentário da
-- issue #52):
--  a) Base legal formal (LGPD art. 11) e eventual RIPD para o tratamento de "dado
--     referente à vida sexual" (categoria sexual_life) e de identidade de gênero
--     autodeclarada (categoria gender_identity) -- decisão jurídica/DPO, não técnica.
--  b) sc_identity_reviews (reaproveitado aqui) não tem expiração: uma vez verificado,
--     o assinante permanece "elegível" indefinidamente neste desenho. Se Max/jurídico
--     quiser reverificação periódica, é uma decisão de produto separada, não implementada.
--  c) Critério de moderação para staff ao revisar itens de vida sexual/identidade de
--     gênero (o quê aprovar/rejeitar e por quê) é política, não algo que o código force.
--  d) Front (Codex): precisa renderizar o estado "elegibilidade exigida" (42501) e a
--     tela de consentimento específico/destacado para sexual_life/gender_identity antes
--     de chamar sc_set_advertiser_specialty com p_sensitive_consent=true -- contrato
--     documentado aqui, implementação é do Codex.
--  e) "Não inferir orientação/identidade por outros campos" é uma política de
--     engenharia (nenhum código deste projeto deve cruzar profile_category/race_color
--     com atendo_mulheres/atendo_casais/homem_trans para inferir orientação ou
--     identidade), não uma constraint de banco -- nenhuma função deste arquivo faz essa
--     correlação, e nenhuma deveria ser adicionada depois sem decisão explícita.

alter table public.sc_specialty_options
 add column if not exists category text not null default 'standard'
  check (category in ('standard','service_logistics','sexual_life','gender_identity')),
 add column if not exists access_tier text not null default 'public'
  check (access_tier in ('public','eligible_only'));

insert into public.sc_specialty_options (id, label, active, sort_order, category, access_tier) values
 ('brotheragem', 'Brotheragem', true, 1, 'sexual_life', 'eligible_only'),
 ('beijo_na_boca', 'Beijo na boca', true, 2, 'sexual_life', 'eligible_only'),
 ('podo', 'Podo (trampling, footjob, dirty feet)', true, 3, 'sexual_life', 'eligible_only'),
 ('bdsm', 'BDSM', true, 4, 'sexual_life', 'eligible_only'),
 ('ator_porno', 'Ator pornô', true, 5, 'sexual_life', 'eligible_only'),
 ('homem_trans', 'Homem Trans', true, 6, 'gender_identity', 'eligible_only'),
 ('atendo_em_dupla', 'Atendo em dupla', true, 7, 'service_logistics', 'eligible_only'),
 ('atendo_mulheres', 'Atendo mulheres', true, 8, 'service_logistics', 'eligible_only'),
 ('atendo_casais', 'Atendo Casais', true, 9, 'service_logistics', 'eligible_only')
on conflict (id) do update set
 label = excluded.label, active = true, sort_order = excluded.sort_order,
 category = excluded.category, access_tier = excluded.access_tier;

-- 6 itens já aprovados: access_tier explicitamente 'public' (já é o default da coluna,
-- esta atualização só documenta a intenção e protege contra uma mudança futura do
-- default da coluna alterar o comportamento deles sem querer).
update public.sc_specialty_options
set category = 'standard', access_tier = 'public'
where id in ('cartoes','massoterapia','venda_conteudo','atendimento_24h','viajo_ate_voce','vou_a_sua_casa');

drop function if exists public.sc_catalog_specialty_options();
create function public.sc_catalog_specialty_options()
returns table (id text, label text, access_tier text)
language sql stable security definer set search_path = ''
as $$
 select id, label, access_tier from public.sc_specialty_options
 where active
 order by sort_order nulls last, label
$$;
revoke all on function public.sc_catalog_specialty_options() from public;
grant execute on function public.sc_catalog_specialty_options() to anon, authenticated;

create or replace function public.sc_catalog_specialty_match(p_specialty_id text)
returns table (advertiser_id uuid)
language plpgsql stable security definer set search_path = ''
as $$
declare
 v_tier text;
begin
 select access_tier into v_tier
 from public.sc_specialty_options
 where id = p_specialty_id and active;

 if v_tier is null then
  raise exception 'unknown or inactive specialty %', p_specialty_id using errcode = '22023';
 end if;

 if v_tier = 'eligible_only'
    and not (auth.uid() is not null and public.sc_is_verified_subscriber())
 then
  raise exception 'eligibility required for specialty %', p_specialty_id using errcode = '42501';
 end if;

 return query
 select distinct s.user_id
 from public.sc_advertiser_specialties s
 join public.sc_public_listings l on l.advertiser_id = s.user_id and l.published
 join public.sc_specialty_options o on o.id = s.specialty_id and o.active
 where s.status = 'approved' and s.specialty_id = p_specialty_id;
end;
$$;
revoke all on function public.sc_catalog_specialty_match(text) from public;
grant execute on function public.sc_catalog_specialty_match(text) to anon, authenticated;

create or replace function public.sc_catalog_specialty_matches(p_specialty_ids text[])
returns table (advertiser_id uuid)
language plpgsql stable security definer set search_path = ''
as $$
declare
 v_viewer_eligible boolean := auth.uid() is not null and public.sc_is_verified_subscriber();
begin
 if p_specialty_ids is null or array_length(p_specialty_ids, 1) is null then
  raise exception 'invalid specialty list' using errcode = '22023';
 end if;
 if exists (
  select 1 from unnest(p_specialty_ids) as x(id)
  where not exists (select 1 from public.sc_specialty_options where id = x.id and active)
 ) then
  raise exception 'unknown or inactive specialty in list' using errcode = '22023';
 end if;
 if not v_viewer_eligible and exists (
  select 1 from public.sc_specialty_options
  where id = any(p_specialty_ids) and access_tier = 'eligible_only'
 ) then
  raise exception 'eligibility required for one or more specialties in list' using errcode = '42501';
 end if;

 return query
 select distinct s.user_id
 from public.sc_advertiser_specialties s
 join public.sc_public_listings l on l.advertiser_id = s.user_id and l.published
 join public.sc_specialty_options o on o.id = s.specialty_id and o.active
 where s.status = 'approved' and s.specialty_id = any(p_specialty_ids);
end;
$$;
revoke all on function public.sc_catalog_specialty_matches(text[]) from public;
grant execute on function public.sc_catalog_specialty_matches(text[]) to anon, authenticated;

drop function if exists public.sc_set_advertiser_specialty(text, boolean);
create function public.sc_set_advertiser_specialty(
 p_specialty_id text, p_declared boolean, p_sensitive_consent boolean default false
)
returns void language plpgsql security definer set search_path=''
as $$
declare
 v_category text;
begin
 if auth.uid() is null then raise exception 'authentication required' using errcode='42501'; end if;
 if p_declared then
  select category into v_category
  from public.sc_specialty_options where id=p_specialty_id and active;
  if v_category is null then
   raise exception 'unknown or inactive specialty %',p_specialty_id using errcode='22023';
  end if;
  if v_category in ('sexual_life','gender_identity') and not coalesce(p_sensitive_consent,false) then
   raise exception 'explicit sensitive-data consent required for specialty %',p_specialty_id using errcode='42501';
  end if;
  insert into public.sc_advertiser_specialties(user_id,specialty_id,status,consented_at)
   values (auth.uid(),p_specialty_id,'pending',now())
   on conflict (user_id,specialty_id) do update
    set status='pending',consented_at=now(),decided_at=null,decided_by=null
    where sc_advertiser_specialties.status<>'approved';
 else
  delete from public.sc_advertiser_specialties where user_id=auth.uid() and specialty_id=p_specialty_id;
 end if;
end;
$$;
revoke all on function public.sc_set_advertiser_specialty(text,boolean,boolean) from public;
grant execute on function public.sc_set_advertiser_specialty(text,boolean,boolean) to authenticated;

drop function if exists public.sc_my_advertiser_specialties();
create function public.sc_my_advertiser_specialties()
returns table(specialty_id text,label text,status text,category text,access_tier text)
language sql stable security definer set search_path=''
as $$
 select s.specialty_id,o.label,s.status,o.category,o.access_tier
 from public.sc_advertiser_specialties s
 join public.sc_specialty_options o on o.id=s.specialty_id
 where s.user_id=auth.uid()
$$;
revoke all on function public.sc_my_advertiser_specialties() from public;
grant execute on function public.sc_my_advertiser_specialties() to authenticated;
