-- O SafeHub acessa os dados do sistema pela API Fastify. O frontend usa o
-- Supabase somente para autenticação; tabelas públicas não ficam expostas pela
-- Data API para as chaves anon/authenticated.
-- Execute conectado como postgres (ou o dono do schema public).

revoke all privileges on all tables in schema public from anon, authenticated;
revoke all privileges on all sequences in schema public from anon, authenticated;
revoke usage on schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

do $$
declare
  tabela record;
begin
  for tabela in
    select tablename
    from pg_tables
    where schemaname = 'public'
  loop
    execute format(
      'alter table public.%I enable row level security',
      tabela.tablename
    );
  end loop;
end
$$;

alter default privileges in schema public
  revoke all privileges on tables from anon, authenticated;
alter default privileges in schema public
  revoke all privileges on sequences from anon, authenticated;
