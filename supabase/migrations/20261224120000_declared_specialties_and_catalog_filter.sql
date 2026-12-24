-- #48: especialidades declaradas pelo acompanhante, com consentimento/moderação e filtragem
-- múltipla no catálogo. Taxonomia fechada e não sensível (sem identidade de gênero, orientação
-- sexual ou práticas sexuais) — ver nota de produto no final deste arquivo.

create table public.sc_specialty_options(
 id text primary key check (id ~ '^[a-z][a-z0-9_]{1,39}$'),
 label text not null check (char_length(label) between 1 and 60),
 active boolean not null default true
);
alter table public.sc_specialty_options enable row level security;
create policy sc_specialty_options_public_read on public.sc_specialty_options
 for select to anon,authenticated using (active);
grant select on public.sc_specialty_options to anon,authenticated;

-- Placeholders sintéticos de característica/disponibilidade, não sensíveis, apenas para destravar
-- testes e a integração do Codex. Lista final de taxonomia é decisão de produto do Max, pendente.
insert into public.sc_specialty_options(id,label) values
 ('viagens','Disponível para viagens'),
 ('eventos','Acompanhante para eventos'),
 ('day_use','Day use'),
 ('jantar','Jantar a dois');

create table public.sc_advertiser_specialties(
 user_id uuid not null references auth.users(id) on delete cascade,
 specialty_id text not null references public.sc_specialty_options(id),
 status text not null default 'pending' check (status in ('pending','approved','rejected')),
 consented_at timestamptz not null default now(),
 created_at timestamptz not null default now(),
 decided_at timestamptz,
 decided_by uuid references auth.users(id),
 primary key (user_id,specialty_id)
);
alter table public.sc_advertiser_specialties enable row level security;
-- Leitura pública direta apenas do que já foi aprovado e pertence a um perfil publicado
-- (mesmo nível de exposição de sc_public_listings; não há dado sensível de armazenamento aqui).
create policy sc_advertiser_specialties_public_read on public.sc_advertiser_specialties
 for select to anon,authenticated using (
  status='approved' and exists (
   select 1 from public.sc_public_listings l
   where l.advertiser_id=sc_advertiser_specialties.user_id and l.published
  )
 );
grant select on public.sc_advertiser_specialties to anon,authenticated;
-- Sem policy de insert/update/delete: toda escrita passa pelas funções abaixo.

-- Declarar é o próprio consentimento deste titular para este valor (revogar = remover a linha,
-- apagando pendente/aprovação juntos — mesma semântica de remoção imediata usada no #44).
create function public.sc_set_advertiser_specialty(p_specialty_id text,p_declared boolean)
returns void language plpgsql security definer set search_path=''
as $$
begin
 if auth.uid() is null then raise exception 'authentication required' using errcode='42501'; end if;
 if p_declared then
  if not exists (select 1 from public.sc_specialty_options where id=p_specialty_id and active) then
   raise exception 'unknown or inactive specialty %',p_specialty_id using errcode='22023';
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
revoke all on function public.sc_set_advertiser_specialty(text,boolean) from public;
grant execute on function public.sc_set_advertiser_specialty(text,boolean) to authenticated;

create function public.sc_my_advertiser_specialties()
returns table(specialty_id text,label text,status text)
language sql stable security definer set search_path=''
as $$
 select s.specialty_id,o.label,s.status
 from public.sc_advertiser_specialties s
 join public.sc_specialty_options o on o.id=s.specialty_id
 where s.user_id=auth.uid()
$$;
revoke all on function public.sc_my_advertiser_specialties() from public;
grant execute on function public.sc_my_advertiser_specialties() to authenticated;

create function public.sc_admin_specialty_queue()
returns table(user_id uuid,specialty_id text,label text,created_at timestamptz)
language sql stable security definer set search_path=''
as $$
 select s.user_id,s.specialty_id,o.label,s.created_at
 from public.sc_advertiser_specialties s
 join public.sc_specialty_options o on o.id=s.specialty_id
 where coalesce(auth.jwt()->>'aal','')='aal2' and public.sc_is_staff() and s.status='pending'
 order by s.created_at asc
$$;
revoke all on function public.sc_admin_specialty_queue() from public;
grant execute on function public.sc_admin_specialty_queue() to authenticated;

create function public.sc_admin_decide_specialty(p_user_id uuid,p_specialty_id text,p_decision text)
returns void language plpgsql security definer set search_path=''
as $$
begin
 if coalesce(auth.jwt()->>'aal','')<>'aal2' or not public.sc_is_staff() then
  raise exception 'staff aal2 required' using errcode='42501';
 end if;
 if p_decision not in ('approved','rejected') then
  raise exception 'invalid decision %',p_decision using errcode='22023';
 end if;
 update public.sc_advertiser_specialties
  set status=p_decision,decided_at=now(),decided_by=auth.uid()
  where user_id=p_user_id and specialty_id=p_specialty_id;
 if not found then raise exception 'declared specialty not found' using errcode='22023'; end if;
end;
$$;
revoke all on function public.sc_admin_decide_specialty(uuid,text,text) from public;
grant execute on function public.sc_admin_decide_specialty(uuid,text,text) to authenticated;

-- Opções de filtro visíveis no catálogo (todas as ativas; contagem real de uso não é fornecida).
create function public.sc_catalog_specialty_options()
returns table(id text,label text)
language sql stable security definer set search_path=''
as $$ select id,label from public.sc_specialty_options where active order by label $$;
revoke all on function public.sc_catalog_specialty_options() from public;
grant execute on function public.sc_catalog_specialty_options() to anon,authenticated;

-- Filtragem múltipla (OR/"qualquer uma das selecionadas"): retorna os advertiser_id com ao menos
-- uma das especialidades aprovadas pedidas, para o front cruzar com seus outros filtros já
-- existentes (igual ao padrão .in('advertiser_id', ids) já usado em assets/js/app.js).
create function public.sc_catalog_specialty_matches(p_specialty_ids text[])
returns table(advertiser_id uuid)
language sql stable security definer set search_path=''
as $$
 select distinct s.user_id
 from public.sc_advertiser_specialties s
 join public.sc_public_listings l on l.advertiser_id=s.user_id and l.published
 where s.status='approved' and s.specialty_id=any(p_specialty_ids)
$$;
revoke all on function public.sc_catalog_specialty_matches(text[]) from public;
grant execute on function public.sc_catalog_specialty_matches(text[]) to anon,authenticated;

-- NOTA DE PRODUTO (não decisão técnica): a taxonomia acima contém apenas 4 valores de exemplo,
-- sintéticos, para viabilizar teste/integração. A lista real de especialidades, e qualquer
-- expansão futura, é decisão de produto/privacidade do Max — este arquivo não presume aprovação
-- de valores além desses placeholders e não inclui identidade de gênero, orientação sexual,
-- práticas sexuais ou qualquer atributo sensível equivalente, conforme pedido na issue #48.
