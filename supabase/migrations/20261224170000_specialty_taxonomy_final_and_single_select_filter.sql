-- #52: taxonomia definitiva de especialidades (substitui os 4 placeholders sintéticos do
-- #48) e contrato de filtragem segura por seleção única no catálogo público. Também cobre
-- a revisão de privacidade de etnia pedida na mesma issue -- sem alterar nenhuma proteção
-- de dado sensível já existente desde o #6/#9 (race_color continua sem SELECT para
-- anon/authenticated fora do caminho já aprovado e consent-gated).
--
-- Lista de referência aprovada por Max (15 rótulos, último comentário da issue #52):
-- Aceito cartões; Massoterapia; Só brotheragem sem penetração; Beijo na boca; Venda de
-- conteúdo; 24 horas; Viajo até você; Atendo em dupla; Atendo mulheres; Casais; Podo
-- (trampling, footjob, dirty feet); Vou à sua casa; BDSM; Ator pornô; Sou homem trans.
--
-- Classificação de privacidade desta rodada (racional completo no comentário final do
-- arquivo): 6 itens incorporados agora (atributos de serviço/logística, sem conteúdo de
-- orientação sexual, prática sexual ou identidade de gênero); 3 itens deixados de fora,
-- não incorporados nem como placeholder inativo, por exigirem revisão específica de
-- produto/privacidade antes de qualquer decisão técnica; 6 itens excluídos desta taxonomia
-- por descreverem prática sexual, vida sexual ou identidade de gênero -- dado sensível que
-- a issue #48 já pedia para manter fora desta tabela.

-- 1. Desativa os 4 placeholders do #48 em vez de apagá-los (evita violar a FK de
-- sc_advertiser_specialties caso exista alguma declaração antiga; a leitura pública e
-- sc_set_advertiser_specialty já filtram por active, então deixam de aparecer no catálogo e
-- deixam de poder ser declarados de novo).
update public.sc_specialty_options
set active = false
where id in ('viagens', 'eventos', 'day_use', 'jantar');

-- 2. Taxonomia definitiva: só os 6 itens já avaliados como não sensíveis nesta rodada.
insert into public.sc_specialty_options (id, label) values
 ('cartoes', 'Aceito cartões'),
 ('massoterapia', 'Massoterapia'),
 ('venda_conteudo', 'Venda de conteúdo'),
 ('atendimento_24h', 'Atendimento 24 horas'),
 ('viajo_ate_voce', 'Viajo até você'),
 ('vou_a_sua_casa', 'Vou à sua casa')
on conflict (id) do update set label = excluded.label, active = true;

-- 3. Contrato de filtragem segura por seleção única: nova função que só aceita um único id
-- de especialidade (não um array), para o filtro público do catálogo. A declaração do
-- próprio acompanhante no painel continua múltipla e inalterada
-- (sc_set_advertiser_specialty / sc_my_advertiser_specialties / sc_admin_decide_specialty).
-- A função anterior, sc_catalog_specialty_matches(text[]), é mantida por compatibilidade
-- só até o Codex migrar #53/PR #54 para esta nova função (hoje ele já chama a antiga com um
-- array de um elemento só, o que funciona mas não documenta a seleção única no tipo da
-- própria função) -- recomenda-se removê-la depois, para não reabrir a possibilidade de
-- seleção múltipla no filtro público por engano em uma mudança futura.
create function public.sc_catalog_specialty_match(p_specialty_id text)
returns table (advertiser_id uuid)
language sql stable security definer set search_path = ''
as $$
 select distinct s.user_id
 from public.sc_advertiser_specialties s
 join public.sc_public_listings l on l.advertiser_id = s.user_id and l.published
 where s.status = 'approved' and s.specialty_id = p_specialty_id
$$;
revoke all on function public.sc_catalog_specialty_match(text) from public;
grant execute on function public.sc_catalog_specialty_match(text) to anon, authenticated;

