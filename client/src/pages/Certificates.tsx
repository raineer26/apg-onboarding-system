import { Award, CheckCircle2, Copy, Download, Eye, FilePen, FileBadge, Hourglass, Pencil, Plus, Save, Search, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CERTIFICATE_KINDS,
  type CertificateKind,
  type CertificateSummary,
  type FileInfo,
  type InternSummary,
  certificateKindInfo,
  formatDateShort,
  formatHoursCompact,
  isCertificateKind,
} from '@apg/shared';
import { api, errorMessage } from '../api.ts';
import { Dialog } from '../components/Dialog.tsx';
import { FileViewer } from '../components/FileViewer.tsx';
import {
  CertificateStatusText,
  InternshipStatusText,
  LoadFailed,
  Progress,
  Segmented,
  Shell,
  StatTile,
  formatTimestampDate,
  useLoad,
} from '../components/ui.tsx';
import { Link, useQueryState, useRouter } from '../router.tsx';
import { useToast } from '../toasts.tsx';
import { undoAction } from '../undo.ts';
import { NewCertificateDialog, openCompletionCertificate } from './NewCertificateDialog.tsx';

const DEFAULTS = { kind: 'completion', q: '', status: 'any', period: '' };

interface CompletionRow {
  intern: InternSummary;
  certificate: CertificateSummary | null;
  status: 'none' | CertificateSummary['status'];
}

function useCertificateData() {
  return useLoad(
    async (signal) => {
      const [interns, certificates] = await Promise.all([
        api<InternSummary[]>('/interns', { signal }),
        api<CertificateSummary[]>('/certificates', { signal }),
      ]);
      return { interns, certificates };
    },
    [],
  );
}

