import { describe, expect, it } from 'vitest';
import { ApiError } from './apiError.js';
import {
  buildAuditListQueries,
  encodeAuditCursor,
  parseAuditCursor,
  resolveAuditEntities,
} from './auditoriaQuery.js';

describe('paginação da trilha de auditoria', () => {
  it('resolve entidades especiais e nulas', () => {
    expect(resolveAuditEntities(undefined)).toBeNull();
    expect(resolveAuditEntities('  ')).toBeNull();
    expect(resolveAuditEntities('usuarios')).toEqual(['usuario', 'usuario_permissoes']);
    expect(resolveAuditEntities('cliente')).toEqual(['cliente']);
  });

  it('interpreta e codifica cursor com precisão de microssegundos', () => {
    const encoded = encodeAuditCursor('2026-12-09T17:02:05.123456Z', 42);
    expect(encoded).toBe('2026-12-09T17:02:05.123456Z|42');
    expect(parseAuditCursor(encoded)).toEqual({
      criadoEm: '2026-12-09T17:02:05.123456Z',
      id: 42,
    });
  });

  it('rejeita cursores malformados', () => {
    expect(() => parseAuditCursor('invalido')).toThrow(ApiError);
    expect(() => parseAuditCursor('2026-12-09T17:02:05Z|0')).toThrow(ApiError);
    expect(() => parseAuditCursor('data-ruim|10')).toThrow(ApiError);
  });

  it('gera consulta por cursor sem offset e com limit + 1', () => {
    const query = buildAuditListQueries({
      entidades: null,
      limit: 50,
      offset: 100,
      cursor: { criadoEm: '2026-12-09T17:02:05.123456Z', id: 88 },
    });

    expect(query.dataSql).toContain('where (a.criado_em, a.id) < ($1::timestamptz, $2::bigint)');
    expect(query.dataSql).not.toContain('offset');
    expect(query.dataValues).toEqual(['2026-12-09T17:02:05.123456Z', 88, 51]);
    expect(query.countValues).toEqual([]);
  });

  it('gera consulta com filtro de entidades e offset quando não há cursor', () => {
    const query = buildAuditListQueries({
      entidades: ['usuario', 'usuario_permissoes'],
      limit: 10,
      offset: 20,
      cursor: null,
    });

    expect(query.dataSql).toContain('where a.entidade = any($1::text[])');
    expect(query.dataSql).toContain('limit $2 offset $3');
    expect(query.dataValues).toEqual([['usuario', 'usuario_permissoes'], 11, 20]);
    expect(query.countSql).toContain('where a.entidade = any($1::text[])');
    expect(query.countValues).toEqual([['usuario', 'usuario_permissoes']]);
  });
});
