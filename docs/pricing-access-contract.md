# Contrato técnico — preços configuráveis, períodos de acesso e limites de destaque por estado

Proposta de contrato (#66, item 6). Nenhum valor financeiro definitivo, nenhuma migration
aplicada, nenhum gateway integrado — por ordem explícita desta rodada. Objetivo: deixar pronta
a forma (tabelas/RPCs de configuração e leitura), para Max preencher os números reais depois,
sem precisar de nova migration estrutural a cada ajuste de preço/prazo/limite.

**Atualização (Ordem 11, #66):** a tabela `sc_pricing_config` proposta abaixo já foi
implementada (ainda não aplicada em produção) em
`supabase/migrations/20261228130000_plan_tier_quota_infrastructure.sql`, com `tier` agora
referenciando o catálogo `sc_plan_tiers` (`gratuito`/`basico`/`premium`/`destaque`) em vez do
`CHECK` fixo em `('premium','destaque')` original — o `basico` entrou nesta rodada. O resto
deste documento (períodos de acesso, limites de destaque por estado) continua proposta, não
implementada. Ver `docs/v30-financial-integration-contract.md` para o contrato financeiro
completo da Ordem 11 (planos, carteira, cobranças, repasses, relatórios administrativos).

## Princípio geral
Preço, prazo e limite nunca são argumento de uma RPC chamada pelo cliente (mesmo bug já
corrigido uma vez no ProntoID: um valor aceito do chamador deixa de ser um limite real). Todo
valor efetivo é lido de uma tabela só gravável por staff/service_role e **congelado por
snapshot** no momento da compra/concessão — nunca relido ao vivo depois, para que uma mudança
de preço não altere retroativamente algo já concedido (mesmo princípio já usado na taxonomia
de especialidades e no cap do ProntoID).

## Preços configuráveis
```
sc_pricing_config(
  tier text not null check (tier in ('premium','destaque')),
  period_days int not null,
  price_cents int,              -- null = ainda não precificado; nunca 0 por omissão
  currency text not null default 'BRL',
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id),
  primary key (tier, period_days)
)
```
- `price_cents null` ou `active=false` ⇒ aquela combinação não pode ser comprada (fail
  closed), nunca tratada como grátis.
- Leitura pública só do necessário para exibir (tier, period_days, price_cents, currency) por
  uma view/RPC `sc_public_pricing()` — nunca expõe `updated_by`.
- Escrita só por staff aal2 (`sc_admin_set_pricing(tier, period_days, price_cents, active)`),
  mesmo padrão de guarda das demais RPCs administrativas do projeto.

## Períodos de acesso
Hoje "Destaque" aceita só 7/14/21/30 dias, fixado por `CHECK` em
`sc_assign_home_featured` (schema vivo, não tocado aqui). Para o contrato novo (Premium e um
eventual sucessor de Destaque), propõe-se não fixar os períodos por `CHECK`, e sim deixá-los
implícitos nas linhas existentes de `sc_pricing_config` — um período só é "válido" se existe
uma linha `active=true` para ele. Isso permite Max adicionar/remover prazos comerciais sem
nova migration a cada mudança; a validação de período na RPC de compra vira uma consulta a
`sc_pricing_config`, não uma lista fixa no código.

## Limites de destaque por estado
Hoje `home_featured_position` é um pool único global de 20 vagas, sem nenhum recorte por UF —
`sc_assign_home_featured` não recebe nem considera estado. Criar um recorte por estado
**sem quebrar o mecanismo global já em produção** (issue #40 depende dele hoje):

```
sc_home_featured_state_limits(
  state_code text primary key,  -- mesma lista de 27 UFs já usada em sc_public_listings
  max_slots int not null
)
```
Sem linha para uma UF ⇒ essa UF continua disputando o pool global de 20 (comportamento atual
inalterado, retrocompatível). Com uma linha, uma nova função
`sc_assign_home_featured_by_state(listing, state_code, days)` (aditiva, não substitui a
existente) passaria a contar `home_featured_until > now()` só entre anúncios da mesma
`state_code` e comparar contra `max_slots` daquela UF, concedendo uma posição com significado
só dentro do estado (nova coluna aditiva, ex. `home_featured_state_position`, com índice único
parcial em `(state_code, home_featured_state_position) where home_featured_until>now()`),
sem reaproveitar nem colidir com `home_featured_position` (pool global) já existente. Migrar
de vez o pool global para 100% por-estado é uma decisão de produto própria, não assumida aqui.

## Pendências reais, não resolvidas aqui
Valores de `price_cents` por tier/período; quais UFs recebem limite próprio e seus números;
se o pool global de 20 continua existindo em paralelo ao recorte por estado ou é descontinuado;
moeda(s) além de BRL; e a escolha de PSP/gateway e o fluxo de recarga/estorno, já apontados
como pendência separada no diagnóstico de cobrança por minuto e presentes virtuais (#66,
`memory/CLAUDE_LOG.md`, entrada de 26/12/2026) — este contrato de preço de plano/destaque e
aquele diagnóstico de cobrança por uso devem compartilhar o mesmo gateway/fluxo de recarga
quando escolhidos, para não criar dois caminhos de pagamento distintos no mesmo produto.
