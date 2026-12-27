# Arquitetura de permissões — Gratuito, Premium e Destaque

Proposta de desenho (#66, item 5). Nenhuma tabela/função abaixo foi criada; é a arquitetura
para uma migration futura, mediante autorização e janela própria. Nenhum valor numérico de
cota ou preço é definitivo — tudo fica em tabela de configuração só gravável por staff, nunca
aceito como argumento do chamador (mesmo padrão já usado em `sc_prontoid_quota_config` e na
taxonomia de especialidades: nunca relido "ao vivo" de uma entrada do cliente).

## Estado atual (o que já existe, para não retrabalhar)
- "Destaque" já tem um mecanismo próprio e funcionando, totalmente independente de qualquer
  conceito de "plano": `sc_public_listings.home_featured_position` (slot global 1–20, único),
  `home_featured_until` (expiração) e `sc_assign_home_featured(listing, position, days)`,
  restrita a `service_role` — ou seja, hoje é uma operação manual de staff (ver issue #40),
  sem self-service e sem recorte por estado. Períodos já aceitos: 7/14/21/30 dias.
- Não existe hoje nenhum conceito de "plano" (gratuito/premium) no schema: todo anunciante
  aprovado tem exatamente as mesmas permissões de autosserviço (cadeia de migrations de
  24/12 revisada nesta rodada: contato, bio, especialidades, campos de localização).
- Não existe nenhuma cota por contagem de fotos/vídeos hoje — `advertiser_media` não tem
  constraint nem trigger de limite. Os únicos limites de mídia já definidos no código são de
  tamanho por arquivo, nos dois proxies de bytes (`catalog-cover`, `catalog-gallery`): até
  5 MB por imagem, até 100 MB por vídeo. Qualquer cota nova deve respeitar esse teto por
  arquivo, não o substituir.

## Modelo proposto
Nova tabela `sc_advertiser_plan` (uma linha por anunciante, extensão aditiva — não toca
`sc_public_listings` nem o mecanismo de destaque já existente):

```
sc_advertiser_plan(
  user_id uuid primary key references auth.users(id),
  tier text not null default 'gratuito' check (tier in ('gratuito','premium')),
  tier_expires_at timestamptz,           -- null = sem prazo (gratuito, ou premium vitalício se um dia existir)
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
)
```

"Destaque" **não** vira um terceiro valor de `tier`: continua sendo o mecanismo aditivo já
existente (`home_featured_position`/`home_featured_until`), com uma única regra de negócio
nova — exigir `tier='premium'` e `tier_expires_at > now()` como pré-condição para conceder
destaque. Isso evita reconstruir o que já está em produção (`sc_assign_home_featured`) e
mantém a distinção real do produto: Premium é um nível de conta; Destaque é uma posição
comercial temporária, comprável só por quem já está no nível Premium.

## Cotas por nível (contagem, não substitui o limite de tamanho por arquivo)
Tabela de configuração só gravável por staff (nunca por RPC direta do chamador):

```
sc_plan_media_quota(
  tier text primary key check (tier in ('gratuito','premium')),
  max_photos int not null,
  max_videos int not null
)
```

Sem linha para um `tier` ⇒ tratar como "ainda não configurado" e **negar** por padrão (fail
closed, mesmo princípio do cap do ProntoID), nunca como "sem limite". Max define os números
reais numa sessão própria; esta rodada não propõe valores.

> **Correção aplicada na implementação real (27/12, ordem #66 item 4):** a ordem de Max para
> esta rodada foi explícita — "sem alterar os acessos atuais". Fail-closed por padrão
> contradiz isso: no instante em que a migration fosse aplicada, todo anunciante existente
> (hoje sem nenhum limite) seria bloqueado de enviar qualquer mídia nova, já que nenhuma linha
> de `sc_plan_media_quota` existiria ainda. A migration `20261228130000_plan_tier_quota_infrastructure.sql`
> implementa o oposto deste parágrafo: **sem linha de quota configurada para o tier efetivo ⇒
> permitir (comportamento idêntico ao de hoje)**. A tabela nasce vazia de propósito. Só quando
> Max inserir uma linha real em `sc_plan_media_quota` (para 'gratuito' e/ou 'premium') é que o
> enforcement passa a valer — e só para envios novos, nunca retroativo a mídia já aprovada.

Reforço por trigger em `advertiser_media` (nunca só na função de upload, para não depender de
qual caminho cria a linha):
```
before insert on public.advertiser_media
  -> conta linhas existentes do mesmo user_id/media_type
  -> junta com sc_advertiser_plan (tier efetivo; gratuito se a linha não existir ou tier_expires_at vencido)
  -> junta com sc_plan_media_quota do tier efetivo
  -> rejeita (23514) se o novo total excederia max_photos/max_videos
```
Rebaixamento (expiração do Premium, ou troca manual para gratuito) nunca apaga mídia já
aprovada acima da nova cota — só bloqueia novo envio até o total voltar a caber, preservando
dado e histórico (mesmo princípio de preservação já aplicado a outras reversões no projeto,
ex.: suspensão de staff reversível).

## Quem muda de nível
Sem gateway financeiro integrado nesta etapa (fora de escopo, confirmado pela própria ordem).
Até existir integração de pagamento, a transição de nível é uma operação manual de staff
(`sc_admin_set_advertiser_tier(user_id, tier, days)`, aal2 + `sc_is_staff()`, mesmo padrão de
`sc_assign_home_featured`) — não uma RPC de autosserviço do próprio anunciante. Quando um
gateway existir, a função que processar o pagamento confirmado chama esta mesma RPC (ou uma
variante interna equivalente); o contrato de autorização não muda.

## Varredura de expiração
**Decisão na implementação real: não é necessária nenhuma varredura periódica.** A trigger de
cota e `sc_my_plan()` calculam o tier efetivo *ao vivo*, a cada chamada (`tier_expires_at <
now() → 'gratuito'`), em vez de ler um campo pré-calculado. Isso evita habilitar `pg_cron` (uma
extensão nova, por cautela evitada nesta rodada só para não abrir discussão de "novo serviço"
mesmo sendo gratuita) ou criar um laço Node adicional — e dá o mesmo resultado sem atraso: no
segundo seguinte à expiração, o limite correto já está valendo, sem esperar nenhum ciclo de
varredura. `tier`/`tier_expires_at` em si nunca são "zerados" automaticamente — a linha
continua existindo (histórico), só o `effective_tier` calculado é que cai para 'gratuito'.

## Pendências reais, não resolvidas aqui
Valores de `max_photos`/`max_videos` por nível; se "Destaque" precisa de um nível Premium
*ativo* no momento da expiração (encerrar destaque junto) ou pode sobreviver isoladamente até
seu próprio prazo; se o anunciante gratuito mantém mídia já aprovada acima da futura cota no
dia da migração (nenhuma mídia existente deve ser apagada por esta mudança — a trigger só
afeta inserções novas, nunca as linhas já aprovadas antes dela existir); e a decisão de
produto sobre quais campos de autosserviço (se algum) ficam exclusivos do Premium, hoje
liberados a todo anunciante aprovado igualmente.
