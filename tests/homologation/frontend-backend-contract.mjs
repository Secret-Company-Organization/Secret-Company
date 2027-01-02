// Contrato estático frontend↔backend: toda RPC da whitelist de assets/js/financial-client.mjs deve existir
// no banco com os nomes de parâmetro `p_<arg>` esperados, e todo parâmetro SEM default no banco deve ser
// coberto por algum argumento do cliente. Roda contra o stack local (`supabase db reset --local` antes).
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const DB = process.env.SC_DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const src = fs.readFileSync(new URL('../../assets/js/financial-client.mjs', import.meta.url), 'utf8');
const entries = [...src.matchAll(/\b(sc_[a-z0-9_]+):\s*\[([^\]]*)\]/g)].map((m) => [m[1], [...m[2].matchAll(/'([a-z0-9_]+)(\??)'/g)].map((a) => ({ name: a[1], optional: a[2] === '?' }))]);
const rows = execFileSync('psql', [DB, '-At', '-F', '|', '-c', `select p.proname, coalesce(array_to_string(p.proargnames,','),''), p.pronargs, p.pronargdefaults from pg_proc p where p.pronamespace='public'::regnamespace`], { encoding: 'utf8' })
  .trim().split('\n').map((l) => { const [n, a, c, d] = l.split('|'); return { n, args: a ? a.split(',') : [], c: +c, d: +d }; });
let bad = 0;
for (const [name, args] of entries) {
  const cands = rows.filter((r) => r.n === name);
  if (!cands.length) { console.log('FALTA no banco:', name); bad++; continue; }
  const need = new Set(args.map((a) => 'p_' + a.name));
  const okSig = cands.some((r) => {
    const required = r.args.slice(0, r.c - r.d);
    return [...need].every((a) => r.args.includes(a) || a === 'p_metadata') && required.every((a) => need.has(a));
  });
  if (!okSig) { console.log('ASSINATURA incompatível:', name, 'cliente=', [...need].join(','), 'banco=', cands.map((r) => r.args.join(',')).join(' | ')); bad++; }
}
console.log(`${entries.length} RPCs da whitelist verificadas, ${bad} incompatibilidades`);
process.exit(bad ? 1 : 0);
