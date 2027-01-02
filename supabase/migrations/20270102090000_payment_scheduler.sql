-- Agendador financeiro (#66). pg_cron e pg_net já vêm no Supabase, sem custo adicional. Em um Postgres sem
-- essas extensões (testes locais) a migration não faz nada.
-- A cada minuto: manutenção no banco e, só se houver consulta vencida, um GET público em /health da API,
-- que dispara a varredura. Nenhum segredo sai do banco, e sem pendência a API continua dormindo.
do $mig$
begin
  if (select count(*) from pg_available_extensions where name in ('pg_cron','pg_net')) < 2 then
    raise notice 'pg_cron/pg_net indisponíveis: agendador não instalado';
    return;
  end if;
  create extension if not exists pg_cron;
  create extension if not exists pg_net with schema extensions;

  perform cron.schedule('sc-payment-housekeeping', '* * * * *', 'select sc_private.sc_payment_housekeeping()');
  perform cron.schedule('sc-payment-sweep', '* * * * *',
    $job$select net.http_get(url := 'https://secret-live-api-preview.up.railway.app/health', timeout_milliseconds := 15000)
         where sc_private.sc_payment_reconciliation_due()$job$);
  -- A API só envia os avisos de vencimento com a mídia ao vivo ligada; aqui eles não dependem disso.
  -- sc_notice_log impede aviso repetido mesmo que os dois rodem.
  perform cron.schedule('sc-subscription-notices', '17 * * * *', 'select public.sc_dispatch_subscription_notices()');
  perform cron.schedule('sc-cron-log-retention', '40 4 * * *',
    $job$delete from cron.job_run_details where end_time < now() - interval '7 days'$job$);
end;
$mig$;
