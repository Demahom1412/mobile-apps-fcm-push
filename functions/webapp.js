'use strict';

const { loggerConfig } = require('./fastify-logger');

const { handleRequest, handleCheckRateLimits } = require('./handlers');
const android = require('./android');

/**
 * Adapts a Fastify request/reply pair to the Express-like (req, res)
 * interface used by the handlers (inherited from the Cloud Functions era).
 */
function createHandlerAdapter(request, reply) {
  return {
    req: {
      body: request.body,
      method: request.method,
      originalUrl: request.url,
      ip: request.ip,
      get: (header) => request.headers[header.toLowerCase()],
    },
    res: {
      status: (code) => ({
        send: (data) => reply.code(code).send(data),
      }),
    },
  };
}

/**
 * Builds the Fastify application with all routes registered.
 *
 * @param {Object} [opts] - Fastify options override (used by tests)
 * @returns {import('fastify').FastifyInstance}
 */
function buildApp(opts = { logger: loggerConfig, trustProxy: true }) {
  const fastify = require('fastify')(opts);

  async function handleAndroidV1(request, reply) {
    const { req, res } = createHandlerAdapter(request, reply);
    return await handleRequest(req, res, android.createPayload);
  }

  async function checkRateLimits(request, reply) {
    const { req, res } = createHandlerAdapter(request, reply);
    return handleCheckRateLimits(req, res);
  }

  fastify.post('/api/sendPush/android/v1', handleAndroidV1);
  // Short alias used by the HMS flavor of the Home Assistant Companion app
  fastify.post('/push', handleAndroidV1);
  fastify.post('/api/checkRateLimits', checkRateLimits);

  fastify.get('/health', async () => {
    return { status: 'ok' };
  });

  return fastify;
}

module.exports = { buildApp };

if (require.main === module) {
  const fastify = buildApp();

  const start = async () => {
    try {
      const port = parseInt(process.env.PORT || '8080', 10);
      await fastify.listen({ port, host: '0.0.0.0' });
      fastify.log.info(`Server listening on port ${port}`);
    } catch (err) {
      fastify.log.error(err);
      await fastify.close();
      process.exit(1);
    }
  };

  process.on('SIGTERM', async () => {
    fastify.log.info('SIGTERM signal received: closing HTTP server');
    await fastify.close();
    process.exit(0);
  });

  start();
}
