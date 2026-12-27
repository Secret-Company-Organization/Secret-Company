-- Hardening de baixo risco, sem mudança de comportamento: adiciona search_path fixo à função
-- sc_sensitive_specialty_declarations_enabled(), apontada pelo advisor de segurança do Supabase
-- (function_search_path_mutable) nesta etapa de homologação (#66). O corpo não referencia nenhum
-- objeto dependente de schema (é só "select false"), então não há mudança de resultado — apenas
-- alinha a função ao padrão já usado em todo o restante do projeto (search_path='').
-- Preparada, não aplicada em produção.
create or replace function public.sc_sensitive_specialty_declarations_enabled()
returns boolean
language sql
immutable
set search_path = ''
as $function$ select false $function$;
