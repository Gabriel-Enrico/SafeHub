import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';
import { createDueDateNotifications } from './controllers/projetosController.js';
import { requireAuthentication } from './middlewares/authentication.js';
import { requireModulePermission } from './middlewares/modulePermissions.js';
import clientesRoutes from './routes/clientesRoutes.js';
import editaisRoutes from './routes/editaisRoutes.js';
import { equipeRoutes } from './routes/equipesRoutes.js';
import healthRoutes from './routes/healthRoutes.js';
import oneDriveRoutes from './routes/oneDriveRoutes.js';
import oportunidadesRoutes from './routes/oportunidadesRoutes.js';
import outlookCallbackRoutes from './routes/outlookCallbackRoutes.js';
import outlookRoutes from './routes/outlookRoutes.js';
import projetosRoutes from './routes/projetosRoutes.js';
import tarefasRoutes from './routes/tarefasRoutes.js';
import { usuariosRoutes } from './routes/usuariosRoutes.js';
import { ApiError, errorResponse } from './utils/apiError.js';
import { zodValidatorCompiler } from './validation/jsonSchemaToZod.js';

const fastify = Fastify({
  logger: true,
  trustProxy: process.env.TRUST_PROXY === 'true',
});
fastify.setValidatorCompiler(zodValidatorCompiler);
fastify.decorateRequest('user', null);

fastify.setErrorHandler((error, request, reply) => {
  if (error instanceof ApiError) {
    return reply
      .code(error.statusCode)
      .send(errorResponse(error.code, error.message, error.details));
  }

  if (
    typeof error === 'object' &&
    error !== null &&
    'validation' in error &&
    Array.isArray(error.validation)
  ) {
    return reply.code(400).send(
      errorResponse('VALIDATION_ERROR', 'Confira os campos informados.', {
        fields: error.validation.map((issue: unknown) => {
          const validationIssue = issue as {
            instancePath?: string;
            schemaPath?: string;
            message?: string;
          };
          return {
            campo: validationIssue.instancePath || validationIssue.schemaPath,
            mensagem: validationIssue.message,
          };
        }),
      })
    );
  }

  if (
    typeof error === 'object' &&
    error !== null &&
    'statusCode' in error &&
    error.statusCode === 429
  ) {
    return reply
      .code(429)
      .send(errorResponse('RATE_LIMITED', 'Muitas solicitações. Tente novamente em instantes.'));
  }

  request.log.error(error);
  return reply
    .code(500)
    .send(errorResponse('INTERNAL_ERROR', 'Falha inesperada do SafeHub'));
});

fastify.setNotFoundHandler((_request, reply) => {
  return reply
    .code(404)
    .send(errorResponse('NOT_FOUND', 'Endpoint não encontrado'));
});

const isProduction = process.env.NODE_ENV === 'production';
const configuredCorsOrigins = process.env.CORS_ORIGINS;

if (isProduction && !configuredCorsOrigins?.trim()) {
  throw new Error('CORS_ORIGINS precisa estar definido em produção.');
}

const corsOrigins = (configuredCorsOrigins ??
  'http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://localhost:8080')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

if (corsOrigins.includes('*')) {
  throw new Error('CORS_ORIGINS não pode permitir qualquer origem.');
}

await fastify.register(helmet, {
  contentSecurityPolicy: false,
  hsts: isProduction,
});
await fastify.register(rateLimit, {
  max: 180,
  timeWindow: '1 minute',
  errorResponseBuilder: () =>
    errorResponse('RATE_LIMITED', 'Muitas solicitações. Tente novamente em instantes.'),
});

await fastify.register(cors, {
  origin: corsOrigins,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Authorization', 'Content-Type'],
});
await fastify.register(multipart, {
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
});

await fastify.register(healthRoutes);
await fastify.register(
  async (api) => {
    await api.register(outlookCallbackRoutes);

    await api.register(async (privado) => {
      privado.addHook('preHandler', requireAuthentication);
      privado.addHook('preHandler', requireModulePermission);
      await privado.register(equipeRoutes);
      await privado.register(clientesRoutes);
      await privado.register(editaisRoutes);
      await privado.register(outlookRoutes);
      await privado.register(oneDriveRoutes);
      await privado.register(oportunidadesRoutes);
      await privado.register(projetosRoutes);
      await privado.register(tarefasRoutes);
      await privado.register(usuariosRoutes);
    });
  },
  { prefix: '/api/v1' }
);

const start = async (): Promise<void> => {
  try {
    const port = Number(process.env.PORT ?? 3000);
    await fastify.listen({ port, host: '0.0.0.0' });
    console.log(`Servidor rodando na porta ${port}`);
    const checkProjectDeadlines = () =>
      createDueDateNotifications().catch((error) =>
        fastify.log.error(error, 'Falha ao verificar prazos de tarefas')
      );
    void checkProjectDeadlines();
    const deadlineTimer = setInterval(
      checkProjectDeadlines,
      24 * 60 * 60 * 1000
    );
    deadlineTimer.unref();
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
};

start();
