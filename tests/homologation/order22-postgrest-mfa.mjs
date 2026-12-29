// Homologação da Ordem 22 (#66): RPCs V35 + Ordem 22 via PostgREST/GoTrue REAIS, com JWT e MFA
// (TOTP) reais, no stack Supabase local descartável (`supabase start`). Nada toca produção.
// Uso: node tests/homologation/order22-postgrest-mfa.mjs   (ver docs/v36-...-runbook.md §1)
// Seed/verificação de estado usa psql (superusuário local); TODA chamada funcional passa por HTTP.
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const API = process.env.SC_API_URL || 'http://127.0.0.1:54321';
const DB = process.env.SC_DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const ANON = process.env.SC_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
if (!/127\.0\.0\.1|localhost/.test(API + DB)) throw new Error('recusado: este teste só roda contra o stack local');

const sql = (q) => execFileSync('psql', [DB, '-At', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8' }).trim();
let pass = 0; const fails = [];
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ', name); } else { fails.push(name); console.log('  FAIL', name, extra); } };

function base32(s) { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = ''; for (const c of s.replace(/=+$/, '')) bits += A.indexOf(c).toString(2).padStart(5, '0'); const out = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(out); }
function totp(secret) { const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000))); const h = crypto.createHmac('sha1', base32(secret)).update(c).digest(); const o = h[19] & 15; return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0'); }