-- 4. Contrato de opções de etnia (cor ou raça) para o formulário de cadastro: só expõe os
-- rótulos já aprovados, para o front não duplicar a lista separadamente do banco. Não cria
-- nem muda nenhum valor armazenável -- os 5 valores continuam exatamente os protegidos
-- desde a migration 20261215050228 (CHECK constraint de sc_public_listings.race_color) e
-- toda a cadeia de consentimento/moderação/revogação de 20261220223010 e
-- 20261220235900 permanece intocada.
--
-- "Prefiro não informar" (pedido de Max no cadastro) NÃO é um valor armazenado: é a
-- ausência de consentimento/valor, igual à semântica de "Todos" no filtro já usada no
-- catálogo (ausência de seleção, não valor persistido). Ao selecioná-lo, o front não deve
-- chamar sc_set_advertiser_sensitive_attribute para race_color; se já havia consentimento
-- anterior, deve revogá-lo com sc_set_sensitive_attribute_consent('race_color', false), que
-- já limpa o valor pendente e o publicado pelo caminho existente.
create function public.sc_race_color_options()
returns table (id text, label text)
language sql stable security definer set search_path = ''
as $$
 select * from (values
  ('Branca', 'Branca'),
  ('Preta', 'Preta'),
  ('Parda', 'Parda'),
  ('Amarela', 'Amarela'),
  ('Indígena', 'Indígena')
 ) as t (id, label)
$$;
revoke all on function public.sc_race_color_options() from public;
grant execute on function public.sc_race_color_options() to anon, authenticated;

-- NOTA DE PRIVACIDADE (classificação item a item dos 15 rótulos aprovados por Max):
--
-- Incorporados agora (atributo de serviço/logística/pagamento, sem orientação sexual,
-- prática sexual ou identidade de gênero):
--  - "Aceito cartões": forma de pagamento aceita.
--  - "Massoterapia": tipo de serviço.
--  - "Venda de conteúdo": oferta comercial (venda de fotos/vídeos), não descreve um ato
--    sexual específico.
--  - "24 horas": disponibilidade de atendimento.
--  - "Viajo até você" / "Vou à sua casa": logística de deslocamento (mesma família de
--    "disponível para viagens", já removida como placeholder e substituída por estes dois
--    rótulos mais específicos da referência aprovada).
--
-- Deixados de fora, exigem revisão específica de produto/privacidade antes de qualquer
-- decisão técnica (não incorporados nem como placeholder inativo nesta rodada):
--  - "Atendo em dupla": configuração de atendimento com outra pessoa; pode ser só um
--    atributo de serviço, mas está perto o bastante de descrever quem participa do
--    atendimento para merecer uma decisão de produto explícita antes de publicar.
--  - "Atendo mulheres": descreve o gênero do(a) cliente atendido -- para quem já tem
--    profile_category próprio, isso pode revelar orientação sexual por inferência; precisa
--    de decisão explícita sobre se/como tratar como dado sensível antes de qualquer
--    implementação.
--  - "Casais": descreve configuração de cliente atendido; risco menor que o item anterior,
--    mas na mesma família de "quem é atendido" -- mesma recomendação.
--
-- Excluídos desta taxonomia (descrevem prática sexual, vida sexual ou identidade de
-- gênero -- dado sensível que a issue #48 já pedia para manter fora desta tabela; nenhum
-- deles foi inserido, nem inativo, nem em nenhuma outra tabela nesta rodada):
--  - "Só brotheragem sem penetração", "Beijo na boca", "Podo (trampling, footjob, dirty
--    feet)", "BDSM": descrevem prática sexual/fetiche especificamente.
--  - "Ator pornô": informação ligada a atividade sexual/conteúdo adulto profissional.
--  - "Sou homem trans": identidade de gênero em primeira pessoa (dado sensível análogo ao
--    já protegido em profile_category, mas mais específico do que seu CHECK atual -- exige
--    decisão de produto própria sobre como/se declarar, não foi adicionado a nada aqui).
--
-- Filtro público de etnia (cor ou raça): avaliado e NÃO implementado nesta rodada, por
-- pedido explícito de Max ("manter desabilitado até contrato e testes de privacidade
-- aprovados"). Além da questão técnica de consentimento (já resolvida desde o #6), um
-- filtro de busca pública por raça levanta um problema de propósito/finalidade que nenhum
-- contrato técnico resolve sozinho: a LGPD (art. 11) proíbe o tratamento de dado sensível
-- para fins discriminatórios ilícitos ou abusivos, e permitir que qualquer visitante filtre
-- o catálogo por raça é, em si, um uso com risco real de discriminação -- diferente de
-- apenas proteger o dado com consentimento/RLS. Recomendação: não construir essa função de
-- filtro sem uma decisão explícita de produto/jurídico do Max sobre finalidade e
-- elegibilidade, separada da aprovação técnica de privacidade já dada para a
-- autodeclaração em si.
