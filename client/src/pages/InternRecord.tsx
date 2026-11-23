import {
  Archive,
  Award,
  Briefcase,
  CalendarRange,
  ClipboardCheck,
  Eye,
  Files,
  FileBadge,
  FileText,
  GraduationCap,
  History,
  Link2,
  MessageSquareText,
  Pencil,
  Plus,
  Printer,
  Timer,
  Trash2,
  Upload,
  UserRound,
} from 'lucide-react';
import { type DragEvent, type ReactNode, useRef, useState } from 'react';
import {
  ACCEPT_ATTRIBUTE,
  ACCEPT_DESCRIPTION,
  type CertificateSummary,
  type FileInfo,
  type FileKind,
  type InternRecord,
  ISSUED_DOCUMENTS,
  type IssuedDocument,
  MAX_UPLOAD_BYTES,
  REQUIREMENTS,
  REQUIREMENT_GROUPS,
  type RequirementDefinition,
  type RequirementState,
  type WithUndo,
  certificateKindInfo,
  formatBytes,
  formatDateLong,
  formatDateShort,
  formatHours,
  formatHoursCompact,
  formatHoursMinutes,
  hoursProgress,
  INTERNSHIP_STATUS_LABEL,
} from '@apg/shared';
import { api, errorMessage } from '../api.ts';
import { ConfirmDialog } from '../components/Dialog.tsx';
import { FileViewer } from '../components/FileViewer.tsx';
import { MoreMenu } from '../components/MoreMenu.tsx';
import { HelpTip } from '../components/HelpTip.tsx';
import {
  CertificateStatusText,
  InternshipStatusText,
  LoadFailed,
  RequirementStatusText,
  Segmented,
  Shell,
  StatTile,
  formatTimestampDate,
  useLoad,
} from '../components/ui.tsx';
import { useQueryState, useRouter } from '../router.tsx';
import { useSession } from '../session.tsx';
import { useToast } from '../toasts.tsx';
import { undoAction } from '../undo.ts';
import { HoursPanel } from './HoursPanel.tsx';
import { MultiUploadDialog } from './MultiUploadDialog.tsx';
import { NewCertificateDialog, openCompletionCertificate } from './NewCertificateDialog.tsx';
import { ProfileDialog } from './ProfileDialog.tsx';
import { HistoryDialog, LinkDialog } from './RecordDialogs.tsx';
import { SchoolContactLines, SchoolDialog } from './Schools.tsx';

const TAB_DEFAULTS = { tab: 'requirements' };
type RecordTab = 'requirements' | 'hours' | 'documents';

type Viewing = { file: FileInfo; title: string } | null;

/** Checks size and type before sending, so a wrong file fails fast with a clear message. */
function checkFile(file: File, kind: FileKind): string | null {
  if (file.size > MAX_UPLOAD_BYTES) return `${file.name} is larger than 15 MB. Scan it at a lower resolution and try again.`;
  const ext = file.name.toLowerCase().split('.').pop() ?? '';
  const allowed = kind === 'scan' ? ['pdf', 'jpg', 'jpeg', 'png'] : ['pdf', 'jpg', 'jpeg', 'png', 'doc', 'docx'];
  if (!allowed.includes(ext)) return `This item accepts ${ACCEPT_DESCRIPTION[kind]} files only.`;
  return null;
}

