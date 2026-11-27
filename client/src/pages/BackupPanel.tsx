import { CircleCheck, Download, FolderSync, TriangleAlert } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { type BackupStatus, formatBytes } from '@apg/shared';
import { ApiError, api, errorMessage } from '../api.ts';
import { HelpTip } from '../components/HelpTip.tsx';
import { LoadFailed, formatTimestamp, useLoad } from '../components/ui.tsx';
import { useToast } from '../toasts.tsx';

const KEEP_CHOICES = [7, 14, 30, 60];

/** Admins only: download everything as one ZIP, and keep a daily copy in a folder (ideally a synced or shared drive). */
export function BackupPanel({
  holds = 'records, checklists, scanned copies and Certificates of Completion',
}: {
  /** What a backup of this app holds, for the help tip. */
  holds?: string;
}) {
  const toast = useToast();
  const load = useLoad((signal) => api<BackupStatus>('/backup/status', { signal }), [], 'backup-status');
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [folder, setFolder] = useState('');
  const [keep, setKeep] = useState(14);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [busy, setBusy] = useState<'save' | 'run' | null>(null);

  useEffect(() => {
    if (load.result.state !== 'ready') return;
    setStatus(load.result.data);
    setFolder(load.result.data.folder);
    setKeep(load.result.data.keep);
  }, [load.result]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy('save');
    setError(null);
    try {
      const next = await api<BackupStatus>('/backup/settings', { method: 'PUT', body: { folder: folder.trim(), keep } });
      setStatus(next);
      setFolder(next.folder);
      toast(next.folder ? 'Daily backups are on.' : 'Daily backups are off.');
    } catch (err) {
      setError({ message: errorMessage(err), field: err instanceof ApiError ? err.field : undefined });
    } finally {
      setBusy(null);
    }
  }

  async function runNow() {
    setBusy('run');
    setError(null);
    try {
      const next = await api<BackupStatus>('/backup/run', { method: 'POST' });
      setStatus(next);
      toast(`Backup saved: ${next.lastFile}`);
    } catch (err) {
      setError({ message: errorMessage(err) });
      load.reload();
    } finally {
      setBusy(null);
    }
  }

  const changed = status ? folder.trim() !== status.folder || keep !== status.keep : false;

  return (
    <section className="panel" aria-labelledby="backup-heading">
      <div className="panel-head">
        <div>
          <h2 id="backup-heading">
            Backups
            <HelpTip label="About backups" align="end">
              A backup is one ZIP file with everything: {holds}. Keep copies somewhere
              other than this computer, such as a synced company drive. To restore one, follow the READ ME inside the ZIP.
            </HelpTip>
          </h2>
        </div>
        <a className="btn btn-outline btn-small" href="/api/backup/download" download>
          <Download aria-hidden />
          Download a backup
        </a>
      </div>
      {load.result.state === 'failed' ? <LoadFailed error={load.result.error} onRetry={load.reload} /> : null}
      {status ? (
        <form onSubmit={save} noValidate className="backup-form">
          <div className="field">
            <label htmlFor="backup-folder">Save a copy every day to this folder</label>
            <input
              id="backup-folder"
              className="input"
              value={folder}
              placeholder="e.g. D:\APG Backups (leave empty to turn off)"
              spellCheck={false}
              aria-invalid={error?.field === 'folder'}
              onChange={(event) => setFolder(event.target.value)}
            />
            {error?.field === 'folder' ? (
              <span className="field-error" role="alert">
                {error.message}
              </span>
            ) : (
              <span className="field-hint">A folder on the computer that runs the system. A synced or network drive is best.</span>
            )}
          </div>
          <div className="backup-row">
            <div className="field">
              <label htmlFor="backup-keep">Copies to keep</label>
              <select id="backup-keep" className="select" value={keep} onChange={(event) => setKeep(Number(event.target.value))}>
                {[...new Set([...KEEP_CHOICES, keep])].sort((a, b) => a - b).map((choice) => (
                  <option key={choice} value={choice}>
                    Newest {choice}
                  </option>
                ))}
              </select>
            </div>
            <div className="backup-buttons">
              {changed ? (
                <button type="submit" className="btn btn-primary btn-small" disabled={busy !== null}>
                  {busy === 'save' ? 'Saving…' : 'Save folder'}
                </button>
              ) : null}
              {status.folder && !changed ? (
                <button type="button" className="btn btn-outline btn-small" onClick={() => void runNow()} disabled={busy !== null}>
                  <FolderSync aria-hidden />
                  {busy === 'run' ? 'Saving a copy…' : 'Save a copy now'}
                </button>
              ) : null}
            </div>
          </div>
          {status.lastError ? (
            <div className="notice is-warning">
              <TriangleAlert />
              <span>The last backup did not work: {status.lastError}</span>
            </div>
          ) : status.lastAt ? (
            <p className="backup-last">
              <CircleCheck aria-hidden />
              Last copy {formatTimestamp(status.lastAt)}
              {status.lastSize ? ` · ${formatBytes(status.lastSize)}` : ''}
              {status.lastFile ? <span className="backup-file">{status.lastFile}</span> : null}
            </p>
          ) : status.folder ? (
            <p className="field-hint">The first copy is saved within the hour.</p>
          ) : null}
          {error && !error.field ? (
            <p className="field-error" role="alert">
              {error.message}
            </p>
          ) : null}
        </form>
      ) : null}
    </section>
  );
}
