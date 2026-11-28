import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { createStripeService } from './billing/stripe-service.js';
import type { AppConfig } from './config.js';
import type { DataStore } from './db/store.js';
import { createSlidingWindowLimiter, redactSecrets, securityHeaders } from './middleware/security.js';
import { createAuthRouter } from './routes/auth.js';
import { createBillingRouter, createStripeWebhookHandler, type StripeService } from './routes/billing.js';
import { createProjectsRouter } from './routes/projects.js';

export interface CreateAppOptions {
  config: AppConfig;
  store: DataStore;
  stripeService?: StripeService;
}

const defaultWebDist = [new URL('../../web/dist', import.meta.url), new URL('../../../web/dist', import.meta.url)]
  .map(url => fileURLToPath(url)).find(candidate => existsSync(candidate));

export function createApp({ config, store, stripeService }: CreateAppOptions): Express {
  const app = express();
  const service = stripeService ?? createStripeService(config, store);

  if (config.trustProxy) app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(securityHeaders());
  app.use(cors({ origin: config.appUrl, credentials: true }));

  // Stripe webhooks must receive the untouched raw body, so this route is mounted
  // before express.json() and never passes through the JSON parser.
  app.post('/api/webhooks/stripe', express.raw({ type: 'application/json' }), createStripeWebhookHandler(service));

  app.use(express.json({ limit: '1mb' }));

  const authLimiter = createSlidingWindowLimiter({ windowMs: 10 * 60 * 1000, max: 15, message: 'Too many authentication attempts, try again later' });
  const apiLimiter = createSlidingWindowLimiter({ windowMs: 10 * 60 * 1000, max: 120, message: 'Too many requests, try again later' });

  app.get('/api/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'saas-starter-kit',
      store: config.databaseUrl ? 'postgres' : 'memory',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api', apiLimiter);
  app.use('/api/auth/login', authLimiter);
  app.use('/api/auth/register', authLimiter);
  app.use('/api/auth', createAuthRouter(config, store));
  app.use('/api/projects', createProjectsRouter(config, store));
  app.use('/api/billing', createBillingRouter(config, store, service));

  app.all(['/api', '/api/*'], (_req, res) => {
    res.status(404).json({ error: 'API route not found', code: 'NOT_FOUND' });
  });

  const webDist = process.env.WEB_DIST || defaultWebDist;
  if (webDist && existsSync(webDist)) {
    app.use(express.static(webDist, { index: false, maxAge: '1h' }));
    app.get('*', (req, res, next) => {
      if (req.path === '/api' || req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(webDist, 'index.html'), error => {
        if (error) next(error);
      });
    });
  }

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
  });

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = redactSecrets(error instanceof Error ? error.message : 'Internal server error');
    if (res.headersSent) return;
    res.status(500).json(config.nodeEnv === 'production' ? { error: 'Internal server error' } : { error: 'Internal server error', detail: message });
  });

  return app;
}