async function http(path, { method = 'POST', body, token } = {}) {
  const r = await fetch(API + path, { method, headers: { apikey: ANON, 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j = null; try { j = t ? JSON.parse(t) : null; } catch { j = t; }
  return { status: r.status, body: j };
}
const rpc = (fn, args, token) => http('/rest/v1/rpc/' + fn, { body: args ?? {}, token });
const code = (r) => r.body?.code;

async function signup(email) {
  const r = await http('/auth/v1/signup', { body: { email, password: 'Hml-Pass-2026!x' } });
  if (!r.body?.access_token) throw new Error('signup falhou ' + JSON.stringify(r.body));
  return { id: r.body.user.id, token: r.body.access_token };
}
async function toAal2(u) {
  const f = await http('/auth/v1/factors', { token: u.token, body: { factor_type: 'totp', friendly_name: 'hml', issuer: 'hml' } });
  const ch = await http(`/auth/v1/factors/${f.body.id}/challenge`, { token: u.token, body: {} });
  const v = await http(`/auth/v1/factors/${f.body.id}/verify`, { token: u.token, body: { challenge_id: ch.body.id, code: totp(f.body.totp.secret) } });
  if (!v.body?.access_token) throw new Error('MFA verify falhou ' + JSON.stringify(v.body));
  return v.body.access_token;
}
const jwtAal = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()).aal;

const run = Date.now();
console.log('== setup (GoTrue real + MFA TOTP real)');
const staff = await signup(`staff-${run}@hml.test`);
const adv = await signup(`adv-${run}@hml.test`);
const sub = await signup(`sub-${run}@hml.test`);
sql(`insert into public.sc_staff(user_id, role) values ('${staff.id}','admin')`);
sql(`insert into public.sc_public_listings(advertiser_id, stage_name, city, published, published_at) values ('${adv.id}','Hml Teste','Curitiba',true,now())`);
const listing = sql(`select id from public.sc_public_listings where advertiser_id='${adv.id}'`);
const staff1 = staff.token;               // aal1 (sem MFA)
const S = await toAal2(staff);            // aal2 (TOTP real)
ok('JWT staff sem MFA é aal1 e com TOTP real é aal2', jwtAal(staff1) === 'aal1' && jwtAal(S) === 'aal2');

console.log('== autorização (anon / não-staff / staff aal1) → 42501');
for (const [fn, a] of [['sc_admin_set_featured_period', { p_slug: 'weekly', p_label: 'x', p_days: 7, p_active: true }],
  ['sc_admin_set_operating_mode', { p_mode: 'production', p_confirm: 'ENTER_PRODUCTION' }],
  ['sc_admin_grant_featured_contract', { p_listing: listing, p_level: 1, p_period_slug: 'weekly' }],
  ['sc_admin_set_home_featured', { p_listing: listing, p_position: 1, p_days: 7 }],
  ['sc_admin_set_pricing', { p_tier: 'premium', p_period_days: 30, p_price_cents: 1 }],
  ['sc_admin_financial_segregation_report', {}]]) {
  const r1 = await rpc(fn, a, sub.token), r2 = await rpc(fn, a, staff1);
  ok(`${fn}: não-staff e staff-aal1 recusados`, code(r1) === '42501' && code(r2) === '42501', `${code(r1)}/${code(r2)}`);
}
ok('sc_my_checkout_quote sem sessão recusado', (await rpc('sc_my_checkout_quote', { p_purpose: 'subscription' })).status >= 400);

console.log('== V35 (Ordem 20) via PostgREST + aal2');
let r = await rpc('sc_admin_set_home_featured', { p_listing: listing, p_position: 3, p_days: 21 }, S);
ok('Destaque: set 21 dias (conjunto fixo legado, nenhum período ativo)', r.status === 200, JSON.stringify(r.body));
r = await rpc('sc_admin_list_home_featured', {}, S);
ok('Destaque: list devolve a posição 3', r.body?.some?.((x) => x.home_featured_position === 3));
r = await rpc('sc_admin_set_home_featured', { p_listing: listing, p_position: 3, p_days: 90 }, S);
ok('Destaque: 90 dias recusado enquanto nenhum período está ativo (22023)', code(r) === '22023');
r = await rpc('sc_admin_clear_home_featured', { p_listing: listing }, S);
ok('Destaque: clear', r.status === 204 || r.status === 200);
r = await rpc('sc_admin_set_media_quota', { p_tier: 'basico', p_max_photos: 5, p_max_videos: 1 }, S);
ok('quota: set', r.status < 300, JSON.stringify(r.body));
ok('quota: list/my', (await rpc('sc_admin_list_media_quota', {}, S)).body?.length === 1 && (await rpc('sc_my_media_quota', {}, adv.token)).status === 200);
r = await rpc('sc_admin_set_pricing', { p_tier: 'premium', p_period_days: 30, p_price_cents: 5000 }, S);
const priceId1 = r.body;
r = await rpc('sc_admin_set_pricing', { p_tier: 'premium', p_period_days: 30, p_price_cents: 6000 }, S);
ok('preço: nova vigência fecha a anterior (histórico preservado)', sql(`select count(*) from sc_pricing_config where tier='premium' and period_days=30 and valid_until is not null`) === '1');
r = await rpc('sc_admin_set_pricing', { p_tier: 'premium', p_period_days: 30, p_price_cents: 5500, p_city: 'Curitiba' }, S);
r = await rpc('sc_resolve_price', { p_tier: 'premium', p_period_days: 30, p_city: 'Curitiba' }, ANON);
ok('preço: cidade > nacional', r.body?.[0]?.price_cents === 5500);
r = await rpc('sc_resolve_price', { p_tier: 'premium', p_period_days: 30 }, ANON);
ok('preço: nacional vigente = 6000', r.body?.[0]?.price_cents === 6000);
ok('sc_public_pricing contrato inalterado', Object.keys((await rpc('sc_public_pricing', {}, ANON)).body?.[0] ?? {}).sort().join() === 'currency,period_days,price_cents,tier');
r = await rpc('sc_admin_set_discount_rule', { p_scope: 'subscription', p_code: 'HML10', p_percent_bps: 1000 }, S);
const discId = r.body;
ok('desconto: criado e público', discId && (await rpc('sc_public_discount', { p_scope: 'subscription', p_code: 'HML10' }, ANON)).body?.[0]?.percent_bps === 1000);
r = await rpc('sc_admin_set_credit_package', { p_slug: 'hml-pack', p_label: 'Pacote HML', p_credit_cents: 1500, p_price_cents: 1000 }, S);
ok('pacote de créditos: criado e público', (await rpc('sc_public_credit_packages', {}, ANON)).body?.[0]?.slug === 'hml-pack');
r = await rpc('sc_admin_set_withdrawal_rules', { p_min_withdrawal_cents: 2000, p_fee_bps: 500, p_active: false }, S);
ok('saque: regra gravada (inativa)', r.status < 300 && (await rpc('sc_my_withdrawal_rules', {}, adv.token)).body?.[0]?.active === false);
r = await rpc('sc_admin_commercial_config_history', { p_limit: 200 }, S);
ok('histórico comercial único registra as alterações', (r.body?.length ?? 0) >= 6);

console.log('== Ordem 22 — períodos de Destaque configuráveis');
r = await rpc('sc_admin_list_featured_periods', {}, S);
ok('5 períodos de catálogo, todos inativos', r.body?.length === 5 && r.body.every((p) => !p.active));
ok('catálogo público vazio enquanto inativos', (await rpc('sc_public_featured_periods', {}, ANON)).body?.length === 0);
await rpc('sc_admin_set_featured_period', { p_slug: 'quarterly', p_label: 'Trimestral', p_days: 90, p_active: true }, S);
r = await rpc('sc_admin_set_home_featured', { p_listing: listing, p_position: 4, p_days: 90 }, S);
ok('período trimestral ativo → 90 dias aceito', r.status === 200, JSON.stringify(r.body));
r = await rpc('sc_admin_set_home_featured', { p_listing: listing, p_position: 4, p_days: 7 }, S);
ok('com período ativo, 7 dias (fora do catálogo ativo) recusado', code(r) === '22023');
await rpc('sc_admin_clear_home_featured', { p_listing: listing }, S);

console.log('== Ordem 22 — nível contratado ≠ posição');
r = await rpc('sc_admin_grant_featured_contract', { p_listing: listing, p_level: 2, p_period_slug: 'monthly' }, S);
ok('contrato com período inativo recusado (55000, fail closed)', code(r) === '55000');
await rpc('sc_admin_set_featured_period', { p_slug: 'monthly', p_label: 'Mensal', p_days: 30, p_active: true }, S);
r = await rpc('sc_admin_grant_featured_contract', { p_listing: listing, p_level: 2, p_period_slug: 'monthly', p_note: 'hml' }, S);
const contract = r.body;
ok('contrato nível 2 mensal concedido', typeof contract === 'string');
r = await rpc('sc_admin_place_featured_contract', { p_contract: contract }, S);
ok('colocar sem posição e sem mapeamento recusado (55000)', code(r) === '55000');
await rpc('sc_admin_set_featured_level_position', { p_level: 2, p_position: 7 }, S);
r = await rpc('sc_admin_place_featured_contract', { p_contract: contract }, S);
ok('colocar usa a posição mapeada para o nível (7)', r.status === 200 && sql(`select home_featured_position from sc_public_listings where id='${listing}'`) === '7', JSON.stringify(r.body));
await rpc('sc_admin_set_featured_level_position', { p_level: 2, p_position: 9 }, S);
ok('remapear nível NÃO move quem já está posicionado', sql(`select home_featured_position from sc_public_listings where id='${listing}'`) === '7');
ok('anunciante enxerga o próprio contrato', (await rpc('sc_my_featured_contracts', {}, adv.token)).body?.[0]?.featured_level === 2);
ok('outro usuário não enxerga contrato alheio', (await rpc('sc_my_featured_contracts', {}, sub.token)).body?.length === 0);
await rpc('sc_admin_clear_home_featured', { p_listing: listing }, S);

console.log('== Ordem 22 — checkout simulado (preço no servidor, desconto, pacote, idempotência)');
const Q = (a, t = adv.token) => rpc('sc_my_checkout_quote', a, t);
r = await Q({ p_purpose: 'subscription', p_tier: 'premium', p_period_days: 30, p_discount_code: 'HML10' });
ok('quote: cidade do anúncio (Curitiba=5500) − 10% = 4950, calculado no servidor', r.body?.[0]?.list_cents === 5500 && r.body[0].discount_cents === 550 && r.body[0].final_cents === 4950, JSON.stringify(r.body));
r = await Q({ p_purpose: 'subscription', p_tier: 'premium', p_period_days: 30 }, sub.token);
ok('quote: usuário sem anúncio → preço nacional 6000, sem desconto', r.body?.[0]?.final_cents === 6000);
ok('quote: código inexistente recusado (22023)', code(await Q({ p_purpose: 'subscription', p_tier: 'premium', p_period_days: 30, p_discount_code: 'NOPE' })) === '22023');
ok('quote: preço não configurado fail closed (55000)', code(await Q({ p_purpose: 'subscription', p_tier: 'destaque', p_period_days: 30 })) === '55000');
const KEY = 'hml-sub-' + run;
const sArgs = { p_purpose: 'subscription', p_idempotency_key: KEY, p_tier: 'premium', p_period_days: 30, p_discount_code: 'HML10' };
const c1 = await rpc('sc_my_checkout_simulate', sArgs, adv.token);
ok('checkout assinatura simulado', c1.status === 200 && typeof c1.body === 'string', JSON.stringify(c1.body));
ok('intenção grava valor final calculado pelo servidor + snapshot do desconto', sql(`select amount_cents||'/'||(metadata->>'list_cents')||'/'||(metadata->>'discount_cents') from sc_payment_intents where id='${c1.body}'`) === '4950/5500/550');
ok('assinatura ativada (webhook idempotente real do simulador)', sql(`select tier||status from sc_advertiser_plan where user_id='${adv.id}'`) === 'premiumactive');
const c2 = await rpc('sc_my_checkout_simulate', sArgs, adv.token);
ok('retry com mesma chave devolve a MESMA intenção (idempotência)', c2.body === c1.body);
ok('mesma chave, parâmetros diferentes → 22023', code(await rpc('sc_my_checkout_simulate', { ...sArgs, p_discount_code: null }, adv.token)) === '22023');
ok('uma única intenção e uma única extensão de assinatura', sql(`select count(*) from sc_payment_intents where idempotency_key='${KEY}'`) === '1');
await rpc('sc_admin_set_discount_rule_active', { p_id: discId, p_active: false }, S);
await rpc('sc_admin_set_pricing', { p_tier: 'premium', p_period_days: 30, p_price_cents: 9999, p_city: 'Curitiba' }, S);
ok('contrato adquirido preservado: mudar preço/desativar desconto não altera a intenção já paga', sql(`select amount_cents from sc_payment_intents where id='${c1.body}'`) === '4950');
ok('retry após mudança de preço ainda devolve a intenção original', (await rpc('sc_my_checkout_simulate', sArgs, adv.token)).body === c1.body);
ok('novo checkout sem desconto usa o novo preço vigente (9999)', (await Q({ p_purpose: 'subscription', p_tier: 'premium', p_period_days: 30 })).body?.[0]?.final_cents === 9999);

const pk = { p_purpose: 'wallet_topup', p_idempotency_key: 'hml-pk-' + run, p_package_slug: 'hml-pack' };
const p1 = await rpc('sc_my_checkout_simulate', pk, sub.token);
ok('checkout pacote de créditos simulado', p1.status === 200, JSON.stringify(p1.body));
const bal = () => sql(`select coalesce((select balance_cents from sc_wallet where user_id='${sub.id}'),0)`);
ok('paga 1000, recebe 1500 de crédito (pacote)', sql(`select amount_cents from sc_payment_intents where id='${p1.body}'`) === '1000' && bal() === '1500');
ok('retry do pacote não credita de novo', (await rpc('sc_my_checkout_simulate', pk, sub.token)).body === p1.body && bal() === '1500');
const rf = await rpc('sc_admin_simulate_payment_outcome', { p_intent_id: p1.body, p_outcome: 'refunded', p_amount_cents: 500 }, S);
ok('estorno parcial de 500 (50% do pago) retira 750 (50% do crédito)', bal() === '750', bal() + ' ' + JSON.stringify(rf.body));
ok('pacote inexistente fail closed', code(await rpc('sc_my_checkout_simulate', { ...pk, p_idempotency_key: 'x' + run, p_package_slug: 'nope' }, sub.token)) === '55000');
ok('topup livre (sem pacote) continua igual à Ordem 18', (await rpc('sc_my_checkout_simulate', { p_purpose: 'wallet_topup', p_idempotency_key: 'free-' + run, p_amount_cents: 700 }, sub.token)).status === 200 && bal() === '1450', bal());
await rpc('sc_admin_set_discount_rule', { p_scope: 'credit_package', p_percent_bps: 10000 }, S);
ok('desconto de 100% (valor zero) recusado (22023)', code(await rpc('sc_my_checkout_simulate', { ...pk, p_idempotency_key: 'z' + run }, sub.token)) === '22023');

console.log('== Compatibilidade com o frontend da Ordem 21 (70bc57c): formas de chamada exatas do financial-panels.mjs');
const legacySub = await rpc('sc_my_checkout_simulate', { p_purpose: 'subscription', p_tier: 'premium', p_period_days: 30, p_idempotency_key: 'fe-sub-' + run }, sub.token);
ok('checkout assinatura no formato antigo (sem p_package_slug/p_discount_code) continua funcionando', legacySub.status === 200 && sql(`select tier from sc_advertiser_plan where user_id='${sub.id}'`) === 'premium', JSON.stringify(legacySub.body));
ok('sc_public_payment_methods devolve simulator/sandbox (gate do checkout do frontend)', (await rpc('sc_public_payment_methods', {}, ANON)).body?.some?.((m) => m.provider_id === 'simulator' && m.method === 'sandbox'));
const rules = await rpc('sc_admin_list_discount_rules', {}, S);
ok('INCOMPATIBILIDADE (para a Ordem 23): sc_admin_list_discount_rules.id é uuid (string), mas o painel valida id como "number"', typeof rules.body?.[0]?.id === 'string' && (await rpc('sc_admin_set_discount_rule_active', { p_id: 1, p_active: false }, S)).status >= 400);
ok('sc_admin_set_discount_rule_active com o uuid real funciona', (await rpc('sc_admin_set_discount_rule_active', { p_id: rules.body[0].id, p_active: false }, S)).status < 300);

console.log('== Ordem 24 — UF do próprio anúncio no preço regional (nunca do cliente)');
await rpc('sc_admin_set_pricing', { p_tier: 'basico', p_period_days: 30, p_price_cents: 4000 }, S);
await rpc('sc_admin_set_pricing', { p_tier: 'basico', p_period_days: 30, p_price_cents: 3000, p_state_code: 'SP' }, S);
const qb = (t) => rpc('sc_my_checkout_quote', { p_purpose: 'subscription', p_tier: 'basico', p_period_days: 30 }, t);
sql(`update public.sc_public_listings set state_code='PR' where id='${listing}'`);
ok('UF sem regra regional (PR) → preço nacional 4000', (await qb(adv.token)).body?.[0]?.final_cents === 4000);
sql(`update public.sc_public_listings set state_code='SP' where id='${listing}'`);
ok('UF do anúncio (SP) → regra estadual 3000', (await qb(adv.token)).body?.[0]?.final_cents === 3000);
ok('usuário sem anúncio (sem UF) → nacional 4000, nunca assume UF', (await qb(sub.token)).body?.[0]?.final_cents === 4000);
ok('cliente não consegue informar UF (parâmetro inexistente na RPC)', (await rpc('sc_my_checkout_quote', { p_purpose: 'subscription', p_tier: 'basico', p_period_days: 30, p_state_code: 'SP' }, sub.token)).status >= 400);
const ufC = await rpc('sc_my_checkout_simulate', { p_purpose: 'subscription', p_idempotency_key: 'uf-' + run, p_tier: 'basico', p_period_days: 30 }, adv.token);
ok('checkout cobra o valor estadual e congela na intenção', sql(`select amount_cents from sc_payment_intents where id='${ufC.body}'`) === '3000');

console.log('== Ordem 22 — isolamento simulado × real, rotas bloqueadas');
r = await rpc('sc_admin_financial_segregation_report', {}, S);
ok('relatório separa simulado de real (nenhuma linha real)', r.body?.length > 0 && r.body.every((x) => x.origin === 'simulated'), JSON.stringify(r.body));
ok('modo padrão = simulation', (await rpc('sc_admin_operating_mode', {}, S)).body === 'simulation');
ok('provedor real (adapter_ready) recusado em modo simulation', code(await rpc('sc_admin_create_payment_intent', { p_user_id: sub.id, p_purpose: 'wallet_topup', p_amount_cents: 100, p_provider: 'ggpix', p_provider_reference: 'r1' }, S)) === '55000');
ok('produção sem token de confirmação → 22023', code(await rpc('sc_admin_set_operating_mode', { p_mode: 'production' }, S)) === '22023');
ok('produção com ledger simulado → 55000', code(await rpc('sc_admin_set_operating_mode', { p_mode: 'production', p_confirm: 'ENTER_PRODUCTION' }, S)) === '55000');
console.log('  (limpando ledger simulado do stack local descartável para testar a virada)');
sql(`truncate public.sc_refunds, public.sc_chargebacks, public.sc_webhook_events, public.sc_payment_intents, public.sc_payouts, public.sc_wallet_ledger cascade; update public.sc_wallet set balance_cents=0, bonus_balance_cents=0`);
r = await rpc('sc_admin_set_operating_mode', { p_mode: 'production', p_confirm: 'ENTER_PRODUCTION' }, S);
ok('produção com ledger limpo → ok', r.status < 300, JSON.stringify(r.body));
ok('em produção o checkout simulado é recusado (55000)', code(await rpc('sc_my_checkout_simulate', { p_purpose: 'wallet_topup', p_idempotency_key: 'prod-' + run, p_amount_cents: 100 }, sub.token)) === '55000');
ok('em produção o provedor simulator é recusado na intenção (55000)', code(await rpc('sc_admin_create_payment_intent', { p_user_id: sub.id, p_purpose: 'wallet_topup', p_amount_cents: 100, p_provider: 'simulator', p_provider_reference: 'r2' }, S)) === '55000');
ok('produção → simulation recusado (mão única)', code(await rpc('sc_admin_set_operating_mode', { p_mode: 'simulation' }, S)) === '55000');
ok('provedor real continua bloqueado em produção (lifecycle/feature charge desligados)', code(await rpc('sc_admin_create_payment_intent', { p_user_id: sub.id, p_purpose: 'wallet_topup', p_amount_cents: 100, p_provider: 'ggpix', p_provider_reference: 'r3' }, S)) === '55000');
sql(`update public.sc_financial_system_config set operating_mode='simulation'`);

console.log(`\n${pass} ok, ${fails.length} falhas`);
if (fails.length) { console.log(fails.join('\n')); process.exit(1); }
