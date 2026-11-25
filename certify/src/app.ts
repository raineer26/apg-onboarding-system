import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import { authRoutes, requireHr } from './auth.ts';
import type { CertifyConfig } from './config.ts';
import type { CertifyContext } from './context.ts';
import { openDatabase } from './db/index.ts';
import { errorHandler, sameOriginWrites } from './http.ts';
import { OnboardClient } from './onboard.ts';
import { bridgeRoutes } from './routes/bridge.ts';
import { certificateRoutes } from './routes/certificates.ts';
import { settingsRoutes } from './routes/settings.ts';
import { systemRoutes } from './routes/system.ts';
import { FileStore } from './storage.ts';
import { CertificateTemplates } from './templates.ts';

export async function createContext(config: CertifyConfig, dbFile = path.join(config.dataDir, 'certify.db')): Promise<CertifyContext> {
  return {
    db: openDatabase(dbFile),
    files: new FileStore(config.dataDir),
    templates: await CertificateTemplates.load(config.templatesDir),
    onboard: new OnboardClient(config.onboardUrl, config.bridgeKey),
    config,
  };
}

export function createApp(ctx: CertifyContext): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          upgradeInsecureRequests: null,
          imgSrc: ["'self'", 'data:', 'blob:'],
          fontSrc: ["'self'", 'data:'],
          objectSrc: ["'self'"],
          frameSrc: ["'self'"],
        },
      },
      strictTransportSecurity: ctx.config.secureCookies,
      crossOriginEmbedderPolicy: false,
    }),
  );

  const api = express.Router();
  api.use(express.json({ limit: '200kb' }));
  api.use(sameOriginWrites);
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  api.get('/health', (_req, res) => {
    res.json({ ok: true, app: 'certify' });
  });
  api.use(authRoutes(ctx.onboard));
  // APG Onboard's server (with the app key, not an HR sign-in).
  api.use(bridgeRoutes(ctx));

  // Everything below needs an HR sign-in (checked with APG Onboard).
  api.use(requireHr(ctx.onboard));
  api.use(certificateRoutes(ctx));
  api.use(settingsRoutes(ctx));
  api.use(systemRoutes(ctx));
  api.use((_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  app.use('/api', api);
  app.use('/api', errorHandler);

  // The built screens (npm run build). In development Vite serves them on port 5181 and forwards /api here.
  const indexFile = path.join(ctx.config.clientDir, 'certify.html');
  if (fs.existsSync(indexFile)) {
    app.use(express.static(ctx.config.clientDir, { index: false, maxAge: '1h' }));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexFile);
    });
  } else {
    app.get('/', (_req, res) => {
      res
        .status(503)
        .type('text/plain')
        .send('The screens are not built yet. Run "npm run build", or use "npm run dev" while developing.');
    });
  }
  return app;
}
