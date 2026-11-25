import { Award, Copy, Download, Eye, FileBadge, Pencil, Save, Search, Sparkles, Trash2, Users } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  CERTIFICATE_KINDS,
  type CertificateKind,
  type CertificateSample,
  type CertificateSummary,
  type FileInfo,
  type SavedTemplate,
  type TemplateChoice,
  certificateKindInfo,
  certificateTitle,
  isCertificateKind,
} from '@apg/shared';
import { api, errorMessage } from '../api.ts';
import { ConfirmDialog, Dialog } from '../components/Dialog.tsx';
import { FileViewer } from '../components/FileViewer.tsx';
import { Pager, usePaging } from '../components/Pager.tsx';
import { CertificateStatusText, LoadFailed, Segmented, Shell, formatTimestampDate, useLoad } from '../components/ui.tsx';
import { useQueryState, useRouter } from '../router.tsx';
import { useToast } from '../toasts.tsx';
import { undoAction } from '../undo.ts';
import { CertificateArt } from './CertificateArt.tsx';
import { NewCertificateDialog, type Starter } from './NewCertificateDialog.tsx';

const DEFAULTS = { q: '', status: 'all', type: '' };
const KIND_ORDER = CERTIFICATE_KINDS.map((item) => item.key);
/**
 * Saved templates shown before "Show all": one row of the gallery (5 wide, 3 on tablets). Phones swipe through
 * one row of all of them.
 */
function useOneRow(): number {
  const pick = () => (window.matchMedia('(max-width: 700px)').matches ? Infinity : window.matchMedia('(max-width: 1100px)').matches ? 3 : 5);
  const [count, setCount] = useState(pick);
  useEffect(() => {
    const queries = ['(max-width: 700px)', '(max-width: 1100px)'].map((query) => window.matchMedia(query));
    const onChange = () => setCount(pick());
    for (const query of queries) query.addEventListener('change', onChange);
    return () => {
      for (const query of queries) query.removeEventListener('change', onChange);
    };
  }, []);
  return count;
}

export const KIND_ICON: Record<CertificateKind, typeof Award> = {
  completion: FileBadge,
  best_listing: Award,
  best_inquiries: Award,
  custom: Sparkles,
};

/** What a design is called on its card: the certificate's name, or the custom layout's name. */
export function designName(choice: TemplateChoice): string {
  const info = certificateKindInfo(choice.kind);
  return info.freeHand ? choice.name : info.label;
}

