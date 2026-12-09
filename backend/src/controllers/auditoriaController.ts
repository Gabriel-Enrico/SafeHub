import type { FastifyRequest } from 'fastify';
import { database } from '../config/database.js';
import { ApiError } from '../utils/apiError.js';
import {
  buildAuditListQueries,
  encodeAuditCursor,
  parseAuditCursor,
  resolveAuditEntities,
} from '../utils/auditoriaQuery.js';

export interface AuditListQuerystring {
  limit?: string;
  offset?: string;
  entidade?: string;
  cursor?: string;
  include_total?: string;
}

interface AuditQueryRow {
  id: number;
  entidade: string;
  entidade_id: string;
  acao: string;
  alteracoes: Record<string, unknown>;
  criado_em: Date;
  usuario_id: number | null;
  usuario_nome: string | null;
  cursor_ts: string;
}

export async function listAuditEvents(request: FastifyRequest<{ Querystring: AuditListQuerystring }>) {
  if (!request.user?.id) throw new ApiError(401, 'UNAUTHORIZED', 'Usuário não autenticado.');
  const user = await database.query<{ cargo: string | null }>('select cargo from public.usuarios where auth_user_id=$1 and ativo=true', [request.user.id]);
  if (user.rows[0]?.cargo !== 'Administrador') throw new ApiError(403, 'FORBIDDEN', 'Apenas administradores podem consultar a auditoria.');
  const limit = Math.max(1, Math.min(Number(request.query.limit) || 100, 250));
  const offset = Math.max(0, Number(request.query.offset) || 0);
  const cursor = parseAuditCursor(request.query.cursor);
  const includeTotal = request.query.include_total !== 'false';
  const entidades = resolveAuditEntities(request.query.entidade);
  const { dataSql, dataValues, countSql, countValues } = buildAuditListQueries({
    entidades,
    limit,
    offset,
    cursor,
  });

  const [result, count] = await Promise.all([
    database.query<AuditQueryRow>(dataSql, dataValues),
    includeTotal
      ? database.query<{ total: number }>(countSql, countValues)
      : Promise.resolve(null),
  ]);

  const hasMore = result.rows.length > limit;
  const pageRows = hasMore ? result.rows.slice(0, limit) : result.rows;
  const lastRow = pageRows.at(-1);
  const nextCursor = hasMore && lastRow ? encodeAuditCursor(lastRow.cursor_ts, lastRow.id) : null;
  const data = pageRows.map(({ cursor_ts: _cursorTs, ...row }) => row);

  return {
    data,
    pagination: {
      limit,
      offset,
      has_more: hasMore,
      next_cursor: nextCursor,
      ...(count ? { total: count.rows[0]?.total ?? 0 } : {}),
    },
  };
}