/** Upload button with a hidden file input; rows also accept a file dropped on them. */
function useFilePicker(kind: FileKind, onFile: (file: File) => void) {
  const inputRef = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const [dragging, setDragging] = useState(false);
  const accept = (file: File | undefined) => {
    if (!file) return;
    const problem = checkFile(file, kind);
    if (problem) toast(problem, 'error');
    else onFile(file);
  };
  return {
    dragging,
    open: () => inputRef.current?.click(),
    input: (
      <input
        ref={inputRef}
        type="file"
        hidden
        accept={ACCEPT_ATTRIBUTE[kind]}
        onChange={(event) => {
          accept(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
    ),
    dropProps: {
      onDragOver: (event: DragEvent) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setDragging(true);
      },
      onDragLeave: () => setDragging(false),
      onDrop: (event: DragEvent) => {
        setDragging(false);
        // Several files go to the whole tab, which matches each one to a requirement.
        if ((event.dataTransfer.files?.length ?? 0) > 1) return;
        event.preventDefault();
        event.stopPropagation();
        accept(event.dataTransfer.files?.[0]);
      },
    },
  };
}

/** A stored file as one compact chip: its name opens the viewer; size and date underneath. */
function FileChip({ file, onView, actions }: { file: FileInfo; onView: () => void; actions?: ReactNode }) {
  return (
    <div className="file-chip">
      <FileText aria-hidden className="file-chip-icon" />
      <div className="file-chip-text">
        <button type="button" className="file-chip-name" onClick={onView} title={`View ${file.originalName}`}>
          {file.originalName}
        </button>
        <span className="file-chip-meta tabular" title={`Uploaded by ${file.uploadedBy}`}>
          {formatBytes(file.sizeBytes)} · {formatTimestampDate(file.uploadedAt)}
        </span>
      </div>
      {actions ? <div className="file-chip-actions">{actions}</div> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Requirements: one row per item, a column each for the scanned copy and the physical copy
// ---------------------------------------------------------------------------------------------------------------

interface RowProps {
  record: InternRecord;
  def: RequirementDefinition;
  state: RequirementState;
  onRecord: (record: InternRecord) => void;
  onView: (viewing: Viewing) => void;
}

function RequirementRow({ record, def, state, onRecord, onView }: RowProps) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const base = `/interns/${record.id}/requirements/${def.key}`;

  async function remove() {
    setBusy('remove');
    try {
      const result = await api<WithUndo<InternRecord>>(`${base}/file`, { method: 'DELETE' });
      onRecord(result);
      toast(`Scan of the ${def.label} removed.`, 'success', undoAction(result.undoId, toast, (undone) => undone.record && onRecord(undone.record)));
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  }

  async function patch(body: Record<string, unknown>, label: string) {
    setBusy(label);
    try {
      onRecord(await api<InternRecord>(base, { method: 'PATCH', body }));
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  }

  async function upload(file: File) {
    setBusy('upload');
    const form = new FormData();
    form.append('file', file);
    if (def.variants && state.variant) form.append('variant', state.variant);
    try {
      onRecord(await api<InternRecord>(`${base}/file`, { method: 'PUT', form }));
      toast(`Scanned copy of the ${def.label} saved.`);
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  }

  const picker = useFilePicker(def.accepts, (file) => void upload(file));
  const disabled = busy !== null;

  return (
    <tr className={`req-row is-${state.status}${picker.dragging ? ' is-dragging' : ''}`} {...picker.dropProps}>
      <th scope="row" className="req-name">
        <span className="req-title">{def.label}</span>
        {def.variants ? (
          <select
            aria-label={`Which ${def.label}`}
            className="select req-variant"
            value={state.variant ?? ''}
            disabled={disabled}
            onChange={(event) => void patch({ variant: event.target.value || null }, 'variant')}
          >
            <option value="">Type not set</option>
            {def.variants.map((variant) => (
              <option key={variant.value} value={variant.value}>
                {variant.label}
              </option>
            ))}
          </select>
        ) : (
          <span className="req-hint">{ACCEPT_DESCRIPTION[def.accepts]}</span>
        )}
      </th>
      <td className="req-scan" data-label="Scanned copy">
        <label className="check">
          <input
            type="checkbox"
            aria-label={`${def.label}: scanned copy received`}
            checked={state.submitted}
            disabled={disabled}
            onChange={(event) => void patch({ submitted: event.target.checked }, 'submitted')}
          />
          <span aria-hidden>Received</span>
        </label>
        {state.file ? (
          <FileChip
            file={state.file}
            onView={() => onView({ file: state.file!, title: def.label })}
            actions={
              <>
                <button type="button" className="icon-btn" aria-label={`Replace the ${def.label} scan`} title="Replace" onClick={picker.open} disabled={disabled}>
                  <Upload />
                </button>
                <button
                  type="button"
                  className="icon-btn is-danger"
                  aria-label={`Remove the ${def.label} scan`}
                  title="Remove"
                  onClick={() => void remove()}
                  disabled={disabled}
                >
                  <Trash2 />
                </button>
              </>
            }
          />
        ) : (
          <button type="button" className="btn btn-outline btn-small upload-btn" onClick={picker.open} disabled={disabled}>
            <Upload aria-hidden />
            {busy === 'upload' ? 'Uploading…' : def.accepts === 'scan' ? 'Upload scan' : 'Upload file'}
          </button>
        )}
        {picker.input}
      </td>
      <td className="req-physical" data-label="Physical copy">
        {def.needsOriginal ? (
          <label className="check" title="The signed paper copy is in the HR cabinet">
            <input
              type="checkbox"
              aria-label={`${def.label}: physical copy received`}
              checked={state.originalReceived}
              disabled={disabled}
              onChange={(event) => void patch({ originalReceived: event.target.checked }, 'original')}
            />
            <span aria-hidden>Received</span>
          </label>
        ) : (
          <span className="req-na">Not needed</span>
        )}
      </td>
      <td className="req-status" data-label="Status">
        <RequirementStatusText status={state.status} />
      </td>

    </tr>
  );
}

function RequirementsPanel({ record, onRecord, onView, onRemind }: Omit<RowProps, 'def' | 'state'> & { onRemind: () => void }) {
  const complete = record.requirements.filter((item) => item.status === 'complete').length;
  const allDone = complete === record.requirements.length;
  const [several, setSeveral] = useState<File[] | null>(null);
  const [dropping, setDropping] = useState(false);
  const severalRef = useRef<HTMLInputElement>(null);
  return (
    <section
      className={`panel req-panel${dropping ? ' is-dropping' : ''}`}
      aria-labelledby="requirements-heading"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={(event) => {
        setDropping(false);
        const files = [...(event.dataTransfer.files ?? [])];
        if (!files.length) return;
        event.preventDefault();
        setSeveral(files);
      }}
    >
      <div className="panel-head">
        <div>
          <h2 id="requirements-heading">Requirements</h2>
          <p className="panel-sub">Tick each copy as it comes in. Drop a file on a row to upload it.</p>
        </div>
        <div className="panel-head-actions">
          <span className={`status ${allDone ? 'is-success' : 'is-warning'} tabular`}>
            {allDone ? 'All complete' : `${complete} of ${record.requirements.length} complete`}
          </span>
          <button type="button" className="btn btn-outline btn-small" onClick={() => severalRef.current?.click()} title="Pick several scans; each is matched to a requirement by its name">
            <Files aria-hidden />
            Upload several
          </button>
          <input
            ref={severalRef}
            type="file"
            multiple
            hidden
            accept=".pdf,.jpg,.jpeg,.png,.doc,.docx"
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = '';
              if (files.length) setSeveral(files);
            }}
          />
          {allDone || record.archived ? null : (
            <button type="button" className="btn btn-outline btn-small" onClick={onRemind}>
              <MessageSquareText aria-hidden />
              Remind intern
            </button>
          )}
        </div>
      </div>
      <table className="req-table">
        <thead>
          <tr>
            <th scope="col">Requirement</th>
            <th scope="col">Scanned copy</th>
            <th scope="col">Physical copy</th>
            <th scope="col">
              Status
              <HelpTip label="What the statuses mean" align="end">
                <strong>Complete</strong>: the scanned copy is stored and, for signed documents, the physical copy is in the
                cabinet. <strong>Physical copy pending</strong>: the scan is here but the signed paper is not.{' '}
                <strong>Scanned copy pending</strong>: the paper is here but no scan is stored yet. <strong>Not submitted</strong>:
                nothing yet.
              </HelpTip>
            </th>
          </tr>
        </thead>
        {REQUIREMENT_GROUPS.map((group) => {
          const items = REQUIREMENTS.filter((def) => def.needsOriginal === group.needsOriginal);
          const groupDone = items.filter((def) => record.requirements.find((item) => item.key === def.key)!.status === 'complete').length;
          return (
            <tbody key={group.key}>
              <tr className="req-group">
                <th colSpan={4} scope="rowgroup">
                  <span className="req-group-title">{group.title}</span>
                  <span className="req-group-hint">{group.hint}</span>
                  <span className="req-group-count tabular">
                    {groupDone}/{items.length}
                  </span>
                </th>
              </tr>
              {items.map((def) => (
                <RequirementRow
                  key={def.key}
                  record={record}
                  def={def}
                  state={record.requirements.find((item) => item.key === def.key)!}
                  onRecord={onRecord}
                  onView={onView}
                />
              ))}
            </tbody>
          );
        })}
      </table>
      <p className="req-drop-hint">Tip: drop several files here at once. Each one is matched to a requirement by its name.</p>
      {several ? <MultiUploadDialog record={record} files={several} onRecord={onRecord} onClose={() => setSeveral(null)} /> : null}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Company-issued documents and certificates
// ---------------------------------------------------------------------------------------------------------------

function DocumentRow({
  record,
  doc,
  onRecord,
  onView,
}: {
  record: InternRecord;
  doc: IssuedDocument;
  onRecord: (record: InternRecord) => void;
  onView: (viewing: Viewing) => void;
}) {
  const toast = useToast();
  const { navigate } = useRouter();
  const meta = ISSUED_DOCUMENTS.find((item) => item.key === doc.key)!;
  const [busy, setBusy] = useState(false);
  const base = `/interns/${record.id}/documents/${doc.key}/file`;
  const isCoc = doc.key === 'coc';
  const draft = isCoc ? record.certificates.find((item) => item.kind === 'completion') : undefined;

  async function upload(file: File) {
    setBusy(true);
    const form = new FormData();
    form.append('file', file);
    try {
      onRecord(await api<InternRecord>(base, { method: 'PUT', form }));
      toast(`${meta.label} saved.`);
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  }
  const picker = useFilePicker('scan', (file) => void upload(file));

  async function remove() {
    setBusy(true);
    try {
      const result = await api<WithUndo<InternRecord>>(base, { method: 'DELETE' });
      onRecord(result);
      toast(`The ${meta.label} was removed.`, 'success', undoAction(result.undoId, toast, (undone) => undone.record && onRecord(undone.record)));
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`doc-row${picker.dragging ? ' is-dragging' : ''}`} {...picker.dropProps}>
      <div className="doc-main">
        <div className="doc-title">
          {isCoc ? <FileBadge aria-hidden /> : <Briefcase aria-hidden />}
          <h3>{meta.label}</h3>
          <span className={`status${doc.file ? ' is-success' : draft ? ' is-warning' : ''}`}>
            {doc.file ? (doc.source === 'generated' ? 'Issued' : 'Issued (signed copy)') : draft ? 'Draft' : 'Not issued yet'}
          </span>
        </div>
        {doc.file ? (
          <FileChip
            file={doc.file}
            onView={() => onView({ file: doc.file!, title: meta.label })}
            actions={
              <button type="button" className="icon-btn is-danger" aria-label={`Remove the ${meta.label}`} title="Remove" onClick={() => void remove()} disabled={busy}>
                <Trash2 />
              </button>
            }
          />
        ) : (
          <p className="doc-hint">{busy ? 'Uploading…' : meta.hint}</p>
        )}
      </div>
      <div className="doc-actions">
        {isCoc ? (
          <button
            type="button"
            className="btn btn-outline btn-small"
            onClick={() => void openCompletionCertificate(record.id, navigate).catch((error) => toast(errorMessage(error), 'error'))}
          >
            <Pencil aria-hidden />
            {draft ? 'Open in editor' : 'Prepare in editor'}
          </button>
        ) : null}
        <button type="button" className="btn btn-outline btn-small" onClick={picker.open} disabled={busy}>
          <Upload aria-hidden />
          {busy ? 'Uploading…' : isCoc ? 'Upload signed copy' : doc.file ? 'Replace' : 'Upload'}
        </button>
        {picker.input}
      </div>

    </div>
  );
}

function AwardRow({ award, onView }: { award: CertificateSummary; onView: (viewing: Viewing) => void }) {
  const { navigate } = useRouter();
  const info = certificateKindInfo(award.kind);
  const label = info.freeHand ? award.awardTitle || 'Custom certificate' : info.label;
  return (
    <div className="doc-row">
      <div className="doc-main">
        <div className="doc-title">
          <Award aria-hidden />
          <h3>{label}</h3>
          <span className="doc-period">{info.freeHand ? 'Custom' : award.awardPeriod}</span>
          <CertificateStatusText status={award.status} />
        </div>
        {award.file ? (
          <FileChip file={award.file} onView={() => onView({ file: award.file!, title: `${label}${info.freeHand ? '' : ` · ${award.awardPeriod}`}` })} />
        ) : (
          <p className="doc-hint">Last edited {formatTimestampDate(award.updatedAt)}. Save it to the record from the editor.</p>
        )}
      </div>
      <div className="doc-actions">
        <button type="button" className="btn btn-outline btn-small" onClick={() => navigate(`/certificates/${award.id}`)}>
          <Pencil aria-hidden />
          Open in editor
        </button>
      </div>
    </div>
  );
}

function DocumentsPanel({
  record,
  onRecord,
  onView,
}: {
  record: InternRecord;
  onRecord: (record: InternRecord) => void;
  onView: (viewing: Viewing) => void;
}) {
  const [newAward, setNewAward] = useState(false);
  const awards = record.certificates.filter((item) => item.kind !== 'completion');
  return (
    <section className="panel" aria-labelledby="documents-heading">
      <div className="panel-head">
        <div>
          <h2 id="documents-heading">Documents & certificates</h2>
          <p className="panel-sub">Issued by APG and kept with this record.</p>
        </div>
      </div>
      <div className="doc-group">
        <h3 className="doc-group-title">Issued by APG</h3>
        {record.documents.map((doc) => (
          <DocumentRow key={doc.key} record={record} doc={doc} onRecord={onRecord} onView={onView} />
        ))}
      </div>
      <div className="doc-group">
        <div className="doc-group-head">
          <h3 className="doc-group-title">Awards</h3>
          <button type="button" className="btn btn-text btn-small" onClick={() => setNewAward(true)} disabled={record.archived}>
            <Plus aria-hidden />
            New award
          </button>
        </div>
        {awards.length ? (
          awards.map((award) => <AwardRow key={award.id} award={award} onView={onView} />)
        ) : (
          <p className="doc-empty">No awards or custom certificates yet.</p>
        )}
      </div>
      {newAward ? <NewCertificateDialog internId={record.id} awardsOnly onClose={() => setNewAward(false)} /> : null}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------------------------------------------

function Item({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? 'wide' : undefined}>
      <dt>{label}</dt>
      <dd className={value ? undefined : 'is-empty'}>{value || 'Not given'}</dd>
    </div>
  );
}

function ProfileSection({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className="profile-section">
      <h3>
        {icon}
        {title}
      </h3>
      <dl className="profile-list">{children}</dl>
    </section>
  );
}

/** The intern's school coordinator from the school directory, or a button to add the school to it. */
function SchoolCoordinator({ record, onChanged }: { record: InternRecord; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const school = record.school;
  if (!record.profile.school.trim()) return null;
  const hasContact = school && (school.coordinator || school.email || school.phone || school.address);
  return (
    <div className="wide school-coordinator">
      <dt>
        OJT coordinator
        <button type="button" className="btn btn-text btn-small" onClick={() => setEditing(true)}>
          {school ? (hasContact ? 'Edit' : 'Add details') : 'Add to directory'}
        </button>
      </dt>
      <dd>
        {hasContact ? <SchoolContactLines school={school} /> : <span className="is-empty">{school ? 'No details yet' : 'Not in the school directory'}</span>}
      </dd>
      {editing ? (
        <SchoolDialog
          school={school ?? undefined}
          defaultName={record.profile.school.trim()}
          onSaved={() => {
            setEditing(false);
            onChanged();
          }}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </div>
  );
}

function ProfilePanel({ record, onChanged }: { record: InternRecord; onChanged: () => void }) {
  const p = record.profile;
  return (
    <section className="panel profile-panel" aria-labelledby="profile-heading">
      <div className="panel-head">
        <h2 id="profile-heading">Profile</h2>
      </div>
      <ProfileSection icon={<UserRound aria-hidden />} title="Personal">
        <Item label="Full name" value={[p.firstName, p.middleName, p.lastName, p.suffix].filter(Boolean).join(' ')} wide />
        <Item label="Email" value={p.email} wide />
        <Item label="Mobile" value={p.phone} />
        <Item label="Emergency contact" value={[p.emergencyContactName, p.emergencyContactPhone].filter(Boolean).join(' · ')} />
        <Item label="Address" value={p.address} wide />
      </ProfileSection>
      <ProfileSection icon={<GraduationCap aria-hidden />} title="School">
        <Item label="School" value={p.school} wide />
        <Item label="Course or program" value={p.course} wide />
        <SchoolCoordinator record={record} onChanged={onChanged} />
      </ProfileSection>
      <ProfileSection icon={<Briefcase aria-hidden />} title="Internship at APG">
        <Item label="Employee ID" value={p.employeeId} />
        <Item label="Department" value={p.department} />
        <Item label="Supervisor" value={p.supervisor} />
        <Item label="Start date" value={formatDateLong(p.startDate)} />
        <Item label="End date" value={formatDateLong(p.endDate)} />
        <Item label="Required hours" value={p.requiredHours ? formatHours(p.requiredHours) : ''} />
        <Item label="Pronouns on certificates" value={p.gender === 'male' ? 'He / his' : p.gender === 'female' ? 'She / her' : ''} />
      </ProfileSection>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------------------------------

export function InternRecordPage({ internId }: { internId: number }) {
  const { navigate } = useRouter();
  const { result, reload, setData } = useLoad((signal) => api<InternRecord>(`/interns/${internId}`, { signal }), [internId], `intern-${internId}`);
  const [dialog, setDialog] = useState<'edit' | 'link' | 'history' | null>(null);
  const [viewing, setViewing] = useState<Viewing>(null);
  const [tab, setTab] = useQueryState(TAB_DEFAULTS);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { user } = useSession();
  const toast = useToast();

  // Archiving is easy to reverse, so it happens at once with Undo in the message.
  async function toggleArchive(record: InternRecord) {
    const archive = !record.archived;
    try {
      setData(await api<InternRecord>(`/interns/${record.id}`, { method: 'PATCH', body: { archived: archive } }));
      toast(archive ? `${record.fullName} moved to the archive.` : 'Record restored.', 'success', {
        action: {
          label: 'Undo',
          onClick: async () => {
            try {
              setData(await api<InternRecord>(`/interns/${record.id}`, { method: 'PATCH', body: { archived: !archive } }));
            } catch (error) {
              toast(errorMessage(error), 'error');
            }
          },
        },
      });
    } catch (error) {
      toast(errorMessage(error), 'error');
    }
  }

  if (result.state !== 'ready') {
    return (
      <Shell title={result.state === 'loading' ? 'Loading…' : 'Intern record'}>
        {result.state === 'failed' ? <LoadFailed error={result.error} onRetry={reload} /> : <div className="load-pending" />}
      </Shell>
    );
  }

  const record = result.data;
  const p = record.profile;
  const linkActive = record.link && !record.link.revoked && !record.link.expired;
  const complete = record.requirements.filter((item) => item.status === 'complete').length;
  const physicalDefs = REQUIREMENTS.filter((def) => def.needsOriginal);
  const physicalIn = physicalDefs.filter((def) => record.requirements.find((item) => item.key === def.key)!.originalReceived).length;
  const scansIn = record.requirements.filter((item) => item.submitted && item.file).length;
  const documentCount = record.documents.filter((doc) => doc.file).length + record.certificates.filter((item) => item.kind !== 'completion').length;
  const hours = hoursProgress(p);
  const currentTab: RecordTab = tab.tab === 'documents' || tab.tab === 'hours' ? tab.tab : 'requirements';

  return (
    <Shell
      back={{ fallback: '/', label: 'Back' }}
      kicker={record.archived ? 'Intern record · archived' : 'Intern record'}
      title={record.fullName}
      description={[p.course, p.school].filter(Boolean).join(' · ') || 'School and course not set yet'}
      toolbar={
        <>
          <button type="button" className="btn btn-outline" onClick={() => setDialog('link')}>
            <Link2 aria-hidden />
            Intern link
          </button>
          <MoreMenu
            items={[
              { label: 'History', icon: <History aria-hidden />, hint: 'Who changed what', onSelect: () => setDialog('history') },
              {
                label: 'Print sheet',
                icon: <Printer aria-hidden />,
                hint: 'One page for the paper folder',
                onSelect: () => window.open(`/interns/${record.id}/print`, '_blank', 'noopener'),
              },
              {
                label: record.archived ? 'Restore from archive' : 'Archive',
                icon: <Archive aria-hidden />,
                hint: record.archived ? 'Back on the list of current interns' : 'Hide from the list; nothing is deleted',
                onSelect: () => void toggleArchive(record),
              },
              ...(user.role === 'admin'
                ? [{ label: 'Delete record', icon: <Trash2 aria-hidden />, danger: true, onSelect: () => setConfirmDelete(true) }]
                : []),
            ]}
          />
          <button type="button" className="btn btn-primary" onClick={() => setDialog('edit')}>
            <Pencil aria-hidden />
            Edit profile
          </button>
        </>
      }
    >
      <div className="stat-row is-three">
        <StatTile
          icon={<ClipboardCheck aria-hidden />}
          label="Requirements"
          value={`${complete} of ${record.requirements.length} complete`}
          tone={complete === record.requirements.length ? 'success' : 'warning'}
          sub={`Scans ${scansIn} of ${record.requirements.length} · Paper copies ${physicalIn} of ${physicalDefs.length}`}
          progress={{ value: complete, max: record.requirements.length }}
          active={currentTab === 'requirements'}
          onClick={() => setTab({ tab: 'requirements' })}
        />
        <StatTile
          icon={<Timer aria-hidden />}
          label="OJT hours"
          value={`${formatHoursCompact(p.completedHours)} / ${p.requiredHours ? formatHoursCompact(p.requiredHours) : '—'}`}
          sub={
            p.requiredHours
              ? hours.done
                ? 'Required hours complete'
                : `${formatHoursMinutes(hours.remaining)} to go · ${hours.percent?.toFixed(1)}%`
              : 'Required hours not set'
          }
          progress={{ value: p.completedHours, max: p.requiredHours }}
          active={currentTab === 'hours'}
          onClick={() => setTab({ tab: 'hours' })}
        />
        <StatTile
          icon={<CalendarRange aria-hidden />}
          label="Internship"
          value={<InternshipStatusText status={record.internshipStatus} />}
          sub={
            p.startDate
              ? `${formatDateShort(p.startDate)} – ${p.endDate ? formatDateShort(p.endDate) : 'no end date'}`
              : INTERNSHIP_STATUS_LABEL[record.internshipStatus]
          }
        />
      </div>

      <div className="record-grid">
        <ProfilePanel record={record} onChanged={reload} />
        <div className="record-main">
          <Segmented
            className="record-tabs"
            label="Record sections"
            value={currentTab}
            onChange={(value) => setTab({ tab: value })}
            options={[
              { value: 'requirements', label: 'Requirements' },
              { value: 'hours', label: 'OJT hours' },
              { value: 'documents', label: `Documents & certificates${documentCount ? ` · ${documentCount}` : ''}` },
            ]}
          />
          {currentTab === 'documents' ? (
            <DocumentsPanel record={record} onRecord={setData} onView={setViewing} />
          ) : currentTab === 'hours' ? (
            <HoursPanel record={record} onRecord={setData} />
          ) : (
            <RequirementsPanel record={record} onRecord={setData} onView={setViewing} onRemind={() => setDialog('link')} />
          )}
        </div>
      </div>

      {dialog === 'edit' ? (
        <ProfileDialog
          record={record}
          onClose={() => setDialog(null)}
          onSaved={(saved) => {
            setData(saved);
            setDialog(null);
          }}
        />
      ) : null}
      {dialog === 'link' ? <LinkDialog record={record} onRecord={setData} onClose={() => setDialog(null)} /> : null}
      {dialog === 'history' ? <HistoryDialog record={record} onClose={() => setDialog(null)} /> : null}
      {viewing ? <FileViewer file={viewing.file} title={viewing.title} onClose={() => setViewing(null)} /> : null}
      {confirmDelete ? (
        <ConfirmDialog
          title="Delete this intern record?"
          message={
            <p className="field-hint" style={{ color: 'var(--muted)' }}>
              {record.fullName}'s profile, every uploaded scan and the issued documents are deleted for good. This cannot be
              undone. To keep the record but hide it from the list, choose Archive instead.
            </p>
          }
          confirmLabel="Delete record and files"
          onConfirm={async () => {
            await api(`/interns/${record.id}`, { method: 'DELETE' });
            toast(`${record.fullName}'s record was deleted.`);
            navigate('/', { replace: true });
          }}
          onClose={() => setConfirmDelete(false)}
        />
      ) : null}
    </Shell>
  );
}
