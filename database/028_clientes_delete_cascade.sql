-- Garante integridade referencial em cascata (ou set null) ao excluir um cliente.
-- Seguro para reexecução e compatível com bancos criados manualmente antes das migrations.
do $$
declare
  spec record;
  existing_constraint name;
begin
  for spec in
    select *
    from (
      values
        ('oportunidades', 'cliente_id', 'clientes', 'c'),
        ('oportunidade_historico', 'oportunidade_id', 'oportunidades', 'c'),
        ('interacoes', 'cliente_id', 'clientes', 'c'),
        ('interacoes', 'contato_id', 'contatos_cliente', 'n'),
        ('interacao_participantes', 'interacao_id', 'interacoes', 'c'),
        ('interacao_participantes', 'contato_id', 'contatos_cliente', 'n'),
        ('projetos', 'cliente_id', 'clientes', 'c'),
        ('projeto_membros', 'projeto_id', 'projetos', 'c'),
        ('projeto_marcos', 'projeto_id', 'projetos', 'c'),
        ('projeto_entregaveis', 'projeto_id', 'projetos', 'c'),
        ('projeto_mensagens', 'projeto_id', 'projetos', 'c'),
        ('projeto_reunioes', 'projeto_id', 'projetos', 'c'),
        ('tarefas', 'projeto_id', 'projetos', 'c'),
        ('tarefa_responsavel', 'tarefa_id', 'tarefas', 'c'),
        ('tarefa_comentarios', 'projeto_tarefa_id', 'tarefas', 'c'),
        ('tarefa_comentarios', 'cliente_tarefa_id', 'cliente_tarefas', 'c'),
        ('contatos_cliente', 'cliente_id', 'clientes', 'c'),
        ('cliente_tarefas', 'cliente_id', 'clientes', 'c'),
        ('cliente_tarefas', 'interacao_id', 'interacoes', 'n'),
        ('cliente_tarefa_responsaveis', 'cliente_tarefa_id', 'cliente_tarefas', 'c'),
        ('documentos', 'cliente_id', 'clientes', 'c'),
        ('documentos', 'projeto_id', 'projetos', 'c'),
        ('documentos', 'interacao_id', 'interacoes', 'n'),
        ('documentos', 'projeto_tarefa_id', 'tarefas', 'c'),
        ('documentos', 'cliente_tarefa_id', 'cliente_tarefas', 'c'),
        ('canais', 'projeto_id', 'projetos', 'n'),
        ('editais', 'projeto_id', 'projetos', 'n'),
        ('edital_checklist', 'tarefa_projeto_id', 'tarefas', 'n')
    ) as t(child_table, child_col, parent_table, delete_action)
  loop
    if to_regclass(format('public.%I', spec.child_table)) is null
       or to_regclass(format('public.%I', spec.parent_table)) is null then
      continue;
    end if;

    if not exists (
      select 1
      from information_schema.columns
      where table_schema = 'public'
        and table_name = spec.child_table
        and column_name = spec.child_col
    ) then
      continue;
    end if;

    select c.conname
    into existing_constraint
    from pg_constraint c
    join pg_attribute a
      on a.attrelid = c.conrelid
     and a.attnum = c.conkey[1]
    where c.contype = 'f'
      and c.conrelid = to_regclass(format('public.%I', spec.child_table))
      and c.confrelid = to_regclass(format('public.%I', spec.parent_table))
      and array_length(c.conkey, 1) = 1
      and a.attname = spec.child_col
      and c.confdeltype <> spec.delete_action
    limit 1;

    if existing_constraint is not null then
      execute format(
        'alter table public.%I drop constraint %I',
        spec.child_table,
        existing_constraint
      );
      execute format(
        'alter table public.%I add constraint %I foreign key (%I) references public.%I(id) on delete %s',
        spec.child_table,
        existing_constraint,
        spec.child_col,
        spec.parent_table,
        case when spec.delete_action = 'c' then 'cascade' else 'set null' end
      );
    end if;
  end loop;
end
$$;
