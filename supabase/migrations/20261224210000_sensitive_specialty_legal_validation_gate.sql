-- #52/#53: bloqueio preventivo, em nível de banco, contra o processamento real de
-- dado sensível (vida sexual, identidade de gênero) antes da validação jurídica
-- (LGPD art. 11) ser concluída por Max/DPO.
--
-- Motivação: a homologação já registrada em memory/CLAUDE_LOG.md (rodadas de
-- homologação da PR #57, 24/12/2026) identificou e documentou que a única barreira
-- existente contra o uso real dos itens de categoria sexual_life/gender_identity era
-- dupla, mas nenhuma das duas era um bloqueio de banco: (1) a UI do frontend desligada
-- via SENSITIVE_DECLARATIONS_ENABLED=false, e (2) a exigência de moderação humana antes
-- de qualquer publicação. Isso significa que, aplicada a migration 20261224200000,
-- qualquer chamada direta à RPC sc_set_advertiser_specialty (contornando o frontend,
-- ex.: via curl/Postman com um JWT válido) já gravaria uma declaração real de dado
-- sensível em status 'pending' no banco -- e, uma vez pendente, nada impedia um staff
-- de aprová-la com sc_admin_decide_specialty, publicando-a de fato. Isso é tratamento
-- real de dado sensível (LGPD art. 5º II / art. 11), mesmo sem exposição pública, e a
-- migration 20261224200000 não fechava essa lacuna sozinha. Esta migration fecha.
--
-- O que este arquivo faz:
-- 1. Nova função sc_sensitive_specialty_declarations_enabled() -- interruptor único,
--    hardcoded para `false`. É a trava de verdade: para habilitar, uma migration
--    futura precisa substituí-la por `true` explicitamente, depois de decisão jurídica
--    de Max/DPO -- nunca uma UPDATE casual numa tabela de config, para que qualquer
--    mudança de estado fique registrada como código versionado, revisável e datado.
-- 2. sc_set_advertiser_specialty (mesma assinatura, (text,boolean,boolean)) passa a
--    recusar (42501) qualquer tentativa de declarar (p_declared=true) um item de
--    categoria sexual_life/gender_identity enquanto o interruptor acima for false --
--    mesmo com p_sensitive_consent=true e mesmo que o chamador contorne completamente
--    o frontend. Revogar (p_declared=false) nunca é bloqueado por este gate.
-- 3. sc_admin_decide_specialty (mesma assinatura, (uuid,text,text)) passa a recusar
--    (42501) aprovar (p_decision='approved') uma declaração de categoria sexual_life/
--    gender_identity enquanto o interruptor for false -- fecha a lacuna mesmo para uma
--    linha pendente que já exista por algum outro caminho (ex.: inserida antes desta
--    migration, ou por uma chamada direta anterior à RPC). Rejeitar (p_decision=
--    'rejected') continua permitido sempre, para qualquer categoria -- nunca resulta em
--    exposição e staff precisa poder limpar uma fila pendente indevida.
--
-- O que NÃO muda: os itens de categoria 'standard'/'service_logistics' (incluindo os 6
-- já públicos e os 3 de logística de atendimento incorporados em 20261224200000 por
-- decisão de produto de Max documentada no próprio arquivo -- "Atendo em dupla",
-- "Atendo mulheres", "Atendo Casais") não são afetados por este gate -- ele só olha
-- category in ('sexual_life','gender_identity'). sc_catalog_specialty_match/matches,
-- sc_my_advertiser_specialties, sc_catalog_specialty_options, sc_race_color_options e
-- toda a proteção de etnia continuam exatamente como estavam. Nenhum dado pessoal
-- passa a ser logado em mensagem de erro.
--
-- Fora do escopo técnico desta migration (decisão de Max/jurídico, não técnica): os 3
-- itens "Atendo em dupla"/"Atendo mulheres"/"Atendo Casais" foram classificados como
-- service_logistics (não sexual_life/gender_identity) em 20261224200000, por decisão
-- de produto de Max registrada no cabeçalho daquele arquivo ("ORDEM DE MAX" na issue
-- #52 + confirmação direta na sessão) -- essa classificação já existe no código hoje;
-- se ela ainda precisa de revisão adicional (ex.: a preocupação já registrada sobre
-- "Atendo mulheres" revelar orientação por inferência cruzada com profile_category)
-- é uma decisão de produto/jurídica de Max, não algo que esta migration decida ou
-- reavalie.
--
-- Quando a validação jurídica (LGPD art. 11 / eventual RIPD) estiver concluída, uma
-- migration futura troca sc_sensitive_specialty_declarations_enabled() para `true` --
-- só então os itens de sexual_life/gender_identity passam a aceitar novas declarações
-- e aprovações reais.

create or replace function public.sc_sensitive_specialty_declarations_enabled()
returns boolean
language sql immutable
as $$ select false $$;
revoke all on function public.sc_sensitive_specialty_declarations_enabled() from public;
grant execute on function public.sc_sensitive_specialty_declarations_enabled() to anon, authenticated;

create or replace function public.sc_set_advertiser_specialty(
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
  if v_category in ('sexual_life','gender_identity') then
   if not coalesce(p_sensitive_consent,false) then
    raise exception 'explicit sensitive-data consent required for specialty %',p_specialty_id using errcode='42501';
   end if;
   if not public.sc_sensitive_specialty_declarations_enabled() then
    raise exception 'sensitive specialty declarations are disabled pending legal validation' using errcode='42501';
   end if;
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

create or replace function public.sc_admin_decide_specialty(p_user_id uuid,p_specialty_id text,p_decision text)
returns void language plpgsql security definer set search_path=''
as $$
declare
 v_category text;
begin
 if coalesce(auth.jwt()->>'aal','')<>'aal2' or not public.sc_is_staff() then
  raise exception 'staff aal2 required' using errcode='42501';
 end if;
 if p_decision not in ('approved','rejected') then
  raise exception 'invalid decision %',p_decision using errcode='22023';
 end if;
 if p_decision='approved' then
  select category into v_category from public.sc_specialty_options where id=p_specialty_id;
  if v_category in ('sexual_life','gender_identity') and not public.sc_sensitive_specialty_declarations_enabled() then
   raise exception 'approval of sensitive specialty % is disabled pending legal validation',p_specialty_id using errcode='42501';
  end if;
 end if;
 update public.sc_advertiser_specialties
  set status=p_decision,decided_at=now(),decided_by=auth.uid()
  where user_id=p_user_id and specialty_id=p_specialty_id;
 if not found then raise exception 'declared specialty not found' using errcode='22023'; end if;
end;
$$;
revoke all on function public.sc_admin_decide_specialty(uuid,text,text) from public;
grant execute on function public.sc_admin_decide_specialty(uuid,text,text) to authenticated;