function matchesQuery(text: string, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = text.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/** One card in the gallery: the real certificate drawn with sample words, to start a new one from. */
function StarterCard({ name, sub, sampleUrl, onPick, onDelete }: { name: string; sub: string; sampleUrl: string; onPick: () => void; onDelete?: () => void }) {
  const sample = useLoad((signal) => api<CertificateSample>(sampleUrl, { signal }), [sampleUrl], `sample:${sampleUrl}`);
  return (
    <div className="design-card-wrap">
      <button type="button" className="design-card" onClick={onPick}>
        <span className={`design-thumb${sample.result.state === 'ready' ? '' : ' is-loading'}`} aria-hidden>
          {sample.result.state === 'ready' ? <CertificateArt template={sample.result.data.template} layout={sample.result.data.layout} label="" /> : null}
        </span>
        <span className="design-name">{name}</span>
        <span className="design-sub">{sub}</span>
      </button>
      {onDelete ? (
        <button type="button" className="icon-btn is-danger design-delete" title="Delete this saved template" aria-label={`Delete the saved template ${name}`} onClick={onDelete}>
          <Trash2 />
        </button>
      ) : null}
    </div>
  );
}

function designSub(choice: { kind: CertificateKind; members: boolean }): string {
  const info = certificateKindInfo(choice.kind);
  if (choice.members) return 'A group and its members';
  return info.freeHand ? 'Custom: any title, anyone' : info.award ? 'Award for an intern' : 'One per intern';
}

interface BatchSaveResult {
  id: number;
  name: string;
  ok: boolean;
  error?: string;
}

/** After "Issue": which ones were issued, and what the others still need. */
function SaveResultsDialog({ results, onClose, onOpen }: { results: BatchSaveResult[]; onClose: () => void; onOpen: (id: number) => void }) {
  const saved = results.filter((item) => item.ok).length;
  return (
    <Dialog
      title={`Issued ${saved} of ${results.length}`}
      description="These still need a detail. Open each one to fix it."
      onClose={onClose}
      footer={
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Done
        </button>
      }
    >
      <ul className="save-results">
        {results
          .filter((item) => !item.ok)
          .map((item) => (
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

/** APG Certify's home: pick a design to make a certificate, and the certificates made so far. */
export function CertificatesPage() {
  const { navigate } = useRouter();
  const toast = useToast();
  const [filters, update] = useQueryState(DEFAULTS, 'apg:certify-list');
  const designs = useLoad(
    async (signal) =>
      (await api<TemplateChoice[]>('/certificate-templates', { signal })).sort(
        (a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || Number(b.default) - Number(a.default),
      ),
    [],
    'certify-designs',
  );
  const list = useLoad((signal) => api<CertificateSummary[]>('/certificates', { signal }), [], 'certify-list');
  const saved = useLoad((signal) => api<SavedTemplate[]>('/saved-templates', { signal }), [], 'certify-saved');
  const [making, setMaking] = useState<Starter | null>(null);
  const [deleting, setDeleting] = useState<SavedTemplate | null>(null);
  const [allSaved, setAllSaved] = useState(false);
  const oneRow = useOneRow();
  const [copying, setCopying] = useState<CertificateSummary | null>(null);
  const [viewing, setViewing] = useState<{ file: FileInfo; title: string } | null>(null);
  const [selected, setSelected] = useState<Set<number>>(() => new Set());
  const [working, setWorking] = useState<'save' | null>(null);
  const [saveResults, setSaveResults] = useState<BatchSaveResult[] | null>(null);

  const all = list.result.state === 'ready' ? list.result.data : [];
  const type = isCertificateKind(filters.type) ? filters.type : '';
  const ofType = useMemo(() => all.filter((item) => !type || item.kind === type), [all, type]);
  const drafts = ofType.filter((item) => item.status === 'draft').length;
  const visible = useMemo(
    () =>
      ofType
        .filter((item) => (filters.status === 'draft' ? item.status === 'draft' : filters.status === 'issued' ? item.status !== 'draft' : true))
        .filter((item) => matchesQuery(`${item.internName} ${certificateTitle(item)} ${item.members.join(' ')}`, filters.q)),
    [ofType, filters.status, filters.q],
  );

  const paging = usePaging(visible, [filters.q, filters.status, type], 'certificates');

  const remove = async (item: CertificateSummary) => {
    try {
      const result = await api<{ undoId: number | null }>(`/certificates/${item.id}`, { method: 'DELETE' });
      list.reload();
      toast(`${item.internName || 'The'}'s certificate was deleted.`, 'success', undoAction(result.undoId, toast, () => list.reload()));
    } catch (error) {
      toast(errorMessage(error), 'error');
    }
  };

  const toggle = (id: number, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const ticked = all.filter((item) => selected.has(item.id));
  const toIssue = ticked.filter((item) => item.status === 'draft');
  const allVisibleTicked = visible.length > 0 && visible.every((item) => selected.has(item.id));

  async function issueTicked() {
    setWorking('save');
    try {
      const { results } = await api<{ results: BatchSaveResult[] }>('/certificates/batch-save', { method: 'POST', body: { ids: toIssue.map((item) => item.id) } });
      list.reload();
      if (results.some((item) => !item.ok)) setSaveResults(results);
      else toast(`${results.length} ${results.length === 1 ? 'certificate' : 'certificates'} issued.`);
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setWorking(null);
    }
  }

  return (
    <Shell title="Certificates">
      <section className="design-gallery" aria-labelledby="make-heading">
        <h2 id="make-heading" className="page-section-title">
          Make a certificate
        </h2>
        {designs.result.state === 'failed' ? <LoadFailed error={designs.result.error} onRetry={designs.reload} /> : null}
        <div className="design-grid">
          {designs.result.state === 'loading'
            ? Array.from({ length: 5 }, (_, index) => (
                <div key={index} className="design-card-wrap" aria-hidden>
                  <span className="design-thumb is-loading" />
                </div>
              ))
            : null}
          {designs.result.state === 'ready'
            ? designs.result.data.map((choice) => (
                <StarterCard
                  key={choice.key}
                  name={designName(choice)}
                  sub={designSub(choice)}
                  sampleUrl={`/certificate-templates/${choice.key}/sample`}
                  onPick={() => setMaking({ kind: choice.kind, templateKey: choice.key, name: designName(choice), members: choice.members })}
                />
              ))
            : null}
        </div>
        {saved.result.state === 'ready' && saved.result.data.length ? (
          <>
            <div className="design-sub-head">
              <h3 className="page-section-sub">
                Your templates <span className="design-sub-count tabular">{saved.result.data.length}</span>
              </h3>
              {saved.result.data.length > oneRow ? (
                <button type="button" className="btn btn-text btn-small" onClick={() => setAllSaved((value) => !value)} aria-expanded={allSaved}>
                  {allSaved ? 'Show fewer' : `Show all ${saved.result.data.length}`}
                </button>
              ) : null}
            </div>
            <div className="design-grid">
              {(allSaved ? saved.result.data : saved.result.data.slice(0, oneRow)).map((item) => (
                <StarterCard
                  key={item.id}
                  name={item.name}
                  sub={`${certificateKindInfo(item.kind).freeHand ? (item.members ? 'Group' : 'Custom') : certificateKindInfo(item.kind).label} · saved by ${item.createdBy}`}
                  sampleUrl={`/saved-templates/${item.id}/sample`}
                  onPick={() =>
                    setMaking({ kind: item.kind, templateKey: item.templateKey, name: item.name, members: item.members, savedTemplateId: item.id, awardTitle: item.awardTitle })
                  }
                  onDelete={() => setDeleting(item)}
                />
              ))}
            </div>
          </>
        ) : null}
      </section>

      <section aria-labelledby="list-heading">
        <div className="list-head">
          <h2 id="list-heading" className="page-section-title">
            Certificates made
            {all.length ? <span className="group-count tabular">{all.length}</span> : null}
          </h2>
          <div className="list-tools">
            <label className="search">
              <span className="visually-hidden">Search certificates</span>
              <Search aria-hidden />
              <input className="input" type="search" placeholder="Search a name or title…" value={filters.q} onChange={(event) => update({ q: event.target.value })} />
            </label>
            <label className="filter-select">
              <span className="visually-hidden">Certificate type</span>
              <select className="select" aria-label="Certificate type" value={type} onChange={(event) => update({ type: event.target.value })}>
                <option value="">All types</option>
                {CERTIFICATE_KINDS.map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <Segmented
              label="Show"
              value={filters.status === 'draft' || filters.status === 'issued' ? filters.status : 'all'}
              onChange={(value) => update({ status: value })}
              options={[
                { value: 'all', label: 'All' },
                { value: 'draft', label: 'Drafts', count: list.result.state === 'ready' ? drafts : undefined },
                { value: 'issued', label: 'Issued', count: list.result.state === 'ready' ? ofType.length - drafts : undefined },
              ]}
            />
          </div>
        </div>

        {selected.size ? (
          <div className="selection-bar" role="region" aria-label="Ticked certificates">
            <strong className="tabular">{selected.size} ticked</strong>
            {toIssue.length ? (
              <button type="button" className="btn btn-outline btn-small" onClick={() => void issueTicked()} disabled={working !== null}>
                <Save aria-hidden />
                {working === 'save' ? 'Issuing…' : `Issue ${toIssue.length}`}
              </button>
            ) : null}
            <a className="btn btn-outline btn-small" href={`/api/certificates/zip?ids=${ticked.map((item) => item.id).join(',')}`} download>
              <Download aria-hidden />
              Download as ZIP
            </a>
            <button type="button" className="btn btn-text btn-small" onClick={() => setSelected(new Set())}>
              Clear
            </button>
          </div>
        ) : null}

        {list.result.state === 'failed' ? <LoadFailed error={list.result.error} onRetry={list.reload} /> : null}
        {list.result.state === 'loading' ? (
          <div className="table-wrap" aria-busy="true">
            <table className="data-table cert-list">
              <tbody>
                {Array.from({ length: 5 }, (_, index) => (
                  <tr key={index} className="skeleton-row" aria-hidden>
                    {[6, 40, 30, 12, 14, 18].map((width, cell) => (
                      <td key={cell}>
                        <span style={{ width: `${width + ((index + cell) % 3) * 8}%` }} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {list.result.state === 'ready' ? (
          <div className="table-wrap">
            {visible.length ? (
              <table className="data-table cert-list">
                <thead>
                  <tr>
                    <th scope="col" className="col-select">
                      <input
                        type="checkbox"
                        aria-label="Tick every certificate shown"
                        checked={allVisibleTicked}
                        onChange={(event) =>
                          setSelected((current) => {
                            const next = new Set(current);
                            for (const item of visible) {
                              if (event.target.checked) next.add(item.id);
                              else next.delete(item.id);
                            }
                            return next;
                          })
                        }
                      />
                    </th>
                    <th scope="col">Given to</th>
                    <th scope="col">Certificate</th>
                    <th scope="col">Status</th>
                    <th scope="col">Updated</th>
                    <th scope="col" className="col-actions">
                      <span className="visually-hidden">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {paging.rows.map((item) => {
                    const Icon = KIND_ICON[item.kind];
                    const title = certificateTitle(item);
                    return (
                      <tr key={item.id} className={selected.has(item.id) ? 'is-ticked' : undefined}>
                        <td className="col-select">
                          <input type="checkbox" aria-label={`Tick ${item.internName}'s certificate`} checked={selected.has(item.id)} onChange={(event) => toggle(item.id, event.target.checked)} />
                        </td>
                        <td className="cell-name">
                          <button type="button" className="name-link" onClick={() => navigate(`/certificates/${item.id}`)}>
                            {item.internName || 'No name yet'}
                          </button>
                          {item.members.length ? (
                            <span className="cell-sub member-count" title={item.members.join(', ')}>
                              <Users aria-hidden />
                              {item.members.length} {item.members.length === 1 ? 'member' : 'members'}
                            </span>
                          ) : null}
                        </td>
                        <td data-label="Certificate">
                          <span className="cert-kind">
                            <Icon aria-hidden />
                            {title}
                          </span>
                        </td>
                        <td data-label="Status">
                          <CertificateStatusText status={item.status} />
                        </td>
                        <td className="tabular" data-label="Updated">
                          {formatTimestampDate(item.file?.uploadedAt ?? item.updatedAt)}
                        </td>
                        <td className="col-actions">
                          <div className="row-actions">
                            {item.file ? (
                              <button type="button" className="icon-btn" title="View PDF" aria-label={`View ${item.internName}'s certificate`} onClick={() => setViewing({ file: item.file!, title: `${title} · ${item.internName}` })}>
                                <Eye />
                              </button>
                            ) : null}
                            <button type="button" className="icon-btn" title="Make a copy for someone else" aria-label={`Make a copy of ${item.internName}'s certificate`} onClick={() => setCopying(item)}>
                              <Copy />
                            </button>
                            <button type="button" className="icon-btn is-danger" title="Delete" aria-label={`Delete ${item.internName}'s ${title}`} onClick={() => void remove(item)}>
                              <Trash2 />
                            </button>
                            <button type="button" className="btn btn-outline btn-small" onClick={() => navigate(`/certificates/${item.id}`)}>
                              <Pencil aria-hidden />
                              Open
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : null}
            {visible.length ? <Pager paging={paging} noun="certificates" /> : (
              <div className="empty-state">
                {all.length ? (
                  <>
                    <p>No certificates match.</p>
                    <button type="button" className="btn btn-text" onClick={() => update({ q: '', status: 'all', type: '' })}>
                      Show all certificates
                    </button>
                  </>
                ) : (
                  <p>No certificates yet. Pick a design above to make the first one.</p>
                )}
              </div>
            )}
          </div>
        ) : null}
      </section>

      {making ? (
        <NewCertificateDialog
          starter={making}
          onClose={() => setMaking(null)}
          onBatchDone={(certificates, created) => {
            list.reload();
            update({ q: '', status: 'all', type: '' });
            setSelected(new Set(certificates.map((item) => item.id)));
            const kept = certificates.length - created;
            toast(`${created} ${created === 1 ? 'certificate' : 'certificates'} started${kept ? `, ${kept} already there` : ''}. They are ticked below.`);
          }}
        />
      ) : null}
      {copying ? <NewCertificateDialog copyFrom={copying} onClose={() => setCopying(null)} /> : null}
      {deleting ? (
        <ConfirmDialog
          title={`Delete the template "${deleting.name}"?`}
          message={<p>Certificates already made from it stay as they are.</p>}
          confirmLabel="Delete template"
          onConfirm={async () => {
            try {
              await api(`/saved-templates/${deleting.id}`, { method: 'DELETE' });
              saved.reload();
              toast(`The template "${deleting.name}" was deleted.`);
            } catch (error) {
              toast(errorMessage(error), 'error');
            }
            setDeleting(null);
          }}
          onClose={() => setDeleting(null)}
        />
      ) : null}
      {viewing ? <FileViewer file={viewing.file} title={viewing.title} onClose={() => setViewing(null)} /> : null}
      {saveResults ? <SaveResultsDialog results={saveResults} onClose={() => setSaveResults(null)} onOpen={(id) => navigate(`/certificates/${id}`)} /> : null}
    </Shell>
  );
}
