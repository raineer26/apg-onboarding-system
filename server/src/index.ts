import { createApp, createContext } from './app.ts';
import { loadConfig } from './config.ts';
import { startBackgroundJobs } from './jobs.ts';

const config = loadConfig();
const ctx = await createContext(config);
const app = createApp(ctx);
startBackgroundJobs(ctx);

const server = app.listen(config.port, config.host, () => {
  console.log(`APG Internship Records is running on http://localhost:${config.port}`);
  console.log(`Data folder: ${config.dataDir}`);
});

function shutdown() {
  server.close(() => {
    ctx.db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
