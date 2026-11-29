import { backupDue, runFolderBackup } from './backup.ts';
import type { AppContext } from './context.ts';
import { raiseInternIdFloor } from './records.ts';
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

  // Intern numbers APG Certify already knows are never given out again (see raiseInternIdFloor). Certify may start
  // after Onboard, so this is asked again now and then; when Certify cannot be reached, nothing changes.
  const syncInternNumbers = async () => {
    try {
      const response = await fetch(`${ctx.config.certifyUrl}/api/bridge/highest-intern-id`, {
        headers: { Accept: 'application/json', 'X-APG-Bridge-Key': ctx.bridgeKey },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) return;
      const { highest } = (await response.json()) as { highest?: number };
      if (raiseInternIdFloor(ctx.db, Number(highest))) console.log(`Intern numbers now start after ${highest}, the highest APG Certify knows.`);
    } catch {
      // Certify not running yet: try again later.
    }
  };

  cleanUp();
  const timers = [
    setTimeout(() => void syncInternNumbers(), 15_000),
    setInterval(() => void syncInternNumbers(), 30 * 60_000),
    setInterval(cleanUp, 5 * 60_000),
    setInterval(() => void dailyBackup(), 60 * 60_000),
    setTimeout(() => void dailyBackup(), 60_000),
  ];
  for (const timer of timers) timer.unref();
  return () => timers.forEach((timer) => clearInterval(timer));
}
