import { ChevronRight, CircleCheck, Upload } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { type SchoolMatchHow, type SheetImportReport, type SheetImportRow, OUTCOME_OPTIONS } from '@apg/shared';
import { api, errorMessage } from '../api.ts';
import { HelpTip } from '../components/HelpTip.tsx';
import { clearLoadCache } from '../components/ui.tsx';
import { Link } from '../router.tsx';
import { useToast } from '../toasts.tsx';
import './sheetImport.css';

const HOW_LABEL: Record<SchoolMatchHow, string> = {
  known: 'Already here',
  alias: 'Written out',
  similar: 'Spelling fixed',
  new: 'New, as typed',
  course: 'A course: saved as the course',
};

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const outcomeLabel = (value: string) => OUTCOME_OPTIONS.find((option) => option.value === value)?.label ?? '';

/** A section that opens and closes, with its count in the heading. */
function Section({ title, count, open = false, tone, children }: { title: string; count: number; open?: boolean; tone?: 'warning'; children: ReactNode }) {
  if (!count) return null;
  return (
    <details className={`sheet-section${tone ? ` is-${tone}` : ''}`} open={open}>
      <summary>
        <ChevronRight aria-hidden className="sheet-section-chevron" />
        <span>{title}</span>
        <span className="sheet-section-count tabular">{count}</span>
      </summary>
      <div className="sheet-section-body">{children}</div>
    </details>
  );
}

/** "Batch 5, row 4 · Juan Dela Cruz", linked to the record once there is one. */
function RowName({ row, linked }: { row: SheetImportRow; linked: boolean }) {
  return (
    <span className="sheet-row-name">
      <span className="sheet-row-where tabular">
        Batch {row.batch}, row {row.row}
      </span>
      {linked && row.internId ? <Link to={`/interns/${row.internId}`}>{row.name}</Link> : <strong>{row.name}</strong>}
      {row.employeeId ? <span className="sheet-row-id tabular">{row.employeeId}</span> : null}
    </span>
  );
}

function Problems({ items, quiet = false, suffix = '' }: { items: string[]; quiet?: boolean; suffix?: string }) {
  if (!items.length) return null;
  return (
    <ul className={`sheet-problems${quiet ? ' is-quiet' : ''}`}>
      {items.map((item) => (
        <li key={item}>
          {item}
          {suffix}
        </li>
      ))}
    </ul>
  );
}

/**
 * Admins only: bring in HR's intern spreadsheet (the Google Sheet, one tab per batch, downloaded as .xlsx). The file is read once to show what would happen, and again when HR presses Import.
 */
