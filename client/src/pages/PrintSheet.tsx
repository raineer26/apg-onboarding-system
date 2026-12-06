import { Printer } from 'lucide-react';
import { useEffect } from 'react';
import {
  type InternRecord,
  INTERNSHIP_STATUS_LABEL,
  ISSUED_DOCUMENTS,
  REQUIREMENTS,
  REQUIREMENT_STATUS_LABEL,
  formatDateLong,
  formatHoursMinutes,
  hoursProgress,
  shownEndText,
  REVIEW_STATUS_LABEL,
  todayIso,
} from '@apg/shared';
import { api } from '../api.ts';
import logo from '../assets/logo-phoenix.png';
import { BackLink } from '../components/BackLink.tsx';
import { LoadFailed, formatTimestampDate, useLoad } from '../components/ui.tsx';
import { useSession } from '../session.tsx';

function Box({ checked, na }: { checked: boolean; na?: boolean }) {
  if (na) return <span className="sheet-na">Not needed</span>;
  return (
    <span className={`sheet-box${checked ? ' is-checked' : ''}`} aria-label={checked ? 'Received' : 'Not received'}>
      {checked ? '✓' : ''}
    </span>
  );
}

/** One page per intern, for the physical folder in the HR cabinet. Opens in its own tab, ready to print. */
export function PrintSheet({ internId }: { internId: number }) {
  const { user, settings } = useSession();
  const { result, reload } = useLoad((signal) => api<InternRecord>(`/interns/${internId}`, { signal }), [internId]);

  useEffect(() => {
    if (result.state === 'ready') document.title = `${result.data.fullName} · record sheet`;
  }, [result]);

  if (result.state === 'failed') return <LoadFailed error={result.error} onRetry={reload} />;
  if (result.state !== 'ready') return <div className="sheet-page" />;

  const record = result.data;
  const p = record.profile;
  const withAsOf = { ...p, hoursAsOf: record.hoursAsOf };
  const hours = hoursProgress(withAsOf);

  const rows: [string, string][] = [
    ['Full name', [p.firstName, p.middleName, p.lastName, p.suffix].filter(Boolean).join(' ')],
    ['Employee ID', p.employeeId],
    ['School', p.school],
    ['Course or program', p.course],
    ['Role', p.department],
    ['Email', p.email],
    ['Mobile', p.phone],
    ['Address', p.address],
    ['Emergency contact', [p.emergencyContactName, p.emergencyContactPhone].filter(Boolean).join(' · ')],
    ['Internship', `${p.startDate ? formatDateLong(p.startDate) : 'No start date'} to ${shownEndText(withAsOf, formatDateLong) ?? 'no end date'} (${INTERNSHIP_STATUS_LABEL[record.internshipStatus]})`],
  ];

  return (
    <div className="sheet-page">
      <div className="sheet-toolbar">
        <BackLink fallback={`/interns/${record.id}`} label="Back" />
        <button type="button" className="btn btn-primary" onClick={() => window.print()}>
          <Printer aria-hidden />
          Print
        </button>
      </div>

      <article className="sheet">
        <header className="sheet-head">
          <img src={logo} alt="" />
          <div>
            <p className="sheet-company">{settings?.companyName ?? 'Alpha Premier Group of Companies'}</p>
            <p className="sheet-kind">Intern record sheet</p>
          </div>
          <p className="sheet-printed">
            Printed {formatDateLong(todayIso())}
            <br />
            by {user.name}
          </p>
        </header>

        <h1 className="sheet-name">{record.fullName}</h1>
        <p className="sheet-sub">{[p.course, p.school].filter(Boolean).join(' · ') || 'School and course not set'}</p>

        <section>
          <h2>Profile</h2>
          <table className="sheet-table sheet-profile">
            <tbody>
              {rows.map(([label, value]) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  <td>{value || 'Not given'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section>
          <h2>Requirements</h2>
          <table className="sheet-table">
            <thead>
              <tr>
                <th scope="col">Requirement</th>
                <th scope="col">Scanned copy</th>
                <th scope="col">Physical copy</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {REQUIREMENTS.map((def) => {
                const state = record.requirements.find((item) => item.key === def.key)!;
                const variant = def.variants?.find((item) => item.value === state.variant)?.label;
                return (
                  <tr key={def.key}>
                    <td>
                      {variant ?? def.label}
                    </td>
                    <td>
                      {/* As on the record: a batch from before scanned copies started hands in the physical copy alone,
                          and a requirement HR marked as not needed asks for neither copy. */}
                      <Box checked={state.submitted && Boolean(state.file)} na={(!record.scansNeeded && !state.file) || state.notNeeded} />
                    </td>
                    <td>
                      <Box checked={state.originalReceived} na={!def.needsOriginal || state.notNeeded} />
                    </td>
                    <td>{REQUIREMENT_STATUS_LABEL[state.status]}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>

        <div className="sheet-columns">
          <section>
            <h2>OJT hours</h2>
            <table className="sheet-table sheet-profile">
              <tbody>
                <tr>
                  <th scope="row">Rendered</th>
                  <td>
                    {formatHoursMinutes(hours.rendered)}
                    {hours.hoursAsOf && hours.rendered ? ` (as of ${formatDateLong(hours.hoursAsOf)})` : ''}
                  </td>
                </tr>
                <tr>
                  <th scope="row">Required</th>
                  <td>{hours.required ? formatHoursMinutes(hours.required) : 'Not set'}</td>
                </tr>
                <tr>
                  <th scope="row">Remaining</th>
                  {/* Without required hours there is nothing to count down from. */}
                  <td>{hours.required ? formatHoursMinutes(hours.remaining) : '—'}</td>
                </tr>
                <tr>
                  <th scope="row">Progress</th>
                  <td>{hours.percent === null ? '—' : `${hours.percent.toFixed(1)}%`}</td>
                </tr>
              </tbody>
            </table>
          </section>
          <section>
            <h2>Documents from APG</h2>
            <table className="sheet-table sheet-profile">
              <tbody>
                {ISSUED_DOCUMENTS.map((meta) => {
                  const doc = record.documents.find((item) => item.key === meta.key);
                  return (
                    <tr key={meta.key}>
                      <th scope="row">{meta.label}</th>
                      <td>
                        {doc?.file
                          ? `Issued ${formatTimestampDate(doc.file.uploadedAt)}`
                          : doc?.source === 'outside'
                            ? `Given${doc.issuedOn ? ` ${formatDateLong(doc.issuedOn)}` : ''} (before this system)`
                            : 'Not issued yet'}
                      </td>
                    </tr>
                  );
                })}
                {/* Asked for before the Certificate of Completion (or already sent): one line, like the papers above. */}
                {record.reviews.asked || record.reviews.items.some((item) => item.status !== 'none') ? (
                  <tr>
                    <th scope="row">Google reviews</th>
                    <td>
                      {record.reviews.items.map((item) => `${item.place.name}: ${REVIEW_STATUS_LABEL[item.status].toLowerCase()}`).join('; ')}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </section>
        </div>

        <footer className="sheet-sign">
          <span>
            Checked by <span className="sheet-line" />
          </span>
          <span>
            Date <span className="sheet-line is-short" />
          </span>
        </footer>
      </article>
    </div>
  );
}
