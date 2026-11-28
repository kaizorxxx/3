import 'dotenv/config';
import http from 'http';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { createServer as createViteServer } from 'vite';
import { createApiAdapterRouter } from './api-adapter.js';
import { CastHub, createCastRestRouter } from './server/castHub.ts';
import { createProviderAdapterRouter } from './server/providerAdapter.ts';

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const castHub = new CastHub();
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers (iframe-compatible; no X-Frame-Options)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Backend API Adapter, Cast rooms REST API & axios stream proxy routes
  app.use('/api/cast', createCastRestRouter(castHub));
  app.use('/api', createApiAdapterRouter());
  app.use('/api', createProviderAdapterRouter());

  // 404 for unknown API routes
  app.use('/api', (_req, res) => {
    res.status(404).json({
      ok: false,
      code: 'ENDPOINT_NOT_FOUND',
      message: 'Endpoint API tidak ditemukan.',
    });
  });

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir, { index: false }));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  // Attach real-time WebSocket Cast hub on port 3000 alongside HTTP
  castHub.attach(httpServer);

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Valora Film Web server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Valora Film server:', err instanceof Error ? err.message : err);
  process.exit(1);
});
