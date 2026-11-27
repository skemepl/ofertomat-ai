import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { env } from './config/env.js';
import { projectRoutes } from './routes/projects.js';
import { offerRoutes } from './routes/offers.js';
import { exportRoutes } from './routes/exports.js';

const app = Fastify({
  logger: {
    level: 'info',
  },
});

await app.register(cors, {
  origin: env.CORS_ORIGIN.split(',').map((o) => o.trim()),
  credentials: true,
});

await app.register(multipart, {
  limits: {
    files: 10,
    fileSize: 20 * 1024 * 1024, // 20 MB per plik
  },
});

app.get('/api/health', async () => ({
  status: 'ok',
  service: 'OfertoMat AI API',
  vendor: 'Hunchos Software',
  timestamp: new Date().toISOString(),
}));

await app.register(projectRoutes);
await app.register(offerRoutes);
await app.register(exportRoutes);

try {
  await app.listen({ port: env.PORT, host: env.HOST });
  app.log.info(`OfertoMat AI Backend uruchomiony na http://${env.HOST}:${env.PORT}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
