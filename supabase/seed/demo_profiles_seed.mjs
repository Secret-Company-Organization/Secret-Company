// Issue #66 — cria/ativa os 20 perfis demonstrativos (TESTE 01..20) + 2 contas de assinante de
// teste. NÃO EXECUTAR sem autorização expressa de Max para inserir em produção.
//
// Status (27/12/2026, Ordem 9): as 22 contas e os 20 perfis já foram configurados e publicados em
// produção (via SQL direto, pelas mesmas regras deste script). Rodar este script de novo é seguro
// e idempotente — ele só reafirma o mesmo estado — mas não é necessário a menos que as contas
// precisem ser recriadas do zero.
//
// Requer env SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY (nunca commitar). Gera senhas aleatórias
// fortes, imprime cada uma UMA VEZ no stdout local (nunca grava em arquivo/log) — copiar para um
// cofre de senhas antes de fechar o terminal. Idempotente: pula contas cujo e-mail já existe.
//
// Uso: node supabase/seed/demo_profiles_seed.mjs            (cria tudo, published=false)
//      node supabase/seed/demo_profiles_seed.mjs --activate (cria e já chama sc_admin_set_demo_profiles_active(true))

import { createClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) throw new Error('Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const CITIES = [
  ['SP','São Paulo','Moema'], ['SP','São Paulo','Pinheiros'], ['RJ','Rio de Janeiro','Copacabana'],
  ['RJ','Rio de Janeiro','Ipanema'], ['MG','Belo Horizonte','Savassi'], ['PR','Curitiba','Batel'],
  ['RS','Porto Alegre','Moinhos de Vento'], ['BA','Salvador','Barra'], ['PE','Recife','Boa Viagem'],
  ['DF','Brasília','Asa Sul'],
];
// Valores precisam bater com as check constraints reais de sc_public_listings em produção
// (confirmado na homologação #66 de 27/12/2026 — a versão anterior deste script usava valores
// em minúsculas e uma 4ª categoria "casal" que não existe no constraint real).
const BODY_TYPES = ['Magro','Mediano','Corpulento','Atlético'];
const RACE_COLORS = ['Branca','Parda','Preta','Amarela','Indígena'];
const CATEGORIES = ['Mulheres','Homens','Pessoas trans'];

// category: 'destaque' | 'verificado'; online: boolean
function buildCompanion(n, category, online) {
  const [state, city, neighborhood] = CITIES[(n - 1) % CITIES.length];
  return {
    index: n,
    label: `TESTE ${String(n).padStart(2, '0')}`,
    email: `teste.acompanhante${String(n).padStart(2, '0')}@secretcompany.test`,
    category, online,
    stage_name: `TESTE ${String(n).padStart(2, '0')}`,
    bio: `[PERFIL DEMONSTRATIVO] Perfil fictício de homologação do Secret Company V30. Não representa uma pessoa real. Categoria: ${category}, ${online ? 'online' : 'offline'}.`,
    state_code: state, city, neighborhood,
    displayed_age: 21 + (n % 15),
    body_type: BODY_TYPES[n % BODY_TYPES.length],
    race_color: RACE_COLORS[n % RACE_COLORS.length],
    profile_category: CATEGORIES[(n - 1) % CATEGORIES.length],
  };
}

const companions = [
  ...Array.from({ length: 5 }, (_, i) => buildCompanion(i + 1, 'destaque', true)),
  ...Array.from({ length: 5 }, (_, i) => buildCompanion(i + 6, 'destaque', false)),
  ...Array.from({ length: 5 }, (_, i) => buildCompanion(i + 11, 'verificado', true)),
  ...Array.from({ length: 5 }, (_, i) => buildCompanion(i + 16, 'verificado', false)),
];
const subscribers = [1, 2].map(n => ({ label: `ASSINANTE TESTE ${n}`, email: `teste.assinante${n}@secretcompany.test` }));

function randomPassword() {
  return crypto.randomBytes(18).toString('base64url') + 'Aa1!';
}

