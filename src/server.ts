import fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import dotenv from 'dotenv';
import searchRoutes from './routes/search';
import { loadConfig } from './lib/config';
import { logger } from './lib/logging';
import { isAppError } from './lib/errors';

dotenv.config();

export const createServer = async (): Promise<FastifyInstance> => {
  const app = fastify({
    logger: true
  });

  const config = loadConfig();

  await app.register(cors, { origin: true });
  await app.register(rateLimit, {
    max: 120,
    timeWindow: '1 minute'
  });

  await app.register(searchRoutes, { config });

  if (process.env.NODE_ENV !== 'production') {
    const localTestRoutes = (await import('./routes/localTest')).default;
    await app.register(localTestRoutes, { config });
  }

  app.setErrorHandler((error, request, reply) => {
    if (isAppError(error)) {
      logger.warn(
        {
          err: error,
          path: request.raw.url,
          code: error.code
        },
        'Handled application error'
      );
      return reply.status(error.statusCode).send({ error: error.message, code: error.code });
    }

    logger.error(
      {
        err: error,
        path: request.raw.url
      },
      'Unhandled error'
    );
    return reply.status(500).send({ error: 'Internal Server Error' });
  });

  await app.ready();
  return app;
};

const start = async () => {
  const config = loadConfig();
  const app = await createServer();

  try {
    await app.listen({ port: config.port, host: '0.0.0.0' });
    logger.info({ port: config.port }, 'Search service listening');
  } catch (error) {
    logger.error({ err: error }, 'Failed to start server');
    process.exit(1);
  }
};

if (require.main === module) {
  start();
}
