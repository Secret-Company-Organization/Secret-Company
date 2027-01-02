-- #52/#53: "SECRET COMPANY — AJUSTE FINAL DE TAXONOMIA" -- decisão definitiva de produto
-- de Max (issue #53): padroniza as quatro opções de modalidade de atendimento (público
-- atendido / forma de prestação do serviço -- não orientação sexual, identidade de
-- gênero, prática sexual ou preferência íntima), implementando a opção que faltava
-- (atendo_homens) e alinhando as outras três à configuração definitiva.
--
-- Migration só de dados (nenhuma função é redefinida): todas as funções que leem
-- category/access_tier de sc_specialty_options (sc_catalog_specialty_options,
-- sc_catalog_specialty_match/matches, sc_set_advertiser_specialty,
-- sc_admin_decide_specialty, sc_my_advertiser_specialties, o gate de
-- 20261224210000) já leem esses valores dinamicamente da tabela -- nenhuma tem um id
-- hardcoded que precise mudar. Migration anterior nenhuma foi editada.
--
-- O que muda:
-- 1. Nova linha `atendo_homens` ("Atendo homens") -- não existia em nenhum lugar do
--    código antes desta migration (confirmado por busca textual registrada em
--    memory/CLAUDE_LOG.md). category='service_logistics', access_tier='public'.
-- 2. `atendo_em_dupla`/`atendo_mulheres`/`atendo_casais`: category permanece
--    'service_logistics' (inalterado); access_tier muda de 'eligible_only' (herdado por
--    terem sido agrupados com os itens sensíveis em 20261224200000) para 'public' --
--    agora explicitamente confirmado por Max como modalidade comercial/operacional, sem
--    necessidade de login+verificação para aparecer no filtro público.
-- 3. Ordem de exibição das quatro, pela ordem exata que Max definiu: atendo_homens(1),
--    atendo_mulheres(2), atendo_casais(3), atendo_em_dupla(4) -- usando sort_order 7-10
--    (o grupo que antes ia de 7 a 9 com 3 itens agora tem 4). Os 6 itens públicos
--    pré-existentes (cartoes..vou_a_sua_casa) são deslocados de 10-15 para 11-16, na
--    mesma ordem relativa entre si, só para abrir espaço -- nenhum rótulo, id ou
--    comportamento deles muda. sexual_life (1-5) e gender_identity (6) não são tocados.
-- 4. Sem exigência de consentimento específico (`sc_set_advertiser_specialty` só exige
--    `p_sensitive_consent` para category in ('sexual_life','gender_identity') desde
--    20261224200000 -- 'service_logistics' nunca entrou nessa checagem, sem mudança
--    necessária aqui).
-- 5. Sem associação a orientação sexual/preferência íntima: nenhuma função deste
--    projeto cruza esses ids com profile_category/race_color (política de engenharia já
--    documentada desde 20261224200000, reconfirmada por busca textual nesta rodada).
-- 6. Fora do bloqueio preventivo de 20261224210000: esse gate só olha category in
--    ('sexual_life','gender_identity') -- 'service_logistics' nunca é avaliado por ele,
--    sem mudança necessária aqui.
-- 7. Seleção múltipla: já suportada sem nenhuma mudança -- cada especialidade é uma
--    linha independente em sc_advertiser_specialties (chave primária
--    (user_id,specialty_id)); um anunciante sempre pôde declarar qualquer combinação das
--    quatro (ou de qualquer outro item público) com chamadas independentes a
--    sc_set_advertiser_specialty, uma por item. Nada a mudar no banco para isso.
-- 8. Regras gerais de acesso, publicação e moderação preservadas: a listagem pública só
--    mostra um item depois de `status='approved'` por um staff via
--    sc_admin_decide_specialty (moderação staff+aal2, já genérica, reaproveitada sem
--    alteração) e de o anúncio estar publicado (join com sc_public_listings) -- exatamente
--    igual a todo outro item 'public'/'standard' já existente. Nenhuma política nova.

insert into public.sc_specialty_options (id, label, active, sort_order, category, access_tier)
values ('atendo_homens', 'Atendo homens', true, 7, 'service_logistics', 'public')
on conflict (id) do update set
 label = excluded.label, active = true, sort_order = excluded.sort_order,
 category = excluded.category, access_tier = excluded.access_tier;

update public.sc_specialty_options set sort_order = 8, access_tier = 'public'
where id = 'atendo_mulheres';
update public.sc_specialty_options set sort_order = 9, access_tier = 'public'
where id = 'atendo_casais';
update public.sc_specialty_options set sort_order = 10, access_tier = 'public'
where id = 'atendo_em_dupla';

update public.sc_specialty_options set sort_order = 11 where id = 'cartoes';
update public.sc_specialty_options set sort_order = 12 where id = 'massoterapia';
update public.sc_specialty_options set sort_order = 13 where id = 'venda_conteudo';
update public.sc_specialty_options set sort_order = 14 where id = 'atendimento_24h';
update public.sc_specialty_options set sort_order = 15 where id = 'viajo_ate_voce';
update public.sc_specialty_options set sort_order = 16 where id = 'vou_a_sua_casa';
