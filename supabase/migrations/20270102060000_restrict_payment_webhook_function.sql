-- Correção de segurança (#66): a Ordem 35b fez DROP + CREATE de sc_process_payment_webhook_event para
-- mudar a assinatura e, com isso, perdeu o REVOKE das migrations anteriores. Função nova nasce
-- executável por PUBLIC: qualquer cliente podia confirmar a própria cobrança via /rest/v1/rpc.
-- Só a API (service_role), depois de validar a assinatura do provedor, pode executá-la.
revoke all on function public.sc_process_payment_webhook_event(text,text,text,text,jsonb,int,text) from public, anon, authenticated;
grant execute on function public.sc_process_payment_webhook_event(text,text,text,text,jsonb,int,text) to service_role;
