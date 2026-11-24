import { CircleCheck, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { type AttendanceImportReport, formatHoursCompact } from '@apg/shared';
import { api, errorMessage } from '../api.ts';
import { HelpTip } from '../components/HelpTip.tsx';
import { clearLoadCache } from '../components/ui.tsx';
import { Link } from '../router.tsx';
import { useToast } from '../toasts.tsx';

/**
 * Admins only: bring interns in from an attendance system backup (.apbackup). The file is read once to show what
 * would change, and again when HR presses Import.
 */
export function AttendanceImportPanel() {
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<AttendanceImportReport | null>(null);
  const [busy, setBusy] = useState<'read' | 'import' | null>(null);
  const [error, setError] = useState('');

  async function send(chosen: File, apply: boolean) {
    setBusy(apply ? 'import' : 'read');
    setError('');
    const form = new FormData();
    form.append('backup', chosen);
    try {
      const result = await api<AttendanceImportReport>(`/attendance/import${apply ? '?apply=1' : ''}`, { method: 'POST', form });
      setReport(result);
      if (apply) {
        clearLoadCache();
        const added = result.rows.filter((row) => row.action === 'create').length;
        const updated = result.rows.filter((row) => row.action === 'update').length;
        toast(`Imported from the attendance system: ${added} added, ${updated} updated.`);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const count = (action: AttendanceImportReport['rows'][number]['action']) => report?.rows.filter((row) => row.action === action).length ?? 0;
  const toImport = count('create') + count('update');

  return (
    <section className="panel" aria-labelledby="attendance-heading">
      <div className="panel-head">
        <h2 id="attendance-heading">
          Attendance system
          <HelpTip label="About importing from the attendance system" align="end">
            Use a backup from the attendance app (an <strong>.apbackup</strong> file). Interns are matched by their APG
            employee ID: new ones are added, and the ones already here get their role, He/She, first day and ID picture
            updated. Names here are never changed. Hours are taken only for new interns (8:00–17:00 less the lunch hour, at most
            8 a day); after that the INTERN DTR sheet is the record of hours. Payroll and bank details in the backup are not
            read or kept.
          </HelpTip>
        </h2>
        <button type="button" className="btn btn-outline btn-small" onClick={() => inputRef.current?.click()} disabled={busy !== null}>
          <Upload aria-hidden />
          {busy === 'read' ? 'Reading…' : 'Choose a backup'}
        </button>
        <input
          ref={inputRef}
          type="file"
          hidden
          accept=".apbackup,.zip"
          onChange={(event) => {
            const chosen = event.target.files?.[0];
            event.target.value = '';
            if (!chosen) return;
            setFile(chosen);
            setReport(null);
            void send(chosen, false);
          }}
        />
      </div>

      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}

      {!report && !error ? <p className="import-idle">Brings in interns, their hours and their ID pictures from an attendance backup.</p> : null}

      {report ? (
        <>
          <p className="import-summary">
            {report.applied ? <CircleCheck aria-hidden /> : null}
            <strong>
              {count('create')} {report.applied ? 'added' : 'to add'}
            </strong>
            <span>·</span>
            <strong>
              {count('update')} {report.applied ? 'updated' : 'to update'}
            </strong>
            {count('clash') ? (
              <>
                <span>·</span>
                <strong className="is-warning">{count('clash')} not imported: their ID is used by someone else here</strong>
              </>
            ) : null}
          </p>
          <div className="import-table-wrap">
            <table className="data-table import-table">
              <thead>
                <tr>
                  <th scope="col">Employee ID</th>
                  <th scope="col">Name</th>
                  <th scope="col">Role</th>
                  <th scope="col">Hours</th>
                  <th scope="col">{report.applied ? 'Done' : 'Will'}</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((row) => (
                  <tr key={row.employeeId} className={row.action === 'clash' ? 'is-clash' : undefined}>
                    <td className="tabular">{row.employeeId}</td>
                    <td>
                      {report.applied && row.internId && row.action !== 'clash' ? <Link to={`/interns/${row.internId}`}>{row.name}</Link> : row.name}
                    </td>
                    <td className="muted">{row.role || '—'}</td>
                    <td className="tabular" title={`${row.days} days in the attendance log`}>
                      {formatHoursCompact(row.hours)}
                    </td>
                    <td>
                      {row.action === 'create' ? (report.applied ? 'Added' : 'Add') : row.action === 'update' ? (report.applied ? 'Updated' : 'Update') : (
                        <span className="import-clash" title="Fix the employee ID on that record, then import again">
                          ID used by{' '}
                          {row.internId ? <Link to={`/interns/${row.internId}`}>{row.existingName}</Link> : row.existingName}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {report.applied ? null : (
            <div className="panel-save">
              <button type="button" className="btn btn-text" onClick={() => setReport(null)} disabled={busy !== null}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={() => file && void send(file, true)} disabled={busy !== null || !toImport}>
                {busy === 'import' ? 'Importing…' : `Import ${toImport} ${toImport === 1 ? 'intern' : 'interns'}`}
              </button>
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}
