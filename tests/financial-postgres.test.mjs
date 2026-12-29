// Opt-in. Somente o PostgreSQL descartável, sem porta, rede, volume ou credenciais externas.
import {createRequire} from 'node:module'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createFinancialClient} from '../assets/js/financial-client.mjs'

const ref = '4cf64b7'
const git = (...args) => execFileSync('git',args,{encoding:'utf8'})
const docker = (...args) => execFileSync('docker',args,{encoding:'utf8'}).trim()
const A = '00000000-0000-4000-8000-000000000001'
const B = '00000000-0000-4000-8000-000000000002'
const staff = '00000000-0000-4000-8000-000000000003'
const quote = v => "'" + (typeof v === 'object' ? JSON.stringify(v) : String(v)).replaceAll("'","''") + "'"

test('Ordem 18 no PostgreSQL 17 local', {skip:process.env.SC_TEST_LOCAL_PG !== '1'}, async () => {
  const files = git('ls-tree','-r','--name-only',ref,'supabase/migrations').split(/\r?\n/)
    .filter(path=>/\/(20261228130000_plan_tier_quota_infrastructure|20261228130100_plan_tier_expansion_for_financial_backend|20261229092000_media_quota_status_rpc|2026123[01]\d{6}_financial_\w+)\.sql$/.test(path))
  assert.equal(files.length,11)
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
    for(const path of files) sql(git('show',ref+':'+path))
    let user = staff, aal = 'aal2'
    const rpc = async (name,args={}) => {
      assert.match(name,/^sc_[a-z_]+$/)
      const params = Object.entries(args).map(([key,value])=>{
        assert.match(key,/^p_[a-z_]+$/)
        return key+'=>'+quote(value)
      }).join(',')
      const fn = 'public.'+name+'('+params+')'
      const scalar = ['sc_my_checkout_simulate','sc_my_request_payout','sc_admin_simulate_transfer','sc_is_staff','sc_wallet_balance','sc_financial_system_status','sc_admin_simulate_payment','sc_admin_simulate_payment_intent','sc_admin_simulate_payment_outcome','sc_admin_set_financial_suspension'].includes(name)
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
    const browser=process.env.SC_TEST_BROWSER==='1'?createRequire(import.meta.url)('./financial-browser.cjs'):null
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
    // Vetores aritméticos sintéticos, exclusivos do banco efêmero.
    const asUser=(uid,q)=>sql("set role authenticated; set test.uid='"+uid+"'; set test.aal='aal2'; "+q)
    const admin=q=>asUser(staff,q)
    admin(`select sc_admin_set_gift('fixture','Teste',20,true);
      select sc_admin_set_live_billing(20,true);
      select sc_admin_set_commission_rule('gift',500,true);
      select sc_admin_set_commission_rule('live_minute',500,true);`)
    await call('sc_my_media_quota_status')
    user=staff
    const secondary='sc_admin_set_secondary_payment_provider'
    await call(secondary,{provider_id:'ggpix'})
    assert.ok((await call('sc_admin_payment_providers_list')).find(p=>p.id==='ggpix').is_secondary)
    await call(secondary)
    const method={provider_id:'simulator',method:'sandbox'}
    await call('sc_admin_set_payment_provider_method',{...method,enabled:false})
    assert.deepEqual(await call('sc_public_payment_methods'),[])
    await call('sc_admin_set_payment_provider_method',{...method,enabled:true})
    assert.deepEqual(await call('sc_public_payment_methods'),[method])
    user=A
    const checkout='sc_my_checkout_simulate'
    const subscription={purpose:'subscription',tier:'premium',period_days:1,idempotency_key:B}
    await assert.rejects(call(checkout,subscription),{code:'55000'})
    // Reutiliza o vetor sintético da Ordem 16 no banco descartável.
    admin("select sc_admin_set_pricing('premium',1,"+input.amount_cents+",true,'BRL')")
    await call(checkout,subscription)
    assert.equal((await call('sc_my_plan'))[0].effective_tier,'premium')
    const topup={purpose:input.purpose,amount_cents:input.amount_cents,idempotency_key:A}
    const top=await call(checkout,topup)
    assert.equal(await call(checkout,topup),top)
    assert.equal((await call('sc_my_payout_overview'))[0].eligible_cents,0)
    assert.equal((await call('sc_my_live_minute_rate'))[0].commission_bps,500)
    const gift={recipient_id:B,gift_slug:'fixture',idempotency_key:A}
    await call('sc_send_gift',gift)
    assert.throws(()=>asUser(A,"select sc_charge_private_broadcast_minute('fixture',1,'"+A+"','"+B+"')"),e=>e.stderr.includes('42501'))
    sql("set role service_role; select sc_charge_private_broadcast_minute('fixture',1,'"+A+"','"+B+"')")
    assert.equal(asUser(B,'select count(*) from sc_payment_intents'),'0')
    assert.equal(asUser(staff,'select count(*) from sc_gift_events'),'0')
    user=B
    assert.equal(await call('sc_wallet_balance'),38)
    assert.equal((await call('sc_my_payout_overview'))[0].eligible_cents,38)
    await assert.rejects(call('sc_my_request_payout',{amount_cents:39}),{code:'23514'})
    const focused=process.env.SC_RATE_CHECK==='1'
    if(browser)await browser(rpc,['anunciante'])
    if(!browser||focused)await call('sc_my_request_payout')
    await assert.rejects(call('sc_my_request_payout'),{code:'55000'})
    assert.equal((await call('sc_my_payout_overview'))[0].pending_cents,38)
    user=staff
    const transfer={advertiser_id:B,amount_cents:38,mark_paid:true}
    await assert.rejects(call('sc_admin_simulate_transfer',transfer),{code:'22023'})
    assert.equal(asUser(A,'select count(*) from sc_payouts'),'0')
    assert.equal(asUser(B,'select count(*) from sc_payouts'),'1')
    user=A
    assert.deepEqual(await call('sc_my_payouts'),[])
    user=B
    assert.equal((await call('sc_my_payouts')).length,1)
    user=staff
    const [row]=await call('sc_admin_payouts_list')
    await call('sc_admin_mark_payout_paid',{payout_id:row.id})
    await call(outcome,{intent_id:top,outcome:'refunded',amount_cents:83})
    assert.ok((await call('sc_admin_refunds_and_chargebacks')).some(r=>r.clawed_back_cents===83))
    user=A
    await call('sc_send_gift',{...gift,recipient_id:staff,idempotency_key:B})
    user=staff
    await call('sc_admin_simulate_transfer',{...transfer,advertiser_id:staff,amount_cents:19})
    const [commercial]=await call('sc_admin_financial_overview')
    const [testing]=await call('sc_admin_financial_overview',{include_simulator:true})
    assert.equal(commercial.revenue_cents,0)
    assert.ok(testing.revenue_cents>0)
    assert.ok((await call('sc_admin_payment_provider_history',{provider_id:'simulator'})).some(r=>r.kind.startsWith('transaction:')))
    const create=id=>admin("select sc_admin_create_payment_intent('"+A+"','wallet_topup',123,'"+id+"','fixture','{}','retry')")
    const first=create('simulator')
    admin("select sc_admin_register_payment_provider('fixture','Teste','simulator'); select sc_admin_set_payment_provider_feature('fixture','charge',true)")
    await call('sc_admin_set_default_payment_provider',{provider_id:'fixture'})
    assert.equal(create('fixture'),first)
    assert.equal(asUser(A,"select string_agg(provider,',') from sc_payment_intents where idempotency_key='retry'"),'simulator')
    await call('sc_admin_report_payment_provider_health',{provider_id:'fixture',status:'down',note:'teste'})
    assert.throws(()=>create('fixture'),e=>e.stderr.includes('55000'))
    for(const name of ['payment_providers_list','payment_provider_audit_log']) await call('sc_admin_'+name)
    await call('sc_admin_replace_default_payment_provider',{new_provider_id:'simulator',suspend_old:true,reason:'teste'})
    assert.equal((await call('sc_admin_payment_providers_list')).find(p=>p.id==='fixture').lifecycle,'disabled')
    const summary=await call('sc_admin_provider_reconciliation_summary')
    assert.ok(summary.some(r=>r.provider==='simulator'&&r.refunded_cents>0))
    if(browser){
      await browser(rpc,['admin','mfa'])
      if(!focused)assert.ok((await call('sc_public_payment_methods')).some(r=>r.method==='pix'))
      user=A
      await browser(rpc,['assinante'])
      user=staff
    }
    await call('sc_admin_set_financial_suspension',{suspended:true,reason:'teste local'})
    const pending=await call(intent,input)
    await assert.rejects(call(outcome,{intent_id:pending,outcome:'succeeded'}),{code:'55000'})
    assert.ok((await call('sc_admin_financial_alerts')).some(a=>a.alert_type==='system_suspended'))
    user=A
    assert.equal(await call('sc_wallet_balance'),browser&&!focused?81:80)
  }finally{docker('rm','-f',id)}
})
