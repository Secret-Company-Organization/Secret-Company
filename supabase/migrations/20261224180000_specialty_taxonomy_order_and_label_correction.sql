-- #52: correção registrada por Max em 24/12/2026 (comentário "Lista e ordem definitivas
-- corrigidas por Max"), substitui a referência anterior. Classificação de privacidade já
-- aprovada não muda: os 9 itens ainda não incorporados (Brotheragem, Beijo na boca, Podo
-- (trampling, footjob, dirty feet), BDSM, Ator pornô, Homem Trans, Atendo em dupla, Atendo
-- mulheres, Atendo Casais) continuam bloqueados no frontend até contrato seguro -- nenhum
-- deles foi inserido aqui, nem inativo, em nenhuma tabela.
--
-- Só dois ajustes nos 6 itens já aprovados em 20261224170000:
--  1. Rótulo do id já aprovado `vou_a_sua_casa` passa de "Vou à sua casa" para
--     "A Domicílio" (ortografia normalizada pela referência) -- o id não muda, para
--     preservar qualquer declaração já feita contra ele (é referenciado por FK em
--     sc_advertiser_specialties).
--  2. Ordem de exibição passa a seguir a posição de cada item na referência aprovada
--     (10 a 15 na lista de 15 da issue #52), em vez da ordem alfabética usada antes.

alter table public.sc_specialty_options
 add column if not exists sort_order int;

update public.sc_specialty_options
set label = 'A Domicílio'
where id = 'vou_a_sua_casa';

update public.sc_specialty_options as o
set sort_order = v.sort_order
from (values
 ('cartoes', 10),
 ('massoterapia', 11),
 ('venda_conteudo', 12),
 ('atendimento_24h', 13),
 ('viajo_ate_voce', 14),
 ('vou_a_sua_casa', 15)
) as v(id, sort_order)
where o.id = v.id;

-- Contrato (sc_catalog_specialty_options) sem mudança de assinatura: só passa a ordenar
-- por sort_order (posição da referência aprovada) em vez de ordem alfabética; itens sem
-- sort_order definido (nenhum ativo hoje) ficam por último, pelo rótulo.
create or replace function public.sc_catalog_specialty_options()
returns table (id text, label text)
language sql stable security definer set search_path = ''
as $$
 select id, label from public.sc_specialty_options
 where active
 order by sort_order nulls last, label
$$;
revoke all on function public.sc_catalog_specialty_options() from public;
grant execute on function public.sc_catalog_specialty_options() to anon, authenticated;
