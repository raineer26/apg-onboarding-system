import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import { requireHr, sameOriginWrites } from './auth.ts';
import type { ServerConfig } from './config.ts';
import type { AppContext } from './context.ts';
import { openDatabase } from './db/index.ts';
import { errorHandler } from './http.ts';
import { adminRoutes } from './routes/admin.ts';
import { attendanceRoutes } from './routes/attendance.ts';
import { authRoutes } from './routes/auth.ts';
import { bridgeRoutes, resolveBridgeKey } from './routes/bridge.ts';
import { certifyRoutes } from './routes/certify.ts';
import { batchRoutes } from './routes/batches.ts';
import { exportRoutes } from './routes/export.ts';
import { internRoutes } from './routes/interns.ts';
import { schoolRoutes } from './routes/schools.ts';
import { suspensionRoutes } from './routes/suspensions.ts';
import { sheetImportRoutes } from './routes/sheetImport.ts';
import { submitRoutes } from './routes/submit.ts';
import { systemRoutes } from './routes/system.ts';
import { notificationRoutes } from './routes/notifications.ts';
import { FileStore } from './storage.ts';

export async function createContext(config: ServerConfig, dbFile = path.join(config.dataDir, 'app.db')): Promise<AppContext> {
  return {
    db: openDatabase(dbFile),
    files: new FileStore(config.dataDir),
    config,
    bridgeKey: resolveBridgeKey(config.dataDir, config.bridgeKey),
  };
}

export function createApp(ctx: AppContext): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          // Served over plain HTTP on the office network, so never force https sub-requests.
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
    res.json({ ok: true });
  });
  api.use(authRoutes(ctx));
  api.use(submitRoutes(ctx));
  // APG Certify's server (with the app key, not an HR sign-in).
  api.use(bridgeRoutes(ctx, ctx.bridgeKey));

  // Everything below needs a signed-in HR account.
  api.use(requireHr(ctx.db));
  api.use(internRoutes(ctx));
  api.use(batchRoutes(ctx));
  api.use(suspensionRoutes(ctx));
  api.use(exportRoutes(ctx));
  api.use(certifyRoutes(ctx));
  api.use(adminRoutes(ctx));
  api.use(schoolRoutes(ctx));
  api.use(attendanceRoutes(ctx));
  api.use(sheetImportRoutes(ctx));
  api.use(systemRoutes(ctx));
  api.use(notificationRoutes(ctx));
  api.use((_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  app.use('/api', api);
  app.use('/api', errorHandler);

  // The built client (npm run build). In development Vite serves it instead and forwards /api here.
  const indexFile = path.join(ctx.config.clientDir, 'index.html');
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
        .send('The client is not built yet. Run "npm run build", or use "npm run dev" while developing.');
    });
  }
  return app;
}
