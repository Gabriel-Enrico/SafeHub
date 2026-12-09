import { ApiError } from './apiError.js';

export interface AuditCursor {
  criadoEm: string;
  id: number;
}

export interface AuditListQueryOptions {
  entidades: string[] | null;
  limit: number;
  offset: number;
  cursor: AuditCursor | null;
}

export function resolveAuditEntities(entidade?: string | null): string[] | null {
  const normalized = entidade?.trim() || null;
  if (!normalized) return null;
  if (normalized === 'usuarios') return ['usuario', 'usuario_permissoes'];
  return [normalized];
}

export function parseAuditCursor(rawCursor?: string | null): AuditCursor | null {
  const value = rawCursor?.trim();
  if (!value) return null;
  const separatorIndex = value.lastIndexOf('|');
  if (separatorIndex <= 0 || separatorIndex === value.length - 1) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Cursor de paginação inválido.');
  }
  const timestamp = value.slice(0, separatorIndex);
  const rawId = value.slice(separatorIndex + 1);
  if (!/^[1-9]\d*$/.test(rawId)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Cursor de paginação inválido.');
  }
  const parsedDate = Date.parse(timestamp);
  if (!Number.isFinite(parsedDate)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Cursor de paginação inválido.');
  }
  return { criadoEm: timestamp, id: Number(rawId) };
}

export function encodeAuditCursor(cursorTs: string, id: number | string): string {
  return `${cursorTs}|${id}`;
}

export function buildAuditListQueries(options: AuditListQueryOptions) {
  const conditions: string[] = [];
  const dataValues: unknown[] = [];
  const countValues: unknown[] = [];

  if (options.entidades?.length) {
    dataValues.push(options.entidades);
    countValues.push(options.entidades);
    conditions.push(`a.entidade = any($${dataValues.length}::text[])`);
  }

  const countWhere = conditions.length ? `where ${conditions.join(' and ')}` : '';

  if (options.cursor) {
    dataValues.push(options.cursor.criadoEm, options.cursor.id);
    const tsParam = dataValues.length - 1;
    const idParam = dataValues.length;
    conditions.push(`(a.criado_em, a.id) < ($${tsParam}::timestamptz, $${idParam}::bigint)`);
  }

  const dataWhere = conditions.length ? `where ${conditions.join(' and ')}` : '';
  dataValues.push(options.limit + 1);
  const limitParam = dataValues.length;

  let paginationClause = `limit $${limitParam}`;
  if (!options.cursor && options.offset > 0) {
    dataValues.push(options.offset);
    paginationClause = `limit $${limitParam} offset $${dataValues.length}`;
  }

  const dataSql = `select a.id,a.entidade,a.entidade_id,a.acao,a.alteracoes,a.criado_em,a.usuario_id,u.nome as usuario_nome,
       to_char(a.criado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_ts
     from public.auditoria_eventos a left join public.usuarios u on u.id=a.usuario_id
     ${dataWhere}
     order by a.criado_em desc,a.id desc ${paginationClause}`;

  const countSql = `select count(*)::int as total from public.auditoria_eventos a ${countWhere}`;

  return { dataSql, dataValues, countSql, countValues };
}
