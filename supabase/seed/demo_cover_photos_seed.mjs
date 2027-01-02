// Issue #66/#71 (Ordem 10, item 2) — sobe as 20 capas ilustrativas (geradas localmente, abstratas,
// sem qualquer semelhança com pessoa real) dos perfis TESTE 01..20 para o bucket privado
// `advertiser-gallery-private`, cria a linha aprovada em `advertiser_media` (is_cover=true) e liga
// `sc_public_listings.cover_storage_path` — fechando o caminho real usado pela edge function
// `catalog-cover` (exatamente o mesmo caminho dos 2 anunciantes reais, sem nenhum atalho especial).
//
// Por que roda local: como o seed de contas (demo_profiles_seed.mjs), precisa da
// SUPABASE_SERVICE_ROLE_KEY de produção (upload em bucket privado + grava em advertiser_media),
// que este agente não deve manusear. Idempotente: pode rodar de novo sem duplicar.
//
// Pré-requisito: supabase/seed/demo-covers/teste-01.png..teste-20.png já existem no repo (gerados
// por supabase/seed/generate_demo_covers.mjs — não precisa gerar de novo).
//
// Uso: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=<só no terminal> node supabase/seed/demo_cover_photos_seed.mjs

import { createClient } from '@supabase/supabase-js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) throw new Error('Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const COVERS_DIR = path.join(__dirname, 'demo-covers');

async function main() {
  const { data: accounts, error: accountsError } = await db
    .from('sc_demo_accounts').select('user_id,label').eq('role', 'advertiser');
  if (accountsError) throw accountsError;

  for (let n = 1; n <= 20; n++) {
    const label = `TESTE ${String(n).padStart(2, '0')}`;
    const account = accounts.find(a => a.label === label);
    if (!account) { console.warn(`[pular] ${label} não encontrado em sc_demo_accounts`); continue; }
    const localFile = path.join(COVERS_DIR, `teste-${String(n).padStart(2, '0')}.png`);
    const bytes = fs.readFileSync(localFile);
    const storagePath = `${account.user_id}/demo-cover.png`;

    const { error: uploadError } = await db.storage
      .from('advertiser-gallery-private')
      .upload(storagePath, bytes, { contentType: 'image/png', upsert: true });
    if (uploadError) throw uploadError;

    const { error: mediaError } = await db.from('advertiser_media').upsert({
      user_id: account.user_id, storage_path: storagePath, media_type: 'image',
      mime_type: 'image/png', review_status: 'approved', is_cover: true, display_order: 0,
    }, { onConflict: 'user_id,storage_path' });
    if (mediaError) throw mediaError;

    const { error: listingError } = await db.from('sc_public_listings')
      .update({ cover_storage_path: storagePath }).eq('advertiser_id', account.user_id);
    if (listingError) throw listingError;

    console.log(`[capa] ${label} -> ${storagePath}`);
  }
}

main().catch(err => { console.error(err); process.exit(1); });
