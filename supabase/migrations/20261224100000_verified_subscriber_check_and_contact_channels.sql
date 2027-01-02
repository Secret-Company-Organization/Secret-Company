-- #44: contatos externos opcionais (WhatsApp/Telegram) com consentimento e moderação.
-- Também cria sc_is_verified_subscriber(), checagem compartilhada reutilizada pelo #45.

-- Centraliza a checagem já feita em JS (apps/api/server.js: verified()) para uso em SQL.
create function public.sc_is_verified_subscriber()
returns boolean
language sql stable security definer set search_path=''
as $$
 select coalesce((
  select r.age_verified and r.identity_verified and r.verified_at is not null
  from public.sc_identity_reviews r
  where r.user_id=auth.uid()
 ),false)
$$;
revoke all on function public.sc_is_verified_subscriber() from public;
grant execute on function public.sc_is_verified_subscriber() to authenticated;

create table public.sc_advertiser_contact_channels(
 user_id uuid not null references auth.users(id) on delete cascade,
 channel text not null check (channel in ('whatsapp','telegram')),
 pending_handle text,
 published_handle text,
 consented_at timestamptz,
 published_at timestamptz,
 published_by uuid references auth.users(id),
 updated_at timestamptz not null default now(),
 primary key (user_id,channel)
);
alter table public.sc_advertiser_contact_channels enable row level security;
-- Nenhuma policy: toda leitura/escrita passa pelas funções abaixo (security definer).

-- Dígitos puros com DDI, 8 a 15 dígitos (E.164 sem '+'), nunca URL.
create function public.sc_valid_whatsapp_handle(p_handle text)
returns boolean language sql immutable set search_path=''
as $$ select p_handle ~ '^[1-9][0-9]{7,14}$' $$;

-- Usuário Telegram público: 5 a 32 chars, letras/números/underscore, não começa com número.
create function public.sc_valid_telegram_handle(p_handle text)
returns boolean language sql immutable set search_path=''
as $$ select p_handle ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$' $$;

-- Grava o valor declarado (pendente de aprovação). Exige consentimento já concedido para o canal.
create function public.sc_set_advertiser_contact_channel(p_channel text,p_handle text)
returns void language plpgsql security definer set search_path=''
as $$
begin
 if auth.uid() is null then raise exception 'authentication required' using errcode='42501'; end if;
 if p_channel not in ('whatsapp','telegram') then
  raise exception 'invalid channel %',p_channel using errcode='22023';
 end if;
 if p_channel='whatsapp' and not public.sc_valid_whatsapp_handle(p_handle) then
  raise exception 'invalid whatsapp handle' using errcode='22023';
 end if;
 if p_channel='telegram' and not public.sc_valid_telegram_handle(p_handle) then
  raise exception 'invalid telegram handle' using errcode='22023';
 end if;
 update public.sc_advertiser_contact_channels
  set pending_handle=p_handle,updated_at=now()
  where user_id=auth.uid() and channel=p_channel and consented_at is not null;
 if not found then
  raise exception 'consent required before setting %',p_channel using errcode='42501';
 end if;
end;
$$;
revoke all on function public.sc_set_advertiser_contact_channel(text,text) from public;
grant execute on function public.sc_set_advertiser_contact_channel(text,text) to authenticated;

-- Concede/revoga consentimento por canal. Revogar limpa pendente e publicado (remoção imediata).
create function public.sc_set_advertiser_contact_consent(p_channel text,p_consent boolean)
returns void language plpgsql security definer set search_path=''
as $$
begin
 if auth.uid() is null then raise exception 'authentication required' using errcode='42501'; end if;
 if p_channel not in ('whatsapp','telegram') then
  raise exception 'invalid channel %',p_channel using errcode='22023';
 end if;
 insert into public.sc_advertiser_contact_channels(user_id,channel)
  values (auth.uid(),p_channel) on conflict (user_id,channel) do nothing;
 if p_consent then
  update public.sc_advertiser_contact_channels
   set consented_at=now(),updated_at=now()
   where user_id=auth.uid() and channel=p_channel;
 else
  update public.sc_advertiser_contact_channels
   set consented_at=null,pending_handle=null,published_handle=null,
    published_at=null,published_by=null,updated_at=now()
   where user_id=auth.uid() and channel=p_channel;
 end if;
end;
$$;
revoke all on function public.sc_set_advertiser_contact_consent(text,boolean) from public;
grant execute on function public.sc_set_advertiser_contact_consent(text,boolean) to authenticated;

create function public.sc_my_contact_channels()
returns table(channel text,pending_handle text,published_handle text,consented_at timestamptz,published_at timestamptz)
language sql stable security definer set search_path=''
as $$
 select channel,pending_handle,published_handle,consented_at,published_at
 from public.sc_advertiser_contact_channels where user_id=auth.uid()
$$;
revoke all on function public.sc_my_contact_channels() from public;
grant execute on function public.sc_my_contact_channels() to authenticated;

create function public.sc_admin_contact_channel_queue()
returns table(user_id uuid,channel text,pending_handle text,consented_at timestamptz)
language sql stable security definer set search_path=''
as $$
 select user_id,channel,pending_handle,consented_at
 from public.sc_advertiser_contact_channels
 where coalesce(auth.jwt()->>'aal','')='aal2' and public.sc_is_staff()
 and pending_handle is not null and consented_at is not null
 and pending_handle is distinct from published_handle
$$;
revoke all on function public.sc_admin_contact_channel_queue() from public;
grant execute on function public.sc_admin_contact_channel_queue() to authenticated;

-- p_expected_handle trava contra corrida: só publica se o pendente não mudou desde a revisão (igual sc_admin_publish_advertiser_revision).
create function public.sc_admin_publish_contact_channel(p_user_id uuid,p_channel text,p_expected_handle text)
returns void language plpgsql security definer set search_path=''
as $$
begin
 if coalesce(auth.jwt()->>'aal','')<>'aal2' or not public.sc_is_staff() then
  raise exception 'staff aal2 required' using errcode='42501';
 end if;
 update public.sc_advertiser_contact_channels
  set published_handle=pending_handle,published_at=now(),published_by=auth.uid(),updated_at=now()
  where user_id=p_user_id and channel=p_channel and consented_at is not null
  and pending_handle is not null and pending_handle=p_expected_handle;
 if not found then
  raise exception 'pending value changed or consent revoked, re-check before publishing' using errcode='40001';
 end if;
end;
$$;
revoke all on function public.sc_admin_publish_contact_channel(uuid,text,text) from public;
grant execute on function public.sc_admin_publish_contact_channel(uuid,text,text) to authenticated;

-- Leitura pública: só assinante verificado e autenticado; retorna link pronto, nunca o valor bruto.
create function public.sc_public_contact_links(p_listing_id uuid)
returns table(channel text,link text)
language sql stable security definer set search_path=''
as $$
 select c.channel,
  case c.channel
   when 'whatsapp' then 'https://wa.me/'||c.published_handle
   when 'telegram' then 'https://t.me/'||c.published_handle
  end
 from public.sc_public_listings l
 join public.sc_advertiser_contact_channels c on c.user_id=l.advertiser_id
 where l.id=p_listing_id and l.published and c.consented_at is not null
 and c.published_handle is not null and public.sc_is_verified_subscriber()
$$;
revoke all on function public.sc_public_contact_links(uuid) from public;
grant execute on function public.sc_public_contact_links(uuid) to authenticated;
