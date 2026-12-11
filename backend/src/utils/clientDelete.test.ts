import { describe, expect, it } from 'vitest';
import { deleteClientCascade, type QueryableClient } from './clientDelete.js';

describe('exclusão em cascata de cliente', () => {
  it('retorna null quando o cliente não existe', async () => {
    const queries: string[] = [];
    const mockClient: QueryableClient = {
      query: async (sql: string) => {
        queries.push(sql);
        return { rows: [], rowCount: 0 };
      },
    };

    const result = await deleteClientCascade(mockClient, 999, 1);
    expect(result).toBeNull();
    expect(queries).toHaveLength(1);
  });

  it('remove vínculos dependentes de baixo para cima antes de excluir o cliente e registra auditoria', async () => {
    const executed: Array<{ sql: string; values?: unknown[] }> = [];
    const schemaRows = [
      { table_name: 'clientes', column_name: 'id' },
      { table_name: 'projetos', column_name: 'id' },
      { table_name: 'oportunidades', column_name: 'id' },
      { table_name: 'oportunidade_historico', column_name: 'oportunidade_id' },
      { table_name: 'interacoes', column_name: 'id' },
      { table_name: 'interacao_participantes', column_name: 'interacao_id' },
      { table_name: 'contatos_cliente', column_name: 'id' },
      { table_name: 'cliente_tarefas', column_name: 'id' },
      { table_name: 'cliente_tarefa_responsaveis', column_name: 'cliente_tarefa_id' },
      { table_name: 'tarefas', column_name: 'id' },
      { table_name: 'tarefa_responsavel', column_name: 'tarefa_id' },
      { table_name: 'tarefa_comentarios', column_name: 'projeto_tarefa_id' },
      { table_name: 'tarefa_comentarios', column_name: 'cliente_tarefa_id' },
      { table_name: 'documentos', column_name: 'cliente_id' },
      { table_name: 'documentos', column_name: 'projeto_id' },
      { table_name: 'documentos', column_name: 'interacao_id' },
      { table_name: 'documentos', column_name: 'projeto_tarefa_id' },
      { table_name: 'documentos', column_name: 'cliente_tarefa_id' },
      { table_name: 'projeto_membros', column_name: 'projeto_id' },
      { table_name: 'projeto_marcos', column_name: 'projeto_id' },
      { table_name: 'projeto_entregaveis', column_name: 'projeto_id' },
      { table_name: 'projeto_mensagens', column_name: 'projeto_id' },
      { table_name: 'projeto_reunioes', column_name: 'projeto_id' },
      { table_name: 'outlook_event_links', column_name: 'vinculo_tipo' },
      { table_name: 'biblioteca_documentos', column_name: 'vinculo_tipo' },
      { table_name: 'editais', column_name: 'projeto_id' },
      { table_name: 'edital_checklist', column_name: 'tarefa_projeto_id' },
      { table_name: 'canais', column_name: 'projeto_id' },
      { table_name: 'notificacoes', column_name: 'referencia_tipo' },
      { table_name: 'tarefa_historico', column_name: 'origem' },
    ];

    const mockClient: QueryableClient = {
      query: async <T,>(sql: string, values?: unknown[]) => {
        executed.push({ sql, values });
        if (sql.includes('from public.clientes where id = $1 for update')) {
          return { rows: [{ id: 10, nome: 'ACME' }] as T[], rowCount: 1 };
        }
        if (sql.includes('from information_schema.columns')) {
          return { rows: schemaRows as T[], rowCount: schemaRows.length };
        }
        if (sql.startsWith('select id from public.projetos')) return { rows: [{ id: 20 }] as T[] };
        if (sql.startsWith('select id from public.oportunidades')) return { rows: [{ id: 30 }] as T[] };
        if (sql.startsWith('select id from public.interacoes')) return { rows: [{ id: 40 }] as T[] };
        if (sql.startsWith('select id from public.contatos_cliente')) return { rows: [{ id: 50 }] as T[] };
        if (sql.startsWith('select id from public.cliente_tarefas')) return { rows: [{ id: 60 }] as T[] };
        if (sql.startsWith('select id from public.tarefas')) return { rows: [{ id: 70 }] as T[] };
        if (sql.startsWith('delete from public.documentos')) {
          return { rows: [{ diretorio: '10/doc.pdf' }, { diretorio: null }] as T[] };
        }
        if (sql.startsWith('delete from public.clientes where id = $1')) {
          return { rows: [{ id: 10 }] as T[] };
        }
        return { rows: [] as T[], rowCount: 1 };
      },
    };

    const result = await deleteClientCascade(mockClient, 10, 7);
    expect(result).toEqual({
      deletedId: 10,
      nome: 'ACME',
      storagePaths: ['10/doc.pdf'],
    });

    const sqlOrder = executed.map((item) => item.sql);
    const indexOf = (fragment: string) => sqlOrder.findIndex((sql) => sql.includes(fragment));

    expect(indexOf('delete from public.documentos')).toBeGreaterThan(-1);
    expect(indexOf('delete from public.tarefa_responsavel')).toBeLessThan(indexOf('delete from public.tarefas'));
    expect(indexOf('delete from public.tarefas')).toBeLessThan(indexOf('delete from public.projetos'));
    expect(indexOf('delete from public.projeto_membros')).toBeLessThan(indexOf('delete from public.projetos'));
    expect(indexOf('delete from public.interacao_participantes')).toBeLessThan(indexOf('delete from public.interacoes'));
    expect(indexOf('delete from public.interacoes')).toBeLessThan(indexOf('delete from public.contatos_cliente'));
    expect(indexOf('delete from public.oportunidade_historico')).toBeLessThan(indexOf('delete from public.oportunidades'));
    expect(indexOf('delete from public.projetos')).toBeLessThan(indexOf('delete from public.clientes where id = $1'));
    expect(indexOf('delete from public.oportunidades')).toBeLessThan(indexOf('delete from public.clientes where id = $1'));
    expect(indexOf('delete from public.clientes where id = $1')).toBeLessThan(indexOf('insert into public.auditoria_eventos'));
  });
});