export function SheetImportPanel() {
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<SheetImportReport | null>(null);
  const [busy, setBusy] = useState<'read' | 'import' | null>(null);
  const [error, setError] = useState('');

  async function send(chosen: File, apply: boolean) {
    setBusy(apply ? 'import' : 'read');
    setError('');
    const form = new FormData();
    form.append('sheet', chosen);
    try {
      const result = await api<SheetImportReport>(apply ? '/import/sheet' : '/import/sheet/preview', { method: 'POST', form });
      setReport(result);
      if (apply) {
        clearLoadCache();
        toast(`Imported the HR sheet: ${result.totals.new} added, ${result.totals.fill} filled in.`);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const applied = report?.applied ?? false;
  const rows = report?.rows ?? [];
  const imported = rows.filter((row) => row.status === 'new' || row.status === 'match');
  const review = rows.filter((row) => row.status === 'review');
  const added = rows.filter((row) => row.status === 'new');
  const matches = rows.filter((row) => row.status === 'match');
  const withRemarks = imported.filter((row) => row.remarks || row.problems.length);
  const byColour = imported.filter((row) => row.outcomeFrom === 'colour');
  const toImport = report ? report.totals.new + report.totals.fill : 0;
  const colourCounts = report
    ? (['completed', 'incomplete', 'terminated'] as const).filter((key) => report.colour[key]).map((key) => `${report.colour[key]} ${outcomeLabel(key)}`)
    : [];

  return (
    <section className="panel sheet-import" aria-labelledby="sheet-import-heading">
      <div className="panel-head">
        <h2 id="sheet-import-heading">
          HR intern sheet
          <HelpTip label="About importing the HR intern sheet" align="end">
            The Google Sheet with one tab per batch (other tabs, such as the cleaners' roster, are not read). Interns are matched by APG ID, then
            by name. New interns are added with everything the sheet has; interns already here only get their empty
            fields filled in, and remarks added after theirs. A value that cannot be read is kept word for word in the
            remarks. A date under Endorsement letter, Med Cert, Police Clearance or MOA means the physical copy came in
            that day, and N/A means it is not needed. Where Notes/Remarks is empty, the row&apos;s colour gives the
            outcome (the legend under the tab). Interns marked Completed, Incomplete or Terminated go to the archive,
            where search still finds them. A backup is saved before importing.
          </HelpTip>
        </h2>
        <button type="button" className="btn btn-outline btn-small" onClick={() => inputRef.current?.click()} disabled={busy !== null}>
          <Upload aria-hidden />
          {busy === 'read' ? 'Reading…' : 'Choose the sheet'}
        </button>
        <input
          ref={inputRef}
          type="file"
          hidden
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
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

      {!report && !error ? (
        <p className="import-idle">
          In Google Sheets, choose File → Download → Microsoft Excel (.xlsx), then choose that file here. You see what will
          happen before anything is saved.
        </p>
      ) : null}

      {report ? (
        <>
          {applied ? (
            <div className="notice is-success sheet-done" role="status">
              <CircleCheck aria-hidden />
              <span>
                <strong>Imported.</strong> {plural(report.totals.new, 'intern')} added
                {report.totals.archive ? ` (${report.totals.archive} archived)` : ''}, {plural(report.totals.fill, 'record')} filled in.
                {report.backup ? (
                  <>
                    {' '}
                    Backup saved first: <span className="sheet-path">{report.backup}</span>
                  </>
                ) : null}
              </span>
            </div>
          ) : null}

          <p className="import-summary">
            <strong>
              {report.totals.new} {applied ? 'added' : 'new'}
            </strong>
            <span>·</span>
            <strong>{report.totals.match} already here</strong>
            {report.totals.match ? <span>({report.totals.fill} {applied ? 'filled in' : 'to fill in'})</span> : null}
            {report.totals.review ? (
              <>
                <span>·</span>
                <strong className="is-warning">
                  {report.totals.review} {applied ? 'not imported' : report.totals.review === 1 ? 'needs a look' : 'need a look'}
                </strong>
              </>
            ) : null}
            <span>·</span>
            <span>{report.totals.skipped} skipped</span>
          </p>
          {colourCounts.length || report.colour.disagree ? (
            <p className="field-hint sheet-note sheet-colour">
              {colourCounts.length ? `Outcome from the row colour: ${colourCounts.join(', ')}.` : ''}
              {report.colour.disagree
                ? ` ${plural(report.colour.disagree, 'row')} ${report.colour.disagree === 1 ? 'has a colour that does' : 'have colours that do'} not match the remarks: the remarks win, and the colour is noted in the remarks.`
                : ''}
            </p>
          ) : null}

          <div className="import-table-wrap sheet-batches">
            <table className="data-table import-table">
              <thead>
                <tr>
                  <th scope="col">Batch</th>
                  <th scope="col" className="sheet-num">
                    New
                  </th>
                  <th scope="col" className="sheet-num">
                    Already here
                  </th>
                  <th scope="col" className="sheet-num">
                    Need a look
                  </th>
                  <th scope="col" className="sheet-num">
                    Skipped
                  </th>
                </tr>
              </thead>
              <tbody>
                {report.batches.map((batch) => (
                  <tr key={batch.batch}>
                    <td>Batch {batch.batch}</td>
                    <td className="sheet-num tabular">{batch.new || '—'}</td>
                    <td className="sheet-num tabular">{batch.match || '—'}</td>
                    <td className={`sheet-num tabular${batch.review ? ' is-warning' : ''}`}>{batch.review || '—'}</td>
                    <td className="sheet-num tabular muted">{batch.skipped || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="field-hint sheet-note">
            Skipped rows are empty rows and the colour legend under some tabs.
            {report.skippedTabs.length ? ` Tabs left out: ${report.skippedTabs.map((tab) => `${tab.name} (${tab.reason.toLowerCase()})`).join(', ')}.` : ''}
          </p>

          <div className="sheet-sections">
            <Section title={applied ? 'Not imported' : 'Need a look: these are not imported'} count={review.length} open tone="warning">
              <ul className="sheet-rows">
                {review.map((row) => (
                  <li key={`${row.batch}-${row.row}`}>
                    <RowName row={row} linked={false} />
                    <Problems items={row.problems} />
                  </li>
                ))}
              </ul>
              <p className="field-hint">Fix these in the sheet and import again, or add them by hand.</p>
            </Section>

            <Section title={applied ? 'Remarks added' : 'Remarks added, and values to check'} count={withRemarks.length}>
              <ul className="sheet-rows">
                {withRemarks.map((row) => (
                  <li key={`${row.batch}-${row.row}`}>
                    <RowName row={row} linked={applied} />
                    {row.remarks ? <span className="sheet-row-remarks">{row.remarks}</span> : null}
                    <Problems items={row.problems} />
                  </li>
                ))}
              </ul>
            </Section>

            <Section title="Outcome from the row colour" count={byColour.length}>
              <ul className="sheet-rows is-compact">
                {byColour.map((row) => (
                  <li key={`${row.batch}-${row.row}`}>
                    <RowName row={row} linked={applied} />
                    <span className="sheet-row-detail">{outcomeLabel(row.outcome)}</span>
                  </li>
                ))}
              </ul>
            </Section>

            <Section title={applied ? 'Already here: filled in' : 'Already here: only empty fields are filled in'} count={matches.length}>
              <ul className="sheet-rows">
                {matches.map((row) => (
                  <li key={`${row.batch}-${row.row}`}>
                    <RowName row={row} linked />
                    <span className="sheet-row-detail">
                      {row.matchedBy === 'id' ? 'Same APG ID' : 'Same name'}
                      {row.existingName && row.existingName !== row.name ? ` as ${row.existingName}` : ''}.{' '}
                      {row.fills.length ? `${applied ? 'Filled in' : 'Fills in'}: ${row.fills.join('; ')}.` : 'Nothing to fill in.'}
                    </span>
                    <Problems items={row.differences} quiet suffix=" Kept in the remarks." />
                  </li>
                ))}
              </ul>
            </Section>

            <Section title={applied ? 'Added' : 'New interns'} count={added.length}>
              <ul className="sheet-rows is-compact">
                {added.map((row) => (
                  <li key={`${row.batch}-${row.row}`}>
                    <RowName row={row} linked={applied} />
                    {row.archive ? <span className="sheet-row-detail">{outcomeLabel(row.outcome)}: {applied ? 'archived' : 'goes to the archive'}</span> : null}
                  </li>
                ))}
              </ul>
            </Section>

            <Section title="Schools" count={report.schools.length}>
              <div className="import-table-wrap">
                <table className="data-table import-table">
                  <thead>
                    <tr>
                      <th scope="col">In the sheet</th>
                      <th scope="col">Saved as</th>
                      <th scope="col" className="sheet-num">
                        Interns
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.schools.map((school) => (
                      <tr key={`${school.typed}-${school.used}-${school.how}`}>
                        <td>{school.typed}</td>
                        <td>
                          {school.used ? <span>{school.used}</span> : null}
                          <span className={`sheet-how is-${school.how}`}>{HOW_LABEL[school.how]}</span>
                        </td>
                        <td className="sheet-num tabular">{school.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
          </div>

          {applied ? null : (
            <div className="panel-save sheet-save">
              <span className="sheet-save-note">
                A backup is saved first.
                {report.totals.archive ? ` ${plural(report.totals.archive, 'finished intern')} ${report.totals.archive === 1 ? 'goes' : 'go'} to the archive.` : ''}
              </span>
              <button type="button" className="btn btn-text" onClick={() => setReport(null)} disabled={busy !== null}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={() => file && void send(file, true)} disabled={busy !== null || !toImport}>
                {busy === 'import' ? 'Importing…' : toImport ? `Import ${plural(toImport, 'intern')}` : 'Nothing to import'}
              </button>
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}
