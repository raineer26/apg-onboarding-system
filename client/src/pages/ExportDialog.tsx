import { Download } from 'lucide-react';
import { useState } from 'react';
import type { InternSummary } from '@apg/shared';
import { errorMessage } from '../api.ts';
import { Dialog } from '../components/Dialog.tsx';
import { useToast } from '../toasts.tsx';
import './exportDialog.css';

/** Asks the server for the Excel file and saves it, named as the server names it. */
async function downloadExport(body: object): Promise<void> {
  const response = await fetch('/api/export/interns', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/json' },
    body: JSON.stringify(body),
    credentials: 'same-origin',
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? `The server answered with an error (${response.status}).`);
  }
  const name = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1] ?? 'APG interns.xlsx';
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type What = 'batches' | 'shown';

/**
 * Export to Excel: chosen batches, one tab each (like HR's sheet: everyone in the batch, past interns too), or the
 * interns shown on the list in one tab.
 */
export function ExportDialog({
  interns,
  shown,
  currentBatch,
  onClose,
}: {
  interns: InternSummary[];
  shown: InternSummary[];
  /** The batch the list is showing, if one is picked: it starts out as the only one chosen. */
  currentBatch: number | 'none' | null;
  onClose: () => void;
}) {
  const toast = useToast();
  // Each batch with how many interns are in it, newest first, as in the list's dropdown.
  const batches = [...new Set(interns.map((intern) => intern.batch).filter((batch): batch is number => batch !== null))].sort((a, b) => b - a);
  const noBatch = interns.filter((intern) => intern.batch === null).length;
  const keys = [...batches.map(String), ...(noBatch ? ['none'] : [])];
  const [what, setWhat] = useState<What>('batches');
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(currentBatch === null ? keys : [String(currentBatch)]));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const count = (key: string) => interns.filter((intern) => (key === 'none' ? intern.batch === null : intern.batch === Number(key))).length;
  const tabs = keys.filter((key) => chosen.has(key));
  const toggle = (key: string) =>
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await downloadExport(
        what === 'batches'
          ? { batches: tabs.map((key) => (key === 'none' ? null : Number(key))) }
          : { internIds: shown.map((intern) => intern.id) },
      );
      toast(what === 'batches' ? `Exported ${tabs.length} tab${tabs.length === 1 ? '' : 's'} to Excel.` : `Exported ${shown.length} intern${shown.length === 1 ? '' : 's'} to Excel.`);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  const ready = what === 'batches' ? tabs.length > 0 : shown.length > 0;
  return (
    <Dialog
      title="Export to Excel"
      description="An Excel file you can open in Excel or Google Sheets."
      onClose={busy ? () => {} : onClose}
      footer={
        <>
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy || !ready}>
            <Download aria-hidden />
            {busy ? 'Exporting…' : what === 'batches' ? `Export ${tabs.length} tab${tabs.length === 1 ? '' : 's'}` : `Export ${shown.length} intern${shown.length === 1 ? '' : 's'}`}
          </button>
        </>
      }
    >
      <fieldset className="export-what">
        <legend className="visually-hidden">What to export</legend>
        <label className={`export-option${what === 'batches' ? ' is-on' : ''}`}>
          <input type="radio" name="export-what" checked={what === 'batches'} onChange={() => setWhat('batches')} />
          <span>
            <strong>Batches, one tab each</strong>
            <span>Everyone in each batch, past interns too, like HR's sheet. Tabs go from the oldest batch to the newest.</span>
          </span>
        </label>
        {what === 'batches' ? (
          <div className="export-batches">
            <div className="export-batches-head">
              <span className="field-hint">{tabs.length} chosen</span>
              <span>
                <button type="button" className="btn btn-text btn-small" onClick={() => setChosen(new Set(keys))}>
                  Choose all
                </button>
                <button type="button" className="btn btn-text btn-small" onClick={() => setChosen(new Set())}>
                  Choose none
                </button>
              </span>
            </div>
            <ul className="export-batch-list" aria-label="Batches">
              {keys.map((key) => (
                <li key={key}>
                  <label>
                    <input type="checkbox" checked={chosen.has(key)} onChange={() => toggle(key)} />
                    <span>
                      {key === 'none' ? 'No batch yet' : `Batch ${key}`} <span className="export-batch-count tabular">({count(key)})</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <label className={`export-option${what === 'shown' ? ' is-on' : ''}`}>
          <input type="radio" name="export-what" checked={what === 'shown'} onChange={() => setWhat('shown')} />
          <span>
            <strong>Only the interns shown on the list ({shown.length})</strong>
            <span>One tab, with the filters and order you have now.</span>
          </span>
        </label>
      </fieldset>
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
    </Dialog>
  );
}
