import { backupDue, runFolderBackup } from './backup.ts';
import type { AppContext } from './context.ts';
import { purgeTrash } from './trash.ts';

export const SYSTEM_ACTOR = 'System (daily backup)';

/** Clean-ups and the daily backup copy. Started by the server only (not by tests). */
export function startBackgroundJobs(ctx: AppContext): () => void {
  let backingUp = false;

  const cleanUp = () => {
    try {
      purgeTrash(ctx);
    } catch (error) {
      console.error('Emptying the trash failed:', error);
    }
  };

  const dailyBackup = async () => {
    if (backingUp || !backupDue(ctx.db)) return;
    backingUp = true;
    try {
      const status = await runFolderBackup(ctx, SYSTEM_ACTOR);
      console.log(`Backup saved: ${status.lastFile}`);
    } catch (error) {
      console.error('The daily backup failed:', error instanceof Error ? error.message : error);
    } finally {
      backingUp = false;
    }
  };

  cleanUp();
  const timers = [
    setInterval(cleanUp, 5 * 60_000),
    setInterval(() => void dailyBackup(), 60 * 60_000),
    setTimeout(() => void dailyBackup(), 60_000),
  ];
  for (const timer of timers) timer.unref();
  return () => timers.forEach((timer) => clearInterval(timer));
}
