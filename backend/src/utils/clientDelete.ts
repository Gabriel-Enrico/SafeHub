import { recordAudit } from './audit.js';

export type QueryableClient = {
  query<T = Record<string, unknown>>(
    sql: string,
    values?: unknown[]
  ): Promise<{ rows: T[]; rowCount?: number | null }>;
};

export interface DeleteClientResult {
  deletedId: number;
  nome: string;
  storagePaths: string[];
}

type SchemaColumnRow = { table_name: string; column_name: string };
type IdRow = { id: number };

function buildPolymorphicClause(
  typeColumn: string,
  idColumn: string,
  pairs: Array<[string, number[]]>,
  startParam = 1
) {
  const parts: string[] = [];
  const values: unknown[] = [];

  for (const [entityType, ids] of pairs) {
    if (!ids.length) continue;
    values.push(entityType, ids);
    const typeParam = startParam + values.length - 2;
    const idsParam = startParam + values.length - 1;
    parts.push(`(${typeColumn} = $${typeParam} and ${idColumn} = any($${idsParam}::int[]))`);
  }

  return { clause: parts.join(' or '), values };
}

async function selectIds(
  client: QueryableClient,
  sql: string,
  values: unknown[]
): Promise<number[]> {
  const res = await client.query<IdRow>(sql, values);
  return res.rows.map((row) => row.id);
}

