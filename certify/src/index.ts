import { createApp, createContext } from './app.ts';
import { backupDue, runFolderBackup } from './backup.ts';
import { purgeTrash } from './certificates.ts';
import { loadConfig } from './config.ts';

const config = loadConfig();
const ctx = await createContext(config);
const app = createApp(ctx);

const cleanUp = () => {
  try {
    purgeTrash(ctx);
  } catch (error) {
    console.error('Emptying the trash failed:', error);
  }
};
cleanUp();
setInterval(cleanUp, 5 * 60_000).unref();

// The daily copy into the backup folder chosen in Settings, checked every hour.
let backingUp = false;
const dailyBackup = async () => {
  if (backingUp || !backupDue(ctx.db)) return;
  backingUp = true;
  try {
    const status = await runFolderBackup(ctx, 'System (daily backup)');
    console.log(`Backup saved: ${status.lastFile}`);
  } catch (error) {
    console.error('The daily backup failed:', error instanceof Error ? error.message : error);
  } finally {
    backingUp = false;
  }
};
setInterval(() => void dailyBackup(), 60 * 60_000).unref();
setTimeout(() => void dailyBackup(), 60_000).unref();

const server = app.listen(config.port, config.host, () => {
  console.log(`APG Certify is running on http://localhost:${config.port}`);
  console.log(`Data folder: ${config.dataDir}`);
  console.log(`Interns and sign-in come from APG Onboard at ${config.onboardUrl}`);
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
