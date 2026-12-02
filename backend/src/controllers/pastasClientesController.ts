import type { FastifyReply, FastifyRequest } from 'fastify';
import { database } from '../config/database.js';
import { ApiError, errorResponse } from '../utils/apiError.js';

type PastaParams = { id: string };
type PastaBody = { nome: string };
type Pasta = { id: number; nome: string; total_clientes: number };

function parseId(rawId: string): number {
  const id = Number(rawId);
  if (!Number.isSafeInteger(id) || id < 1) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'ID inválido');
  }
  return id;
}

function getDatabaseCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code)
    : undefined;
}

function handleDuplicateFolder(error: unknown): never {
  if (getDatabaseCode(error) === '23505') {
    throw new ApiError(
      409,
      'CLIENT_FOLDER_NAME_EXISTS',
      'Já existe uma pasta com esse nome.'
    );
  }
  throw error;
}

export async function listPastasClientes() {
  const result = await database.query<Pasta>(
    `select p.id, p.nome, count(c.id)::int as total_clientes
     from public.pastas_clientes p
     left join public.clientes c on c.pasta_id = p.id
     group by p.id
     order by lower(p.nome), p.id`
  );
  return { data: result.rows };
}

export async function createPastaCliente(
  request: FastifyRequest<{ Body: PastaBody }>,
  reply: FastifyReply
) {
  const nome = request.body.nome.trim();
  if (!nome) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Informe o nome da pasta.');
  }
  try {
    const result = await database.query<{ id: number; nome: string }>(
      `insert into public.pastas_clientes (nome)
       values ($1)
       returning id, nome`,
      [nome]
    );
    return reply.code(201).send({ ...result.rows[0], total_clientes: 0 });
  } catch (error) {
    handleDuplicateFolder(error);
  }
}

export async function updatePastaCliente(
  request: FastifyRequest<{ Params: PastaParams; Body: PastaBody }>,
  reply: FastifyReply
) {
  const id = parseId(request.params.id);
  const nome = request.body.nome.trim();
  if (!nome) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Informe o nome da pasta.');
  }
  try {
    const result = await database.query<{ id: number; nome: string }>(
      `update public.pastas_clientes
       set nome = $1
       where id = $2
       returning id, nome`,
      [nome, id]
    );
    if (!result.rowCount) {
      return reply
        .code(404)
        .send(errorResponse('NOT_FOUND', 'Pasta não encontrada.'));
    }
    const count = await database.query<{ total_clientes: number }>(
      'select count(*)::int as total_clientes from public.clientes where pasta_id = $1',
      [id]
    );
    return { ...result.rows[0], total_clientes: count.rows[0].total_clientes };
  } catch (error) {
    handleDuplicateFolder(error);
  }
}

export async function deletePastaCliente(
  request: FastifyRequest<{ Params: PastaParams }>,
  reply: FastifyReply
) {
  const id = parseId(request.params.id);
  const result = await database.query<{ id: number }>(
    'delete from public.pastas_clientes where id = $1 returning id',
    [id]
  );
  if (!result.rowCount) {
    return reply
      .code(404)
      .send(errorResponse('NOT_FOUND', 'Pasta não encontrada.'));
  }
  // A foreign key with ON DELETE SET NULL keeps the clients as unfiled records.
  return reply.code(204).send();
}