function matchesQuery(text: string, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = text.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

interface BatchSaveResult {
  id: number;
  name: string;
  ok: boolean;
  error?: string;
}

/** After "Save to records": which ones were saved, and what the others still need. */
function SaveResultsDialog({ results, onClose, onOpen }: { results: BatchSaveResult[]; onClose: () => void; onOpen: (id: number) => void }) {
  const saved = results.filter((item) => item.ok).length;
  const failed = results.filter((item) => !item.ok);
  return (
    <Dialog
      title={`Saved ${saved} of ${results.length}`}
      description="These still need a detail before they can be saved. Open each one to fix it."
      onClose={onClose}
      footer={
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Done
        </button>
      }
    >
      <ul className="save-results">
        {failed.map((item) => (
          <li key={item.id}>
            <span>
              <strong>{item.name}</strong>
              <span className="field-hint">{item.error}</span>
            </span>
            <button type="button" className="btn btn-outline btn-small" onClick={() => onOpen(item.id)}>
              Open
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

export function CertificatesPage() {
  const { navigate } = useRouter();
  const toast = useToast();
  const [filters, update] = useQueryState(DEFAULTS, 'apg:certificates');
  const kind: CertificateKind = isCertificateKind(filters.kind) ? filters.kind : 'completion';
  const info = certificateKindInfo(kind);
  const { result, reload } = useCertificateData();
  const [creating, setCreating] = useState(false);
  const [copying, setCopying] = useState<CertificateSummary | null>(null);
  const [viewing, setViewing] = useState<{ file: FileInfo; title: string } | null>(null);
  // Deleting acts at once; the message that follows has Undo for a while.
  const remove = async (item: CertificateSummary) => {
    try {
      const result = await api<{ undoId: number | null }>(`/certificates/${item.id}`, { method: 'DELETE' });
      reload();
      toast(`${item.internName || 'The'}'s certificate was deleted.`, 'success', undoAction(result.undoId, toast, () => reload()));
    } catch (error) {
      toast(errorMessage(error), 'error');
    }
  };
  const [opening, setOpening] = useState<number | null>(null);

  // Ticked rows, for doing several at once. Completion rows are keyed by intern (some have no certificate yet).
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const pendingSelection = useRef<Set<string> | null>(null);
  const [working, setWorking] = useState<'prepare' | 'save' | null>(null);
  const [saveResults, setSaveResults] = useState<BatchSaveResult[] | null>(null);
  useEffect(() => {
    setSelected(pendingSelection.current ?? new Set());
    pendingSelection.current = null;
  }, [kind]);
  const toggle = (key: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  const data = result.state === 'ready' ? result.data : { interns: [], certificates: [] };
  const counts = useMemo(() => {
    const byKind = (key: CertificateKind) => data.certificates.filter((item) => item.kind === key).length;
    return {
      completion: byKind('completion'),
      best_listing: byKind('best_listing'),
      best_inquiries: byKind('best_inquiries'),
      custom: byKind('custom'),
    };
  }, [data.certificates]);
  const freeHand = kind === 'custom';
  /** Awards group by period; free-hand certificates by their award or event. */
  const groupOf = (item: CertificateSummary) => (freeHand ? item.awardTitle : item.awardPeriod);

  // Certificate of Completion: every current intern, with where their certificate stands.
  const completionRows = useMemo<CompletionRow[]>(() => {
    const byIntern = new Map(data.certificates.filter((item) => item.kind === 'completion').map((item) => [item.internId, item]));
    return data.interns
      .filter((intern) => !intern.archived || byIntern.has(intern.id))
      .map((intern) => {
        const certificate = byIntern.get(intern.id) ?? null;
        return { intern, certificate, status: certificate ? certificate.status : 'none' };
      });
  }, [data]);

  const awards = useMemo(() => data.certificates.filter((item) => item.kind === kind), [data.certificates, kind]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const periods = useMemo(() => [...new Set(awards.map(groupOf).filter(Boolean))], [awards, freeHand]);

  const completionStats = useMemo(() => {
    const ready = completionRows.filter((row) => row.intern.internshipStatus === 'finished' && row.status !== 'saved' && row.status !== 'uploaded').length;
    return {
      ready,
      drafts: completionRows.filter((row) => row.status === 'draft').length,
      issued: completionRows.filter((row) => row.status === 'saved' || row.status === 'uploaded').length,
    };
  }, [completionRows]);

  const awardStats = useMemo(
    () => ({ saved: awards.filter((item) => item.status === 'saved').length, drafts: awards.filter((item) => item.status === 'draft').length }),
    [awards],
  );

  const visibleCompletion = useMemo(() => {
    return completionRows
      .filter((row) => matchesQuery(`${row.intern.fullName} ${row.intern.school} ${row.intern.course}`, filters.q))
      .filter((row) => {
        switch (filters.status) {
          case 'ready':
            return row.intern.internshipStatus === 'finished' && row.status !== 'saved' && row.status !== 'uploaded';
          case 'none':
            return row.status === 'none';
          case 'draft':
            return row.status === 'draft';
          case 'issued':
            return row.status === 'saved' || row.status === 'uploaded';
          default:
            return true;
        }
      })
      .sort((a, b) => {
        const rank = (row: CompletionRow) => (row.intern.internshipStatus === 'finished' ? 0 : row.intern.internshipStatus === 'ongoing' ? 1 : 2);
        return rank(a) - rank(b) || (a.intern.endDate ?? '9999').localeCompare(b.intern.endDate ?? '9999') || a.intern.sortName.localeCompare(b.intern.sortName);
      });
  }, [completionRows, filters]);

  const visibleAwards = useMemo(() => {
    const rows = awards
      .filter((item) => matchesQuery(`${item.internName} ${item.awardPeriod} ${item.awardTitle}`, filters.q))
      .filter((item) => (filters.status === 'draft' ? item.status === 'draft' : filters.status === 'issued' ? item.status === 'saved' : true))
      .filter((item) => !filters.period || groupOf(item) === filters.period);
    // Grouped by award period (or event), the most recently worked-on group first.
    const groups = new Map<string, CertificateSummary[]>();
    for (const item of rows) {
      const list = groups.get(groupOf(item)) ?? [];
      list.push(item);
      groups.set(groupOf(item), list);
    }
    return [...groups.entries()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [awards, filters, freeHand]);

  async function openCompletion(row: CompletionRow) {
    if (row.certificate) {
      navigate(`/certificates/${row.certificate.id}`);
      return;
    }
    setOpening(row.intern.id);
    try {
      await openCompletionCertificate(row.intern.id, navigate);
    } catch (error) {
      toast(errorMessage(error), 'error');
      setOpening(null);
    }
  }

  const selectedRows = kind === 'completion' ? completionRows.filter((row) => selected.has(`i${row.intern.id}`)) : [];
  const selectedCertificates =
    kind === 'completion'
      ? selectedRows.flatMap((row) => (row.certificate ? [row.certificate] : []))
      : awards.filter((item) => selected.has(`c${item.id}`));
  const toPrepare = selectedRows.filter((row) => !row.certificate).map((row) => row.intern.id);
  const toSave = selectedCertificates.filter((item) => item.status === 'draft');

  async function prepareSelected() {
    setWorking('prepare');
    try {
      const result = await api<{ created: number }>('/certificates/batch', { method: 'POST', body: { kind: 'completion', internIds: toPrepare } });
      reload();
      toast(`${result.created} ${result.created === 1 ? 'certificate' : 'certificates'} prepared. Check each one, then save them to the records.`);
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setWorking(null);
    }
  }

  async function saveSelected() {
    setWorking('save');
    try {
      const { results } = await api<{ results: BatchSaveResult[] }>('/certificates/batch-save', { method: 'POST', body: { ids: toSave.map((item) => item.id) } });
      reload();
      const failed = results.filter((item) => !item.ok);
      if (failed.length) setSaveResults(results);
      else toast(`${results.length} ${results.length === 1 ? 'certificate' : 'certificates'} saved to the records.`);
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setWorking(null);
    }
  }

  function batchDone(certificates: CertificateSummary[], created: number) {
    const batchKind = certificates[0]?.kind ?? kind;
    const keys = new Set(certificates.map((item) => (batchKind === 'completion' ? `i${item.internId}` : `c${item.id}`)));
    reload();
    if (batchKind !== kind) {
      pendingSelection.current = keys;
      update({ kind: batchKind, status: 'any', period: '' });
    } else {
      setSelected(keys);
    }
    const kept = certificates.length - created;
    toast(`${created} ${created === 1 ? 'certificate' : 'certificates'} started${kept ? `, ${kept} already there` : ''}. They are ticked below.`);
  }

  const visibleKeys =
    kind === 'completion' ? visibleCompletion.map((row) => `i${row.intern.id}`) : visibleAwards.flatMap(([, rows]) => rows.map((item) => `c${item.id}`));
  const allVisibleSelected = visibleKeys.length > 0 && visibleKeys.every((key) => selected.has(key));
  const selectAllBox = (
    <input
      type="checkbox"
      aria-label="Tick every row shown"
      checked={allVisibleSelected}
      onChange={(event) =>
        setSelected((current) => {
          const next = new Set(current);
          for (const key of visibleKeys) {
            if (event.target.checked) next.add(key);
            else next.delete(key);
          }
          return next;
        })
      }
    />
  );

  const statusOptions =    kind === 'completion'
      ? [
          { value: 'any', label: 'Any status' },
          { value: 'ready', label: 'Finished, not issued yet' },
          { value: 'none', label: 'Not started' },
          { value: 'draft', label: 'Draft' },
          { value: 'issued', label: 'Issued' },
        ]
      : [
          { value: 'any', label: 'Any status' },
          { value: 'draft', label: 'Draft' },
          { value: 'issued', label: 'Saved to record' },
        ];

  return (
    <Shell
      kicker="Certificates"
      title="Certificates"
      description="Certificates of Completion and awards for every intern. Open one to edit its text and save the PDF."
      toolbar={
        <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
          <Plus aria-hidden />
          New certificate
        </button>
      }
    >
      <div className="kind-bar">
        <Segmented
          label="Certificate type"
          value={kind}
          onChange={(value) => update({ kind: value, status: 'any', period: '' })}
          options={CERTIFICATE_KINDS.map((item) => ({ value: item.key, label: item.label, count: counts[item.key] }))}
        />
        <p className="kind-description">{info.description}</p>
      </div>

      {result.state === 'failed' ? <LoadFailed error={result.error} onRetry={reload} /> : null}

      {result.state === 'ready' ? (
        kind === 'completion' ? (
          <div className="stat-row is-three">
            <StatTile
              icon={<Hourglass aria-hidden />}
              label="Finished, not issued yet"
              value={completionStats.ready}
              tone={completionStats.ready ? 'warning' : 'success'}
              sub="Interns who are done but have no certificate in their record"
              active={filters.status === 'ready'}
              onClick={() => update({ status: filters.status === 'ready' ? 'any' : 'ready' })}
            />
            <StatTile
              icon={<FilePen aria-hidden />}
              label="Drafts"
              value={completionStats.drafts}
              sub="Started in the editor, not saved yet"
              active={filters.status === 'draft'}
              onClick={() => update({ status: filters.status === 'draft' ? 'any' : 'draft' })}
            />
            <StatTile
              icon={<CheckCircle2 aria-hidden />}
              label="Issued"
              value={completionStats.issued}
              tone="success"
              sub="Saved to the record or signed copy uploaded"
              active={filters.status === 'issued'}
              onClick={() => update({ status: filters.status === 'issued' ? 'any' : 'issued' })}
            />
          </div>
        ) : (
          <div className="stat-row is-three">
            <StatTile icon={<Award aria-hidden />} label="Saved" value={awardStats.saved} tone="success" sub={freeHand ? 'Custom certificates with a saved PDF' : `${info.label} certificates in interns' records`} active={filters.status === 'issued'} onClick={() => update({ status: filters.status === 'issued' ? 'any' : 'issued' })} />
            <StatTile icon={<FilePen aria-hidden />} label="Drafts" value={awardStats.drafts} sub="Started in the editor, not saved yet" active={filters.status === 'draft'} onClick={() => update({ status: filters.status === 'draft' ? 'any' : 'draft' })} />
            <StatTile icon={<FileBadge aria-hidden />} label={freeHand ? 'Awards and events' : 'Award periods'} value={periods.length} sub={periods[0] ? `Latest: ${periods[0]}` : 'None yet'} />
          </div>
        )
      ) : null}

      <section className="filter-bar" aria-label="Search and filters">
        <div className="filter-row">
          <label className="search">
            <span className="visually-hidden">Search certificates</span>
            <Search aria-hidden />
            <input className="input" type="search" placeholder="Search intern name or school…" value={filters.q} onChange={(event) => update({ q: event.target.value })} />
          </label>
          <label className="filter-select">
            <span className="visually-hidden">Status</span>
            <select className="select" aria-label="Status" value={filters.status} onChange={(event) => update({ status: event.target.value })}>
              {statusOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          {kind !== 'completion' ? (
            <label className="filter-select">
              <span className="visually-hidden">{freeHand ? 'Award or event' : 'Award period'}</span>
              <select className="select" aria-label={freeHand ? 'Award or event' : 'Award period'} value={filters.period} onChange={(event) => update({ period: event.target.value })}>
                <option value="">{freeHand ? 'Any award or event' : 'Any period'}</option>
                {periods.map((period) => (
                  <option key={period} value={period}>
                    {period}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
      </section>

      {selected.size ? (
        <div className="selection-bar" role="region" aria-label="Ticked rows">
          <strong className="tabular">{selected.size} ticked</strong>
          {toPrepare.length ? (
            <button type="button" className="btn btn-outline btn-small" onClick={() => void prepareSelected()} disabled={working !== null}>
              <FilePen aria-hidden />
              {working === 'prepare' ? 'Preparing…' : `Prepare ${toPrepare.length}`}
            </button>
          ) : null}
          {toSave.length ? (
            <button type="button" className="btn btn-outline btn-small" onClick={() => void saveSelected()} disabled={working !== null}>
              <Save aria-hidden />
              {working === 'save' ? 'Saving…' : `Save ${toSave.length} to records`}
            </button>
          ) : null}
          {selectedCertificates.length ? (
            <a className="btn btn-outline btn-small" href={`/api/certificates/zip?ids=${selectedCertificates.map((item) => item.id).join(',')}`} download>
              <Download aria-hidden />
              Download {selectedCertificates.length} as ZIP
            </a>
          ) : null}
          <button type="button" className="btn btn-text btn-small" onClick={() => setSelected(new Set())}>
            Clear
          </button>
        </div>
      ) : null}

      {result.state === 'loading' ? <div className="table-wrap load-pending" /> : null}

      {result.state === 'ready' && kind === 'completion' ? (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col" className="col-select">{selectAllBox}</th>
                <th scope="col">Intern</th>
                <th scope="col">Internship</th>
                <th scope="col">OJT hours</th>
                <th scope="col">Certificate</th>
                <th scope="col" className="col-actions">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visibleCompletion.map((row) => (
                <tr key={row.intern.id} className={selected.has(`i${row.intern.id}`) ? 'is-ticked' : undefined}>
                  <td className="col-select">
                    <input
                      type="checkbox"
                      aria-label={`Tick ${row.intern.fullName}`}
                      checked={selected.has(`i${row.intern.id}`)}
                      onChange={(event) => toggle(`i${row.intern.id}`, event.target.checked)}
                    />
                  </td>
                  <td className="cell-name">
                    <Link to={`/interns/${row.intern.id}`}>{row.intern.fullName}</Link>
                    <span className="cell-sub">{row.intern.school || 'School not set'}</span>
                  </td>
                  <td data-label="Internship">
                    <InternshipStatusText status={row.intern.internshipStatus} />
                    <span className="cell-sub tabular nowrap">{row.intern.endDate ? `Ends ${formatDateShort(row.intern.endDate)}` : 'No end date'}</span>
                  </td>
                  <td className="cell-hours tabular" data-label="OJT hours">
                    {formatHoursCompact(row.intern.completedHours)} / {row.intern.requiredHours ? formatHoursCompact(row.intern.requiredHours) : '—'}
                    <Progress value={row.intern.completedHours} max={row.intern.requiredHours} label="OJT hours" />
                  </td>
                  <td data-label="Certificate">
                    <CertificateStatusText status={row.status} />
                    <span className="cell-sub">
                      {row.certificate?.file
                        ? `Saved ${formatTimestampDate(row.certificate.file.uploadedAt)}`
                        : row.certificate
                          ? `Edited ${formatTimestampDate(row.certificate.updatedAt)}`
                          : row.intern.internshipStatus === 'finished'
                            ? 'Ready to prepare'
                            : '—'}
                    </span>
                  </td>
                  <td className="col-actions">
                    <div className="row-actions">
                      {row.certificate?.file ? (
                        <button type="button" className="icon-btn" title="View PDF" aria-label={`View ${row.intern.fullName}'s certificate`} onClick={() => setViewing({ file: row.certificate!.file!, title: `Certificate of Completion · ${row.intern.fullName}` })}>
                          <Eye />
                        </button>
                      ) : null}
                      <button type="button" className="btn btn-outline btn-small" onClick={() => void openCompletion(row)} disabled={opening === row.intern.id}>
                        <Pencil aria-hidden />
                        {row.certificate ? 'Open' : opening === row.intern.id ? 'Opening…' : 'Prepare'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {visibleCompletion.length === 0 ? (
            <div className="empty-state">
              <p>No interns match.</p>
              <button type="button" className="btn btn-text" onClick={() => update({ q: '', status: 'any' })}>
                Clear search and filter
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {result.state === 'ready' && kind !== 'completion' ? (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col" className="col-select">{selectAllBox}</th>
                <th scope="col">{freeHand ? 'Given to' : 'Intern'}</th>
                <th scope="col">{freeHand ? 'Award or event' : 'Award period'}</th>
                <th scope="col">Status</th>
                <th scope="col">Issue date</th>
                <th scope="col" className="col-actions">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            {visibleAwards.map(([period, rows]) => (
              <tbody key={period}>
                <tr className="group-row">
                  <th colSpan={6} scope="rowgroup">
                    {period || (freeHand ? 'Untitled' : 'No period')}
                    <span className="group-count tabular">{rows.length}</span>
                  </th>
                </tr>
                {rows.map((item) => (
                  <tr key={item.id} className={selected.has(`c${item.id}`) ? 'is-ticked' : undefined}>
                    <td className="col-select">
                      <input
                        type="checkbox"
                        aria-label={`Tick ${item.internName}'s certificate`}
                        checked={selected.has(`c${item.id}`)}
                        onChange={(event) => toggle(`c${item.id}`, event.target.checked)}
                      />
                    </td>
                    <td className="cell-name">
                      {item.internId ? <Link to={`/interns/${item.internId}`}>{item.internName}</Link> : <strong className="plain-name">{item.internName || 'No name yet'}</strong>}
                      <span className="cell-sub">{item.internId ? 'Intern' : 'Not in the intern list'} · edited {formatTimestampDate(item.updatedAt)}</span>
                    </td>
                    <td data-label={freeHand ? 'Award or event' : 'Award period'}>{freeHand ? item.awardTitle : item.awardPeriod}</td>
                    <td data-label="Status">
                      <CertificateStatusText status={item.status} />
                    </td>
                    <td className="tabular" data-label="Issue date">
                      {formatDateShort(item.issueDate)}
                    </td>
                    <td className="col-actions">
                      <div className="row-actions">
                        {item.file ? (
                          <button type="button" className="icon-btn" title="View PDF" aria-label={`View ${item.internName}'s certificate`} onClick={() => setViewing({ file: item.file!, title: `${freeHand ? item.awardTitle : info.label} · ${item.internName}` })}>
                            <Eye />
                          </button>
                        ) : null}
                        <button type="button" className="icon-btn" title="Make a copy" aria-label={`Make a copy of ${item.internName}'s certificate`} onClick={() => setCopying(item)}>
                          <Copy />
                        </button>
                        <button type="button" className="icon-btn is-danger" title="Delete" aria-label={`Delete ${item.internName}'s ${info.label} for ${item.awardPeriod}`} onClick={() => void remove(item)}>
                          <Trash2 />
                        </button>
                        <button type="button" className="btn btn-outline btn-small" onClick={() => navigate(`/certificates/${item.id}`)}>
                          <Pencil aria-hidden />
                          Open
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
          {visibleAwards.length === 0 ? (
            <div className="empty-state">
              {awards.length === 0 ? (
                <>
                  <p>No {freeHand ? 'custom' : info.label} certificates yet.</p>
                  <button type="button" className="btn btn-text" onClick={() => setCreating(true)}>
                    Start one
                  </button>
                </>
              ) : (
                <>
                  <p>No certificates match.</p>
                  <button type="button" className="btn btn-text" onClick={() => update({ q: '', status: 'any', period: '' })}>
                    Clear search and filters
                  </button>
                </>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {creating ? <NewCertificateDialog initialKind={kind} onClose={() => setCreating(false)} onBatchDone={batchDone} /> : null}
      {saveResults ? <SaveResultsDialog results={saveResults} onClose={() => setSaveResults(null)} onOpen={(id) => navigate(`/certificates/${id}`)} /> : null}
      {copying ? <NewCertificateDialog copyFrom={copying} onClose={() => setCopying(null)} /> : null}
      {viewing ? <FileViewer file={viewing.file} title={viewing.title} onClose={() => setViewing(null)} /> : null}

    </Shell>
  );
}
