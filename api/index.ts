import 'dotenv/config';
import express from 'express';
import { createApiAdapterRouter } from '../api-adapter.js';
import { CastHub, createCastRestRouter } from '../server/castHub.ts';
import { createProviderAdapterRouter } from '../server/providerAdapter.ts';

const app = express();
const castHub = new CastHub();

app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use('/api/cast', createCastRestRouter(castHub));
app.use('/api', createApiAdapterRouter());
app.use('/api', createProviderAdapterRouter());

app.use('/api', (_req, res) => {
  res.status(404).json({
    ok: false,
    code: 'ENDPOINT_NOT_FOUND',
    message: 'Endpoint API tidak ditemukan.',
  });
});

export default app;
