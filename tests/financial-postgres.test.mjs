// Opt-in. Somente o PostgreSQL descartável, sem porta, rede, volume ou credenciais externas.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createFinancialClient} from '../assets/js/financial-client.mjs'

const ref = '23648ddc3dbe40273e9970b6d95e03051a664540'
const git = (...args) => execFileSync('git',args,{encoding:'utf8'})
const docker = (...args) => execFileSync('docker',args,{encoding:'utf8'}).trim()
const A = '00000000-0000-4000-8000-000000000001'
const B = '00000000-0000-4000-8000-000000000002'
const staff = '00000000-0000-4000-8000-000000000003'
const quote = v => "'" + (typeof v === 'object' ? JSON.stringify(v) : String(v)).replaceAll("'","''") + "'"

test('Ordem 13 no PostgreSQL 17 local', {skip:process.env.SC_TEST_LOCAL_PG !== '1'}, async () => {
  const files = git('ls-tree','-r','--name-only',ref,'supabase/migrations').split(/\r?\n/)
    .filter(path=>/\/(20261228130000_plan_tier_quota_infrastructure|2026123[01]\d{6}_financial_\w+)\.sql$/.test(path))
  assert.equal(files.length,6)
  const id = docker('run','--pull=never','--rm','-d','--network','none','--tmpfs','/var/lib/postgresql/data',
    '-e','POSTGRES_HOST_AUTH_METHOD=trust','postgres:17')
  const sql = input => execFileSync('docker',['exec','-i',id,'psql','-XqAt','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-U','postgres'],
    {input,encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim()
  try {
    docker('exec',id,'sh','-c','for i in $(seq 1 40); do pg_isready -h 127.0.0.1 -U postgres && exit 0; sleep 1; done; exit 1')
    sql(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create schema sc_private;
      create table auth.users(id uuid primary key);
      insert into auth.users values ('${A}'),('${B}'),('${staff}');
      create table advertiser_media(user_id uuid,media_type text,review_status text);
      create function auth.uid() returns uuid language sql as $$select current_setting('test.uid')::uuid$$;
      create function auth.jwt() returns jsonb language sql as $$select jsonb_build_object('aal',current_setting('test.aal'))$$;
      create function sc_is_staff() returns boolean language sql as $$select auth.uid()='${staff}'::uuid$$;
      grant usage on schema auth to authenticated,anon;
    `)
    // O mesmo timestamp consta na versão anterior. Cada sessão psql sem COMMIT é descartada.
    const prior=git('show','159999e:'+files[0])
    sql('begin;\n'+prior+'\nrollback;')
    assert.throws(()=>sql('begin;\n'+prior+'\n'+git('show',ref+':'+files[0])),
      error=>/42P07.*sc_advertiser_plan/.test(error.stderr))
    for(const path of files) sql(git('show',ref+':'+path))
    let user = staff, aal = 'aal2'
    const rpc = async (name,args={}) => {
      assert.match(name,/^sc_[a-z_]+$/)
      const params = Object.entries(args).map(([key,value])=>{
        assert.match(key,/^p_[a-z_]+$/)
        return key+'=>'+quote(value)
      }).join(',')
      const fn = 'public.'+name+'('+params+')'
      const scalar = ['sc_is_staff','sc_wallet_balance','sc_financial_system_status','sc_admin_simulate_payment','sc_admin_simulate_payment_intent','sc_admin_simulate_payment_outcome','sc_admin_set_financial_suspension'].includes(name)
      const query = scalar ? 'select to_json('+fn+')' : "select coalesce(json_agg(t),'[]') from "+fn+" as t"
      try{
        const out=sql(`set role authenticated;set test.uid='${user}';set test.aal='${aal}';${query};`)
        return {data:out?JSON.parse(out):null}
      }catch(e){
        const code=e.stderr?.match(/ERROR:\s+([A-Z0-9]{5}):/)?.[1]
        if(!code)throw e
        return {error:{code}}
      }
    }
    const {call} = createFinancialClient({supabaseUrl:'http://127.0.0.1',rpc,auth:{
      getUser:async()=>({data:{user:{id:user}}}),
      mfa:{getAuthenticatorAssuranceLevel:async()=>({data:{currentLevel:aal}})}
    }},{isolatedSimulator:true})
    const input={user_id:A,purpose:'wallet_topup',amount_cents:123}
    const intent='sc_admin_simulate_payment_intent', outcome='sc_admin_simulate_payment_outcome'
    aal='aal1'
    assert.equal((await rpc(intent,{p_user_id:A,p_purpose:'wallet_topup',p_amount_cents:123})).error.code,'42501')
    await assert.rejects(call(intent,input),{code:'MFA'})
    aal='aal2';user=B
    assert.equal((await rpc('sc_admin_wallet_statement',{p_user_id:A})).error.code,'42501')
    await assert.rejects(call(intent,input),{code:'42501'})
    user=staff
    const intent_id=await call(intent,input)
    await call(outcome,{intent_id,outcome:'succeeded'})
    await call(outcome,{intent_id,outcome:'refunded',amount_cents:23})
    user=A
    assert.equal(await call('sc_wallet_balance'),100)
    assert.equal((await call('sc_wallet_statement')).length,2)
    user=B
    assert.equal(await call('sc_wallet_balance'),0)
    assert.deepEqual(await call('sc_wallet_statement'),[])
    user=staff
    await call('sc_admin_simulate_payment',{...input,outcome:'failed'})
    assert.equal((await call('sc_admin_wallet_statement',{user_id:A})).length,2)
    for(const name of ['financial_overview','financial_alerts','financial_reconciliation','financial_system_status','subscriptions_list','pending_payments','payouts_list','refunds_and_chargebacks','commission_summary','financial_audit_log'])
      await call('sc_admin_'+name)
    assert.equal(await call('sc_financial_system_status'),false)
    assert.deepEqual(await call('sc_public_pricing'),[])
    assert.deepEqual(await call('sc_public_gifts'),[])
    assert.equal((await call('sc_my_plan'))[0].effective_tier,'gratuito')
    await call('sc_admin_simulate_payment',{...input,purpose:'subscription',metadata:{tier:'premium',period_days:1},outcome:'succeeded'})
    user=A
    assert.equal((await call('sc_my_plan'))[0].effective_tier,'premium')
    user=staff
    assert.ok(!(await rpc('sc_admin_set_financial_suspension',{p_suspended:true,p_reason:'teste local'})).error)
    const pending=await call(intent,input)
    await assert.rejects(call(outcome,{intent_id:pending,outcome:'succeeded'}),{code:'55000'})
    assert.ok((await call('sc_admin_financial_alerts')).some(a=>a.alert_type==='system_suspended'))
    user=A
    assert.equal(await call('sc_wallet_balance'),100)
  }finally{docker('rm','-f',id)}
})
