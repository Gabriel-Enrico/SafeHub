-- Acelera a paginação de auditoria_eventos ordenada por (criado_em desc, id desc).
create index if not exists auditoria_eventos_criado_id_idx
  on public.auditoria_eventos (criado_em desc, id desc);

create index if not exists auditoria_eventos_entidade_criado_id_idx
  on public.auditoria_eventos (entidade, criado_em desc, id desc);
