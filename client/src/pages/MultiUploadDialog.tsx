import { CircleCheck, CircleAlert, FileText } from 'lucide-react';
import { useState } from 'react';
import {
  type InternRecord,
  MAX_UPLOAD_BYTES,
  REQUIREMENTS,
  type RequirementKey,
  formatBytes,
  guessRequirement,
} from '@apg/shared';
import { api, errorMessage } from '../api.ts';
import type { UndoResult } from '../undo.ts';
import { Dialog } from '../components/Dialog.tsx';
import { useToast } from '../toasts.tsx';

interface Row {
  file: File;
  key: RequirementKey | '';
  variant?: string;
  state: 'waiting' | 'uploading' | 'done' | 'failed';
  error?: string;
  /** After uploading over a file: the undo id that puts the old file back (it waits in the trash for a while). */
  undoId?: number | null;
  undone?: boolean;
}

/**
 * Several files at once: each is matched to a requirement by its name; HR checks or changes the matches, then
 * everything uploads in one go.
 */
export function MultiUploadDialog({
  record,
  files,
  onRecord,
  onClose,
}: {
  record: InternRecord;
  files: File[];
  onRecord: (record: InternRecord) => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const [rows, setRows] = useState<Row[]>(() =>
    files.map((file) => {
      const guess = guessRequirement(file.name);
      return { file, key: guess?.key ?? '', variant: guess?.variant, state: 'waiting' };
    }),
  );
  const [busy, setBusy] = useState(false);
  const finished = rows.every((row) => row.state === 'done' || !row.key);

  const counts = new Map<string, number>();
  for (const row of rows) if (row.key) counts.set(row.key, (counts.get(row.key) ?? 0) + 1);
  const chosen = rows.filter((row) => row.key && row.state !== 'done');
  const clash = [...counts.values()].some((count) => count > 1);

  async function uploadAll() {
    setBusy(true);
    let latest: InternRecord | null = null;
    let done = 0;
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      if (!row.key || row.state === 'done') continue;
      setRows((current) => current.map((item, i) => (i === index ? { ...item, state: 'uploading', error: undefined } : item)));
      try {
        if (row.file.size > MAX_UPLOAD_BYTES) throw new Error('Larger than 15 MB. Scan it at a lower resolution.');
        const form = new FormData();
        form.append('file', row.file);
        if (row.variant) form.append('variant', row.variant);
        const saved = await api<InternRecord & { undoId?: number | null }>(`/interns/${record.id}/requirements/${row.key}/file`, { method: 'PUT', form });
        latest = saved;
        done += 1;
        setRows((current) => current.map((item, i) => (i === index ? { ...item, state: 'done', undoId: saved.undoId ?? null } : item)));
      } catch (error) {
        setRows((current) => current.map((item, i) => (i === index ? { ...item, state: 'failed', error: errorMessage(error) } : item)));
      }
    }
    if (latest) onRecord(latest);
    setBusy(false);
    if (done) toast(`${done} ${done === 1 ? 'file' : 'files'} uploaded.`);
  }

  /** Puts back the file one upload replaced; the uploaded one goes to the trash in turn. */
  async function putBack(index: number, undoId: number) {
    try {
      const result = await api<UndoResult>(`/undo/${undoId}`, { method: 'POST' });
      if (result.record) onRecord(result.record);
      setRows((current) => current.map((item, i) => (i === index ? { ...item, undone: true } : item)));
      toast('The earlier file is back.');
    } catch (error) {
      toast(errorMessage(error), 'error');
    }
  }

  return (
    <Dialog
      title={`Upload ${files.length} ${files.length === 1 ? 'file' : 'files'}`}
      description={`Each file is matched to a requirement by its name. Check the matches for ${record.profile.firstName}, then upload.`}
      size="wide"
      onClose={onClose}
      footer={
        finished && rows.some((row) => row.state === 'done') ? (
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void uploadAll()} disabled={busy || !chosen.length || clash}>
              {busy ? 'Uploading…' : `Upload ${chosen.length} ${chosen.length === 1 ? 'file' : 'files'}`}
            </button>
          </>
        )
      }
    >
      <ul className="multi-upload">
        {rows.map((row, index) => {
          const current = row.key ? record.requirements.find((item) => item.key === row.key) : undefined;
          const def = row.key ? REQUIREMENTS.find((item) => item.key === row.key) : undefined;
          const twice = row.key ? (counts.get(row.key) ?? 0) > 1 : false;
          return (
            <li key={`${row.file.name}-${index}`} className={`multi-upload-row is-${row.state}`}>
              <FileText aria-hidden className="multi-upload-icon" />
              <span className="multi-upload-file">
                <strong title={row.file.name}>{row.file.name}</strong>
                <span>{formatBytes(row.file.size)}</span>
              </span>
              <span className="multi-upload-target">
                <label className="visually-hidden" htmlFor={`multi-${index}`}>
                  Requirement for {row.file.name}
                </label>
                <select
                  id={`multi-${index}`}
                  className="select"
                  value={row.key}
                  disabled={busy || row.state === 'done'}
                  aria-invalid={twice || undefined}
                  onChange={(event) =>
                    setRows((list) =>
                      list.map((item, i) => (i === index ? { ...item, key: event.target.value as RequirementKey | '', variant: undefined, state: 'waiting' } : item)),
                    )
                  }
                >
                  <option value="">Don't upload this file</option>
                  {REQUIREMENTS.map((item) => (
                    <option key={item.key} value={item.key}>
                      {item.label}
                    </option>
                  ))}
                </select>
                {def?.variants ? (
                  <select
                    className="select"
                    aria-label="Which clearance"
                    value={row.variant ?? ''}
                    disabled={busy || row.state === 'done'}
                    onChange={(event) => setRows((list) => list.map((item, i) => (i === index ? { ...item, variant: event.target.value || undefined } : item)))}
                  >
                    <option value="">Type not set</option>
                    {def.variants.map((variant) => (
                      <option key={variant.value} value={variant.value}>
                        {variant.label}
                      </option>
                    ))}
                  </select>
                ) : null}
                <span className={`multi-upload-note${twice ? ' is-error' : row.state === 'waiting' && current?.file ? ' is-warning' : ''}`}>
                  {row.state === 'done' && row.undone ? (
                    'The earlier file was put back.'
                  ) : row.state === 'done' ? (
                    <>
                      <CircleCheck aria-hidden /> {row.undoId ? 'Uploaded, replacing the earlier file.' : 'Uploaded'}
                      {row.undoId ? (
                        <button type="button" className="btn btn-text btn-small" onClick={() => void putBack(index, row.undoId!)}>
                          Undo
                        </button>
                      ) : null}
                    </>
                  ) : row.state === 'failed' ? (
                    <>
                      <CircleAlert aria-hidden /> {row.error}
                    </>
                  ) : row.state === 'uploading' ? (
                    'Uploading…'
                  ) : twice ? (
                    'Two files are set to this requirement. Pick one.'
                  ) : !row.key ? (
                    'No match from the name. Choose one, or leave it out.'
                  ) : current?.file ? (
                    'Replaces the file there now.'
                  ) : (
                    'Matched by its name.'
                  )}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}