export async function deleteClientCascade(
  client: QueryableClient,
  clientId: number,
  actorUserId: number | null
): Promise<DeleteClientResult | null> {
  const clientRow = await client.query<{ id: number; nome: string }>(
    'select id, nome from public.clientes where id = $1 for update',
    [clientId]
  );
  if (!clientRow.rows.length) return null;

  const schemaResult = await client.query<SchemaColumnRow>(
    `select table_name, column_name
     from information_schema.columns
     where table_schema = 'public'`
  );
  const schemaMap = new Map<string, Set<string>>();
  for (const row of schemaResult.rows) {
    let cols = schemaMap.get(row.table_name);
    if (!cols) {
      cols = new Set<string>();
      schemaMap.set(row.table_name, cols);
    }
    cols.add(row.column_name);
  }
  const hasTable = (table: string) => schemaMap.has(table);
  const hasColumn = (table: string, column: string) =>
    schemaMap.get(table)?.has(column) ?? false;

  const projectIds = hasTable('projetos')
    ? await selectIds(client, 'select id from public.projetos where cliente_id = $1', [clientId])
    : [];
  const opportunityIds = hasTable('oportunidades')
    ? await selectIds(client, 'select id from public.oportunidades where cliente_id = $1', [clientId])
    : [];
  const interactionIds = hasTable('interacoes')
    ? await selectIds(client, 'select id from public.interacoes where cliente_id = $1', [clientId])
    : [];
  const contactIds = hasTable('contatos_cliente')
    ? await selectIds(client, 'select id from public.contatos_cliente where cliente_id = $1', [clientId])
    : [];
  const clientTaskIds = hasTable('cliente_tarefas')
    ? await selectIds(client, 'select id from public.cliente_tarefas where cliente_id = $1', [clientId])
    : [];
  const projectTaskIds =
    hasTable('tarefas') && projectIds.length
      ? await selectIds(client, 'select id from public.tarefas where projeto_id = any($1::int[])', [projectIds])
      : [];

  const storagePaths: string[] = [];
  if (hasTable('documentos')) {
    const docConditions: string[] = [];
    const docValues: unknown[] = [];

    if (hasColumn('documentos', 'cliente_id')) {
      docValues.push(clientId);
      docConditions.push(`cliente_id = $${docValues.length}`);
    }
    if (projectIds.length && hasColumn('documentos', 'projeto_id')) {
      docValues.push(projectIds);
      docConditions.push(`projeto_id = any($${docValues.length}::int[])`);
    }
    if (interactionIds.length && hasColumn('documentos', 'interacao_id')) {
      docValues.push(interactionIds);
      docConditions.push(`interacao_id = any($${docValues.length}::int[])`);
    }
    if (projectTaskIds.length && hasColumn('documentos', 'projeto_tarefa_id')) {
      docValues.push(projectTaskIds);
      docConditions.push(`projeto_tarefa_id = any($${docValues.length}::int[])`);
    }
    if (clientTaskIds.length && hasColumn('documentos', 'cliente_tarefa_id')) {
      docValues.push(clientTaskIds);
      docConditions.push(`cliente_tarefa_id = any($${docValues.length}::int[])`);
    }

    if (docConditions.length) {
      const deletedDocs = await client.query<{ diretorio: string | null }>(
        `delete from public.documentos where ${docConditions.join(' or ')} returning diretorio`,
        docValues
      );
      for (const doc of deletedDocs.rows) {
        const path = doc.diretorio?.trim();
        if (path) storagePaths.push(path);
      }
    }
  }

  const allEntityPairs: Array<[string, number[]]> = [
    ['cliente', [clientId]],
    ['contato', contactIds],
    ['interacao', interactionIds],
    ['projeto', projectIds],
    ['tarefa_projeto', projectTaskIds],
    ['tarefa_cliente', clientTaskIds],
  ];

  if (hasTable('outlook_event_links')) {
    const { clause, values } = buildPolymorphicClause('vinculo_tipo', 'vinculo_id', allEntityPairs);
    if (clause) {
      await client.query(`delete from public.outlook_event_links where ${clause}`, values);
    }
  }

  if (hasTable('biblioteca_documentos') && hasColumn('biblioteca_documentos', 'vinculo_tipo')) {
    const { clause, values } = buildPolymorphicClause('vinculo_tipo', 'vinculo_id', [
      ['cliente', [clientId]],
      ['projeto', projectIds],
      ['tarefa_projeto', projectTaskIds],
      ['tarefa_cliente', clientTaskIds],
    ]);
    if (clause) {
      await client.query(
        `update public.biblioteca_documentos set vinculo_tipo = null, vinculo_id = null where ${clause}`,
        values
      );
    }
  }

  if (hasTable('tarefa_historico')) {
    const { clause, values } = buildPolymorphicClause('origem', 'tarefa_id', [
      ['projeto', projectTaskIds],
      ['interacao', clientTaskIds],
    ]);
    if (clause) {
      await client.query(`delete from public.tarefa_historico where ${clause}`, values);
    }
  }

  if (hasTable('notificacoes')) {
    const { clause, values } = buildPolymorphicClause('referencia_tipo', 'referencia_id', [
      ['cliente', [clientId]],
      ['projeto', projectIds],
      ['tarefa_projeto', projectTaskIds],
      ['tarefa_cliente', clientTaskIds],
      ['oportunidade', opportunityIds],
    ]);
    if (clause) {
      await client.query(`delete from public.notificacoes where ${clause}`, values);
    }
  }

  if (hasColumn('edital_checklist', 'tarefa_projeto_id') && projectTaskIds.length) {
    await client.query(
      'update public.edital_checklist set tarefa_projeto_id = null where tarefa_projeto_id = any($1::int[])',
      [projectTaskIds]
    );
  }
  if (hasColumn('editais', 'projeto_id') && projectIds.length) {
    await client.query(
      'update public.editais set projeto_id = null where projeto_id = any($1::int[])',
      [projectIds]
    );
  }
  if (hasColumn('canais', 'projeto_id') && projectIds.length) {
    await client.query(
      'update public.canais set projeto_id = null where projeto_id = any($1::int[])',
      [projectIds]
    );
  }

  if (hasTable('tarefa_comentarios')) {
    const commentConditions: string[] = [];
    const commentValues: unknown[] = [];
    if (projectTaskIds.length && hasColumn('tarefa_comentarios', 'projeto_tarefa_id')) {
      commentValues.push(projectTaskIds);
      commentConditions.push(`projeto_tarefa_id = any($${commentValues.length}::int[])`);
    }
    if (clientTaskIds.length && hasColumn('tarefa_comentarios', 'cliente_tarefa_id')) {
      commentValues.push(clientTaskIds);
      commentConditions.push(`cliente_tarefa_id = any($${commentValues.length}::int[])`);
    }
    if (commentConditions.length) {
      await client.query(
        `delete from public.tarefa_comentarios where ${commentConditions.join(' or ')}`,
        commentValues
      );
    }
  }

  if (hasTable('tarefa_responsavel') && projectTaskIds.length) {
    await client.query(
      'delete from public.tarefa_responsavel where tarefa_id = any($1::int[])',
      [projectTaskIds]
    );
  }
  if (hasTable('cliente_tarefa_responsaveis') && clientTaskIds.length) {
    await client.query(
      'delete from public.cliente_tarefa_responsaveis where cliente_tarefa_id = any($1::int[])',
      [clientTaskIds]
    );
  }
  if (hasTable('tarefas') && projectTaskIds.length) {
    await client.query('delete from public.tarefas where id = any($1::int[])', [projectTaskIds]);
  }
  if (hasTable('cliente_tarefas') && clientTaskIds.length) {
    await client.query('delete from public.cliente_tarefas where cliente_id = $1', [clientId]);
  }

  for (const projectChildTable of [
    'projeto_membros',
    'projeto_marcos',
    'projeto_entregaveis',
    'projeto_mensagens',
    'projeto_reunioes',
  ]) {
    if (hasTable(projectChildTable) && projectIds.length) {
      await client.query(
        `delete from public.${projectChildTable} where projeto_id = any($1::int[])`,
        [projectIds]
      );
    }
  }

  if (hasTable('projetos') && projectIds.length) {
    await client.query('delete from public.projetos where cliente_id = $1', [clientId]);
  }

  if (hasTable('interacao_participantes')) {
    const participantConditions: string[] = [];
    const participantValues: unknown[] = [];
    if (interactionIds.length) {
      participantValues.push(interactionIds);
      participantConditions.push(`interacao_id = any($${participantValues.length}::int[])`);
    }
    if (contactIds.length) {
      participantValues.push(contactIds);
      participantConditions.push(`contato_id = any($${participantValues.length}::int[])`);
    }
    if (participantConditions.length) {
      await client.query(
        `delete from public.interacao_participantes where ${participantConditions.join(' or ')}`,
        participantValues
      );
    }
  }

  if (hasTable('interacoes') && interactionIds.length) {
    await client.query('delete from public.interacoes where cliente_id = $1', [clientId]);
  }
  if (hasTable('contatos_cliente') && contactIds.length) {
    await client.query('delete from public.contatos_cliente where cliente_id = $1', [clientId]);
  }

  if (hasTable('oportunidade_historico') && opportunityIds.length) {
    await client.query(
      'delete from public.oportunidade_historico where oportunidade_id = any($1::int[])',
      [opportunityIds]
    );
  }
  if (hasTable('oportunidades') && opportunityIds.length) {
    await client.query('delete from public.oportunidades where cliente_id = $1', [clientId]);
  }

  const deleted = await client.query<{ id: number }>(
    'delete from public.clientes where id = $1 returning id',
    [clientId]
  );
  if (!deleted.rows.length) return null;

  await recordAudit(client, actorUserId, 'cliente', clientId, 'excluido', {
    nome: clientRow.rows[0].nome,
  });

  return {
    deletedId: clientId,
    nome: clientRow.rows[0].nome,
    storagePaths,
  };
}