async function ensureUser(email) {
  const password = randomPassword();
  const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) {
    if (!/already registered|already exists/i.test(error.message)) throw error;
    const { data: list, error: listError } = await db.auth.admin.listUsers({ perPage: 200 });
    if (listError) throw listError;
    const existing = list.users.find(u => u.email === email);
    if (!existing) throw new Error(`User ${email} reported as existing but not found`);
    console.log(`[skip] ${email} já existe (uid ${existing.id})`);
    return { id: existing.id, created: false };
  }
  console.log(`[criado] ${email} -> uid ${data.user.id} | senha: ${password}`);
  return { id: data.user.id, created: true };
}

async function main() {
  const activate = process.argv.includes('--activate');
  for (const c of companions) {
    const { id: userId } = await ensureUser(c.email);
    await db.from('sc_demo_accounts').upsert({ user_id: userId, role: 'advertiser', label: c.label });
    const { data: listing, error: listingError } = await db.from('sc_public_listings').upsert({
      advertiser_id: userId, stage_name: c.stage_name, bio: c.bio, city: c.city, state_code: c.state_code,
      neighborhood: c.neighborhood, displayed_age: c.displayed_age, body_type: c.body_type,
      race_color: c.race_color, profile_category: c.profile_category,
      is_demo: true, verified_badge: c.category === 'verificado', published: false,
    }, { onConflict: 'advertiser_id' }).select('id').single();
    if (listingError) throw listingError;
    if (c.online) {
      await db.schema('sc_private').from('advertiser_presence').upsert({ user_id: userId, last_seen_at: new Date().toISOString() });
    }
    console.log(`[listing] ${c.label} -> ${listing.id} (${c.category}, ${c.online ? 'online' : 'offline'})`);
  }
  for (const s of subscribers) {
    const { id: userId } = await ensureUser(s.email);
    await db.from('sc_demo_accounts').upsert({ user_id: userId, role: 'subscriber', label: s.label });
    console.log(`[subscriber] ${s.label} -> ${userId} (NÃO verificado — ver docs/demo-homologation-profiles.md)`);
  }
  if (activate) {
    const { data, error } = await db.rpc('sc_admin_set_demo_profiles_active', { p_active: true });
    if (error) throw error;
    console.log(`[ativado] ${data} listings publicadas`);
    // Nunca ocupar uma posição já usada por um anunciante real (is_demo=false) — achado da
    // homologação #66 de 27/12/2026: a posição 1 já pertencia a um anunciante real em produção.
    const { data: takenRows, error: takenError } = await db.from('sc_public_listings')
      .select('home_featured_position').eq('is_demo', false).not('home_featured_position', 'is', null);
    if (takenError) throw takenError;
    const taken = new Set(takenRows.map(r => r.home_featured_position));
    const freePositions = [];
    for (let p = 1; p <= 20 && freePositions.length < 10; p++) if (!taken.has(p)) freePositions.push(p);

    const destaqueOnline = companions.filter(c => c.category === 'destaque' && c.online);
    const destaqueOffline = companions.filter(c => c.category === 'destaque' && !c.online);
    let i = 0;
    for (const c of [...destaqueOnline, ...destaqueOffline]) {
      const { data: listing } = await db.from('sc_public_listings').select('id').eq('advertiser_id', (await db.from('sc_demo_accounts').select('user_id').eq('label', c.label).single()).data.user_id).single();
      await db.rpc('sc_assign_home_featured', { p_listing: listing.id, p_position: freePositions[i++], p_days: 7 });
    }
    console.log(`[destaque] posições ${freePositions.join(',')} atribuídas aos 10 perfis "destaque" por 7 dias (posições de anunciantes reais preservadas)`);
  } else {
    console.log('[info] perfis criados com published=false. Para publicar: sc_admin_set_demo_profiles_active(true) ou rode novamente com --activate');
  }
}

main().catch(err => { console.error(err); process.exit(1); });
