import {
  Archive,
  Award,
  Ban,
  Briefcase,
  CalendarX,
  Eye,
  FileBadge,
  FileText,
  FileUser,
  Files,
  GraduationCap,
  Handshake,
  HeartPulse,
  History,
  IdCard,
  Link2,
  Mail,
  MapPin,
  Pencil,
  Phone,
  PhoneCall,
  Printer,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Timer,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { type DragEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import {
  ACCEPT_ATTRIBUTE,
  ACCEPT_DESCRIPTION,
  type FileInfo,
  type FileKind,
  type InternCertificate,
  type InternRecord,
  ISSUED_DOCUMENTS,
  type IssuedDocument,
  MAX_UPLOAD_BYTES,
  REQUIREMENTS,
  REQUIREMENT_STATUS_LABEL,
  type RequirementDefinition,
  type RequirementState,
  type WithUndo,
  formatBytes,
  formatDateShort,
  formatHoursCompact,
  hoursProgress,
  requirementDone,
  todayIso,
} from '@apg/shared';
import logo from '../assets/logo-phoenix.png';
import { api, errorMessage } from '../api.ts';
import { ApgIdCard } from '../components/ApgIdCard.tsx';
import { ConfirmDialog, useConfirm } from '../components/Dialog.tsx';
import { FileViewer } from '../components/FileViewer.tsx';
import { MoreMenu } from '../components/MoreMenu.tsx';
import { HelpTip } from '../components/HelpTip.tsx';
import { TipButton } from '../components/TipButton.tsx';
import {
  CertificateStatusText,
  LoadFailed,
  Segmented,
  Shell,
  formatTimestampDate,
  useLoad,
} from '../components/ui.tsx';
import { useQueryState, useRouter } from '../router.tsx';
import { useSession } from '../session.tsx';
import { useToast } from '../toasts.tsx';
import { undoAction } from '../undo.ts';
import { HoursPanel } from './HoursPanel.tsx';
import { RECORD_CHANGED_EVENT } from '../components/ProfileProposals.tsx';
import { MultiUploadDialog } from './MultiUploadDialog.tsx';
import { appUrl } from '../apps.ts';
import { ProfileDialog } from './ProfileDialog.tsx';
import { HistoryDialog, LinkDialog } from './RecordDialogs.tsx';
import { SuspendDialog, SuspensionNotices } from './Suspensions.tsx';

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

/** A stored file as one eye icon: hover for its name, size and date; press to preview it. */
function FilePreview({ file, onView, align }: { file: FileInfo; onView: () => void; align?: 'center' | 'end' }) {
  return (
    <TipButton
      className="file-eye"
      align={align}
      tip={`Preview ${file.originalName}\n${formatBytes(file.sizeBytes)} · uploaded ${formatTimestampDate(file.uploadedAt)}`}
      onClick={onView}
    >
      <Eye aria-hidden />
    </TipButton>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Requirements: one card per item, with a slot each for the scanned copy and the physical copy
// ---------------------------------------------------------------------------------------------------------------

const REQUIREMENT_ICONS: Record<string, ReactNode> = {
  medical_certificate: <HeartPulse />,
  clearance: <ShieldCheck />,
  mou: <Handshake />,
  endorsement_letter: <Mail />,
  resume: <FileUser />,
};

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
  const [confirmElement, confirm] = useConfirm();
  const base = `/interns/${record.id}/requirements/${def.key}`;

  async function remove() {
    const yes = await confirm({
      title: `Remove the scanned copy of the ${def.label}?`,
      message: <p style={{ color: 'var(--muted)' }}>It goes to the trash. Undo in the message that follows puts it back for 30 minutes; after that it is deleted for good.</p>,
      confirmLabel: 'Remove scanned copy',
    });
    if (!yes) return;
    setBusy('remove');
    try {
      const result = await api<WithUndo<InternRecord>>(`${base}/file`, { method: 'DELETE' });
      onRecord(result);
      toast(`Scanned copy of the ${def.label} removed.`, 'success', undoAction(result.undoId, toast, (undone) => undone.record && onRecord(undone.record)));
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
      const result = await api<WithUndo<InternRecord>>(`${base}/file`, { method: 'PUT', form });
      onRecord(result);
      // A file it replaced waits in the trash for a while, so the message offers to put it back.
      toast(
        result.undoId ? `Scanned copy of the ${def.label} replaced.` : `Scanned copy of the ${def.label} saved.`,
        'success',
        undoAction(result.undoId, toast, (undone) => undone.record && onRecord(undone.record)),
      );
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  }

  const picker = useFilePicker(def.accepts, (file) => void upload(file));
  const disabled = busy !== null;

  const kinds = ACCEPT_DESCRIPTION[def.accepts];
  const titleId = `req-${def.key}`;
  // An earlier batch handed in physical copies only: no scanned copy slot, unless one was uploaded anyway.
  const scanSlot = record.scansNeeded || Boolean(state.file);
  const nothingIn = !state.file && !state.submitted && !state.originalReceived;
  if (state.notNeeded) {
    return (
      <article className="req-card is-not_needed" aria-labelledby={titleId}>
        <div className="req-card-head">
          <span className="req-card-icon" aria-hidden>
            {REQUIREMENT_ICONS[def.key] ?? <FileText />}
          </span>
          <div className="req-card-title">
            <h3 id={titleId}>{def.label}</h3>
            <span className="req-card-status">{REQUIREMENT_STATUS_LABEL.not_needed}</span>
          </div>
        </div>
        <p className="req-card-na">
          Not needed for this intern.{' '}
          <button type="button" className="link-button" disabled={disabled} onClick={() => void patch({ notNeeded: false }, 'needed')}>
            It is needed after all
          </button>
        </p>
      </article>
    );
  }
  return (
    <article className={`req-card is-${state.status}${picker.dragging ? ' is-dragging' : ''}`} aria-labelledby={titleId} {...picker.dropProps}>
      {confirmElement}
      <div className="req-card-head">
        <span className="req-card-icon" aria-hidden>
          {REQUIREMENT_ICONS[def.key] ?? <FileText />}
        </span>
        <div className="req-card-title">
          <h3 id={titleId}>{def.label}</h3>
          {/* The status, with NBI / Police on the same line for the clearance (no row of its own). */}
          <span className="req-card-status-row">
            <span className="req-card-status">
              {/* A ticked Scanned copy box with no file stored would read as a contradiction next to "Scanned copy pending". */}
              {state.status === 'needs_scan' && state.submitted && !state.file ? 'Scanned copy ticked, not uploaded yet' : REQUIREMENT_STATUS_LABEL[state.status]}
            </span>
            {def.variants ? (
              <span className="variant-pick" role="radiogroup" aria-label={`Which ${def.label}`}>
                {def.variants.map((variant) => (
                  <button
                    key={variant.value}
                    type="button"
                    role="radio"
                    aria-checked={state.variant === variant.value}
                    className={state.variant === variant.value ? 'is-on' : undefined}
                    disabled={disabled}
                    title={state.variant === variant.value ? 'Press again to clear' : `Mark it as ${variant.label}`}
                    aria-label={variant.label}
                    onClick={() => void patch({ variant: state.variant === variant.value ? null : variant.value }, 'variant')}
                  >
                    {/* "NBI Clearance" fits the card as "NBI". */}
                    {variant.label.replace(/ Clearance$/, '')}
                  </button>
                ))}
              </span>
            ) : null}
          </span>
          {state.later ? <span className="req-card-later">Intern will send it later</span> : null}
        </div>
        {nothingIn ? (
          <span className="req-card-tools row-more">
            <TipButton align="end" tip="Not needed for this intern" onClick={() => void patch({ notNeeded: true }, 'notNeeded')} disabled={disabled}>
              <Ban aria-hidden />
            </TipButton>
          </span>
        ) : null}
        {state.file ? (
          <span className="req-card-tools row-more">
            <TipButton align="end" tip={`Replace the scanned copy (${kinds})`} onClick={picker.open} disabled={disabled}>
              <Upload aria-hidden />
            </TipButton>
            <TipButton align="end" tip="Remove the scanned copy" className="is-danger" onClick={() => void remove()} disabled={disabled}>
              <Trash2 aria-hidden />
            </TipButton>
          </span>
        ) : null}
      </div>

      <div className={`req-card-copies${scanSlot ? '' : ' is-single'}`}>
        {scanSlot ? (
        <div className={`copy-slot${state.submitted ? ' is-in' : ''}`}>
          {/* A tick box on every card, so they all look the same. For a batch from before scanned copies started, the
              line shows only when a scan was sent anyway (uploading ticks it); it does not count toward complete. */}
          <label
            className="check"
            title={record.scansNeeded ? 'Tick when the scanned copy is in' : 'Tick when the scanned copy is in (not required for this batch: only the physical copy counts)'}
          >
            <input
              type="checkbox"
              aria-label={`${def.label}: scanned copy received${record.scansNeeded ? '' : ' (not required for this batch)'}`}
              checked={state.submitted}
              disabled={disabled}
              onChange={(event) => void patch({ submitted: event.target.checked }, 'submitted')}
            />
            <span aria-hidden>Scanned copy</span>
          </label>
          {state.file ? (
            <FilePreview file={state.file} onView={() => onView({ file: state.file!, title: def.label })} />
          ) : (
            <TipButton
              className="req-upload"
              tip={busy === 'upload' ? 'Uploading…' : `Upload the ${def.accepts === 'scan' ? 'scanned copy' : 'file'} (${kinds}), or drop it on this card`}
              onClick={picker.open}
              disabled={disabled}
            >
              <Upload aria-hidden />
            </TipButton>
          )}
        </div>
        ) : null}
        {def.needsOriginal ? (
          <div className={`copy-slot${state.originalReceived ? ' is-in' : ''}`}>
            <label className="check" title="Tick when the physical copy (the signed original) is in the HR cabinet">
              <input
                type="checkbox"
                aria-label={`${def.label}: physical copy received`}
                checked={state.originalReceived}
                disabled={disabled}
                onChange={(event) => void patch({ originalReceived: event.target.checked }, 'original')}
              />
              <span aria-hidden>Physical copy</span>
            </label>
            {state.originalReceived ? (
              <input
                type="date"
                className="copy-date"
                required
                value={state.receivedOn ?? ''}
                max={todayIso()}
                disabled={disabled}
                aria-label={`${def.label}: day the physical copy came in`}
                title="The day the physical copy came in"
                onChange={(event) => event.target.value && void patch({ receivedOn: event.target.value }, 'receivedOn')}
              />
            ) : null}
          </div>
        ) : (
          <div className="copy-slot is-na" title="This item needs no physical copy">
            No physical copy
          </div>
        )}
      </div>
      {picker.input}
    </article>
  );
}

function RequirementsPanel({ record, onRecord, onView }: Omit<RowProps, 'def' | 'state'>) {
  const [several, setSeveral] = useState<File[] | null>(null);
  const [dropping, setDropping] = useState(false);
  const severalRef = useRef<HTMLInputElement>(null);
  const stateOf = (key: string) => record.requirements.find((item) => item.key === key)!;
  const complete = record.requirements.filter((item) => requirementDone(item.status)).length;
  const scansMissing = record.scansNeeded ? record.requirements.filter((item) => !item.file && !item.notNeeded).length : 0;
  const paperMissing = REQUIREMENTS.filter((def) => def.needsOriginal && !stateOf(def.key).originalReceived && !stateOf(def.key).notNeeded).length;
  const left = [
    scansMissing ? `${scansMissing} scanned ${scansMissing === 1 ? 'copy' : 'copies'} to upload` : '',
    paperMissing ? `${paperMissing} physical ${paperMissing === 1 ? 'copy' : 'copies'} to collect` : '',
  ].filter(Boolean);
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
      <div className="req-summary">
        <div className="req-progress" role="img" aria-label={`${complete} of ${record.requirements.length} requirements complete`}>
          {REQUIREMENTS.map((def) => (
            <span key={def.key} className={`is-${stateOf(def.key).status}`} title={`${def.shortLabel}: ${REQUIREMENT_STATUS_LABEL[stateOf(def.key).status]}`} />
          ))}
        </div>
        <h2 id="requirements-heading" className="req-summary-text">
          <strong className="tabular">
            {complete} of {record.requirements.length}
          </strong>{' '}
          complete
          {left.length ? <span> · {left.join(' · ')}</span> : null}
          {record.scansNeeded ? null : <span> · physical copies only</span>}
        </h2>
        {record.scansNeeded ? (
          <HelpTip label="How the checklist works" align="end">
            Tick <strong>Scanned copy</strong> when the file is in and <strong>Physical copy</strong> when the signed original is
            in the HR cabinet. Hover the eye to see the file's name; press it to preview the file.
            <br />
            <br />
            Drop a file on a card to upload it there, or drop several anywhere on the checklist: each is matched to a
            requirement by its name.
          </HelpTip>
        ) : (
          <HelpTip label="How the checklist works" align="end">
            Batch {record.profile.batch} handed in physical copies only, before scanned copies started, so an item is complete
            once <strong>Physical copy</strong> is ticked. The first batch asked for scanned copies is set in Settings.
          </HelpTip>
        )}
      </div>

      <div className="req-grid">
        {REQUIREMENTS.map((def) => (
          <RequirementRow key={def.key} record={record} def={def} state={stateOf(def.key)} onRecord={onRecord} onView={onView} />
        ))}
        {record.scansNeeded ? (
        <button type="button" className="req-drop" onClick={() => severalRef.current?.click()}>
          <Files aria-hidden />
          <strong>Upload several</strong>
          <span>Drop files here or click to choose. Each is matched by its name.</span>
        </button>
        ) : null}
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
      </div>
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
  inCertify,
}: {
  record: InternRecord;
  doc: IssuedDocument;
  onRecord: (record: InternRecord) => void;
  onView: (viewing: Viewing) => void;
  /** The Certificate of Completion in Certify, when one was started there. */
  inCertify?: InternCertificate;
}) {
  const toast = useToast();
  const meta = ISSUED_DOCUMENTS.find((item) => item.key === doc.key)!;
  const [busy, setBusy] = useState(false);
  const [confirmElement, confirm] = useConfirm();
  const base = `/interns/${record.id}/documents/${doc.key}/file`;
  const isCoc = doc.key === 'coc';

  async function upload(file: File) {
    setBusy(true);
    const form = new FormData();
    form.append('file', file);
    try {
      const result = await api<WithUndo<InternRecord>>(base, { method: 'PUT', form });
      onRecord(result);
      toast(result.undoId ? `${meta.label} replaced.` : `${meta.label} saved.`, 'success', undoAction(result.undoId, toast, (undone) => undone.record && onRecord(undone.record)));
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  }
  const picker = useFilePicker('scan', (file) => void upload(file));

  async function outside(issuedOn: string | null, clear = false) {
    if (clear) {
      const yes = await confirm({
        title: 'Clear "Already given"?',
        message: <p style={{ color: 'var(--muted)' }}>The record will no longer say the Certificate of Completion was given before the system. Choose this only if it was not given after all.</p>,
        confirmLabel: 'Clear it',
      });
      if (!yes) return;
    }
    setBusy(true);
    try {
      onRecord(
        await api<InternRecord>(`/interns/${record.id}/documents/coc/outside`, clear ? { method: 'DELETE' } : { method: 'PUT', body: { issuedOn } }),
      );
      if (clear) toast('Cleared.');
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  }
  const given = isCoc && doc.source === 'outside';

  async function remove() {
    const yes = await confirm({
      title: `Remove the ${meta.label}?`,
      message: <p style={{ color: 'var(--muted)' }}>It goes to the trash. Undo in the message that follows puts it back for 30 minutes; after that it is deleted for good.</p>,
      confirmLabel: `Remove ${meta.label}`,
    });
    if (!yes) return;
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
      {confirmElement}
      <div className="doc-main">
        <div className="doc-title">
          {isCoc ? <FileBadge aria-hidden /> : <Briefcase aria-hidden />}
          <h3>{meta.label}</h3>
          <span className={`status${doc.file || given ? ' is-success' : inCertify ? ' is-warning' : ''}`}>
            {doc.file ? (doc.source === 'generated' ? 'Issued' : 'Issued (signed copy)') : given ? 'Given outside the system' : inCertify ? 'Draft in Certify' : 'Not issued yet'}
          </span>
        </div>
        {given ? (
          <p className="doc-hint doc-given">
            Given before APG Onboard, so there is no PDF here. Given on
            <input
              type="date"
              className="copy-date"
              required
              value={doc.issuedOn ?? ''}
              max={todayIso()}
              disabled={busy}
              aria-label="Day the Certificate of Completion was given"
              onChange={(event) => void outside(event.target.value || null)}
            />
          </p>
        ) : doc.file ? null : (
          <p className="doc-hint">
            {busy
              ? 'Uploading…'
              : isCoc && record.reviews.asked && !record.reviews.cleared
                ? `Waits for the Google reviews on OJT details (${record.reviews.done} of ${record.reviews.total} checked).`
                : meta.hint}
          </p>
        )}
      </div>
      <div className="doc-actions">
        {isCoc ? (
          // Certificates are made in APG Certify; the issued PDF comes back to this slot by itself.
          <a className="btn btn-outline btn-small" href={appUrl('certify', `/interns/${record.id}/completion`)} title="Prepare or open it in APG Certify">
            <Award aria-hidden />
            Open in Certify
          </a>
        ) : null}
        {doc.file || given ? null : (
          <button type="button" className="btn btn-outline btn-small" onClick={picker.open} disabled={busy}>
            <Upload aria-hidden />
            {busy ? 'Uploading…' : isCoc ? 'Upload signed copy' : 'Upload'}
          </button>
        )}
        {isCoc && !doc.file && !given ? (
          <button type="button" className="btn btn-text btn-small" onClick={() => void outside(null)} disabled={busy} title="Given before APG Onboard, so there is no PDF here">
            Already given
          </button>
        ) : null}
        {given ? (
          <span className="doc-icons">
            <span className="row-more">
              <TipButton align="end" tip="Clear: it was not given after all" className="is-danger" onClick={() => void outside(null, true)} disabled={busy}>
                <Trash2 aria-hidden />
              </TipButton>
            </span>
          </span>
        ) : null}
        {/* The eye sits at the row's right edge, in line with the buttons on the other rows; replace and remove take no
            room until the row is hovered or focused, and then appear just left of the eye. */}
        <span className="doc-icons">
          {doc.file ? (
            <>
              <span className="row-more">
                <TipButton align="end" tip={busy ? 'Uploading…' : isCoc ? 'Upload a signed copy instead' : `Replace the ${meta.label}`} onClick={picker.open} disabled={busy}>
                  <Upload aria-hidden />
                </TipButton>
                <TipButton align="end" tip={`Remove the ${meta.label}`} className="is-danger" onClick={() => void remove()} disabled={busy}>
                  <Trash2 aria-hidden />
                </TipButton>
              </span>
              <FilePreview align="end" file={doc.file} onView={() => onView({ file: doc.file!, title: meta.label })} />
            </>
          ) : null}
        </span>
        {picker.input}
      </div>
    </div>
  );
}

/** Awards and custom certificates the intern received (their own, or as a member of a group), read from APG Certify. */
function ReceivedCertificates({ list }: { list: ReturnType<typeof useLoad<InternCertificate[]>> }) {
  const others = list.result.state === 'ready' ? list.result.data.filter((item) => item.kind !== 'completion') : [];
  return (
    <div className="doc-group">
      <div className="doc-group-head">
        <h3 className="doc-group-title">Awards and other certificates</h3>
        <a className="btn btn-text btn-small" href={appUrl('certify', '/')}>
          <Award aria-hidden />
          Make one in Certify
        </a>
      </div>
      {list.result.state === 'failed' ? <LoadFailed error={list.result.error} onRetry={list.reload} /> : null}
      {list.result.state === 'ready' && others.length === 0 ? <p className="doc-empty">None yet.</p> : null}
      {list.result.state === 'ready'
        ? others.map((item) => (
            <div key={item.id} className="doc-row">
              <div className="doc-main">
                <div className="doc-title">
                  {item.group ? <Users aria-hidden /> : <Award aria-hidden />}
                  <h3>{item.title}</h3>
                  <CertificateStatusText status={item.status} />
                </div>
                <p className="doc-hint">{item.group ? `As a member of ${item.group}` : `Last changed ${formatTimestampDate(item.updatedAt)}`}</p>
              </div>
              <div className="doc-actions">
                <a className="btn btn-outline btn-small" href={appUrl('certify', `/certificates/${item.id}`)}>
                  Open in Certify
                </a>
              </div>
            </div>
          ))
        : null}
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
  const certificates = useLoad((signal) => api<InternCertificate[]>(`/interns/${record.id}/certificates`, { signal }), [record.id]);
  const completion = certificates.result.state === 'ready' ? certificates.result.data.find((item) => item.kind === 'completion') : undefined;
  return (
    <section className="panel" aria-labelledby="documents-heading">
      <h2 id="documents-heading" className="visually-hidden">
        Documents
      </h2>
      <div className="doc-group">
        <h3 className="doc-group-title">Issued by APG</h3>
        {record.documents.map((doc) => (
          <DocumentRow key={doc.key} record={record} doc={doc} onRecord={onRecord} onView={onView} inCertify={doc.key === 'coc' ? completion : undefined} />
        ))}
      </div>
      <ReceivedCertificates list={certificates} />
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------------------------------------------

/** At the top right, before Intern link: hours rendered of the hours required, with a thin bar. Opens OJT details. */
function TitleHours({ record, onOpen }: { record: InternRecord; onOpen: () => void }) {
  const p = record.profile;
  const hours = hoursProgress({ ...p, hoursAsOf: record.hoursAsOf });
  const required = p.requiredHours ? formatHoursCompact(p.requiredHours) : null;
  return (
    <button
      type="button"
      className={`title-hours${hours.done ? ' is-done' : ''}`}
      onClick={onOpen}
      title={`OJT hours rendered of the hours required${hours.hoursAsOf ? `, as of ${formatDateShort(hours.hoursAsOf)}` : ''}. Open OJT details`}
      aria-label={`OJT hours: ${formatHoursCompact(hours.rendered)}${required ? ` of ${required}` : ''}. Open OJT details`}
    >
      <Timer aria-hidden />
      <span className="tabular">
        {formatHoursCompact(hours.rendered)}
        <span className="title-hours-of"> / {required ?? '—'}</span>
      </span>
      <span className="title-hours-bar" aria-hidden>
        <span style={{ width: `${hours.percent ?? 0}%` }} />
      </span>
    </button>
  );
}

/** Under the intern's name: school and course. */
function schoolLine(record: InternRecord): ReactNode {
  const school = record.profile.school.trim();
  const course = record.profile.course.trim();
  return (
    <span className="title-school">
      <GraduationCap aria-hidden />
      {school || course ? (
        <>
          {school ? <span>{school}</span> : null}
          {school && course ? (
            <span className="title-school-dot" aria-hidden>
              ·
            </span>
          ) : null}
          {course ? <span>{course}</span> : null}
        </>
      ) : (
        <span className="is-empty">School not set</span>
      )}
    </span>
  );
}

const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;
const dash = <span className="is-empty">—</span>;

function BackRow({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <li>
      <span className="id-back-icon" aria-hidden>
        {icon}
      </span>
      <span className="id-back-text">
        <span className="id-back-label">{label}</span>
        <span className="id-back-value">{children}</span>
      </span>
    </li>
  );
}

/**
 * The intern's APG ID. The front is the picture of the printed card (from the attendance system), or a drawn one
 * until there is a picture; clicking it turns the card over to the back, which holds the contact details in the
 * style of the printed card's back.
 */
function IdFlip({ record }: { record: InternRecord }) {
  const p = record.profile;
  const [flipped, setFlipped] = useState(false);
  const [pictureFailed, setPictureFailed] = useState(false);
  useEffect(() => setPictureFailed(false), [record.idCard?.id]);
  const frontRef = useRef<HTMLButtonElement>(null);
  const backRef = useRef<HTMLDivElement>(null);
  const turnedByUser = useRef(false);

  // Only the face that shows can be reached with the keyboard; after turning it, focus follows to that face.
  useEffect(() => {
    frontRef.current?.toggleAttribute('inert', flipped);
    backRef.current?.toggleAttribute('inert', !flipped);
    if (!turnedByUser.current) return;
    (flipped ? backRef.current?.querySelector<HTMLElement>('.id-turn') : frontRef.current)?.focus({ preventScroll: true });
  }, [flipped]);

  const turn = (next: boolean) => {
    turnedByUser.current = true;
    setFlipped(next);
  };

  const name = [p.firstName, p.lastName, p.suffix].map((part) => part.trim()).filter(Boolean).join(' ');
  const emergency = [p.emergencyContactName, p.emergencyContactPhone].map((part) => part.trim()).filter(Boolean).join(' · ');

  return (
    <div className={`id-flip${flipped ? ' is-flipped' : ''}${record.archived ? ' is-archived' : ''}`}>
      <div className="id-flip-inner">
        <button
          ref={frontRef}
          type="button"
          className="id-face id-front"
          onClick={() => turn(true)}
          aria-label={`${name}'s ID. Turn it over to see the contact details.`}
          title="Turn the ID over for the contact details"
        >
          {/* The picture of the printed ID; if it cannot be opened (its file is missing), the drawn ID instead. */}
          {record.idCard && !pictureFailed ? (
            <img src={`/api/files/${record.idCard.id}`} alt="" draggable={false} onError={() => setPictureFailed(true)} />
          ) : (
            <ApgIdCard profile={p} />
          )}
          {record.archived ? <span className="apg-id-stamp">Archived</span> : null}
          <span className="id-turn-badge" aria-hidden>
            <RefreshCw />
          </span>
        </button>

        <div
          ref={backRef}
          className="id-face id-back"
          onClick={(event) => {
            if (!(event.target as HTMLElement).closest('a, button')) turn(false);
          }}
        >
          <svg className="id-back-art" viewBox="0 0 638 1004" preserveAspectRatio="xMaxYMin slice" aria-hidden>
            <defs>
              <linearGradient id="idBackSteel" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#f2f2f2" />
                <stop offset=".45" stopColor="#9a9a9a" />
                <stop offset="1" stopColor="#3b3b3b" />
              </linearGradient>
              <linearGradient id="idBackGold" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stopColor="#8a6620" />
                <stop offset=".5" stopColor="#f2d989" />
                <stop offset="1" stopColor="#a67c2e" />
              </linearGradient>
            </defs>
            {/* Kept to the top right corner, so long emails and addresses never run under it. */}
            <polygon points="440,0 638,0 638,190" fill="#262626" />
            <polygon points="592,8 690,106 592,204 494,106" fill="url(#idBackSteel)" opacity=".9" />
            <rect x="500" y="72" width="150" height="6" fill="url(#idBackGold)" />
            <rect x="500" y="142" width="150" height="4" fill="url(#idBackGold)" />
            <polyline points="392,0 520,128" stroke="#d8b65a" strokeWidth="3" fill="none" />
            <polyline points="372,0 510,138" stroke="#d8b65a" strokeWidth="2" fill="none" />
          </svg>

          <h2 className="id-back-title">Contact details</h2>
          <ul className="id-back-list">
            <BackRow icon={<Phone />} label="Mobile">
              {p.phone.trim() ? <a href={telHref(p.phone)}>{p.phone}</a> : dash}
            </BackRow>
            <BackRow icon={<Mail />} label="Email">
              {p.email.trim() ? <a href={`mailto:${p.email}`}>{p.email}</a> : dash}
            </BackRow>
            <BackRow icon={<MapPin />} label="Address">
              {p.address.trim() ? <span className="id-back-clamp" title={p.address}>{p.address}</span> : dash}
            </BackRow>
            <BackRow icon={<PhoneCall />} label="Emergency contact">
              {emergency || dash}
            </BackRow>
            <BackRow icon={<FileBadge />} label="Gender">
              {p.gender === 'male' ? 'Male' : p.gender === 'female' ? 'Female' : dash}
            </BackRow>
          </ul>

          <div className="id-back-foot">
            <span className="id-back-who">
              <strong>{name}</strong>
              <span className="tabular">{p.employeeId ? `Employee no: ${p.employeeId}` : 'No employee ID yet'}</span>
            </span>
            <img src={logo} alt="" className="id-back-logo" />
          </div>
          <button type="button" className="id-turn" onClick={() => turn(false)} aria-label="Turn the ID back to the front" title="Turn back to the front">
            <RotateCcw aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------------------------------

export function InternRecordPage({ internId }: { internId: number }) {
  const { navigate } = useRouter();
  const { result, reload, setData } = useLoad((signal) => api<InternRecord>(`/interns/${internId}`, { signal }), [internId], `intern-${internId}`);
  const [dialog, setDialog] = useState<'edit' | 'link' | 'history' | 'suspend' | null>(null);
  const [viewing, setViewing] = useState<Viewing>(null);
  const [editingHours, setEditingHours] = useState(false);
  const [tab, setTab] = useQueryState(TAB_DEFAULTS);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmElement, confirm] = useConfirm();
  const { user } = useSession();
  const toast = useToast();
  const idPictureRef = useRef<HTMLInputElement>(null);

  // HR answered one of this intern's link answers from the bell: show the record as it is now.
  useEffect(() => {
    const onChanged = (event: Event) => {
      const next = (event as CustomEvent<InternRecord>).detail;
      if (next?.id === internId) setData(next);
    };
    window.addEventListener(RECORD_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(RECORD_CHANGED_EVENT, onChanged);
  }, [internId, setData]);

  // The picture of the printed ID: for interns the attendance system has no picture of (or a newer card).
  async function uploadIdPicture(internId: number, file: File) {
    if (file.size > MAX_UPLOAD_BYTES) return toast('That picture is larger than 15 MB.', 'error');
    const form = new FormData();
    form.append('file', file);
    try {
      setData(await api<InternRecord>(`/interns/${internId}/id-card`, { method: 'PUT', form }));
      toast('ID picture saved.');
    } catch (error) {
      toast(errorMessage(error), 'error');
    }
  }

  async function removeIdPicture(internId: number) {
    const yes = await confirm({
      title: 'Remove the ID picture?',
      message: <p style={{ color: 'var(--muted)' }}>The picture of the printed ID is deleted, and the drawn ID shows instead. You can upload a picture again at any time.</p>,
      confirmLabel: 'Remove picture',
    });
    if (!yes) return;
    try {
      setData(await api<InternRecord>(`/interns/${internId}/id-card`, { method: 'DELETE' }));
      toast('ID picture removed. The drawn ID shows instead.');
    } catch (error) {
      toast(errorMessage(error), 'error');
    }
  }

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
  const documentCount = record.documents.filter((doc) => doc.file).length;
  // On OJT details: internship answers from the link that differ from the record, and Google reviews sent for checking.
  const toCheck = record.proposals.length + record.reviews.toCheck;
  const currentTab: RecordTab = tab.tab === 'documents' || tab.tab === 'hours' ? tab.tab : 'requirements';

  return (
    <Shell
      back={{ fallback: '/', label: 'Back to Interns' }}
      overlay={confirmElement}
      kicker={record.archived ? 'Intern record · archived' : 'Intern record'}
      title={record.fullName}
      description={schoolLine(record)}
      toolbar={
        <>
          <TitleHours record={record} onOpen={() => setTab({ tab: 'hours' })} />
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
                hint: "One page for the intern's folder in the cabinet",
                onSelect: () => window.open(`/interns/${record.id}/print`, '_blank', 'noopener'),
              },
              {
                label: record.idCard ? 'Change ID picture' : 'Upload ID picture',
                icon: <IdCard aria-hidden />,
                hint: 'A photo or scanned copy of the printed ID (JPG, PNG or WebP)',
                onSelect: () => idPictureRef.current?.click(),
              },
              ...(record.idCard
                ? [{ label: 'Remove ID picture', icon: <IdCard aria-hidden />, hint: 'Show the drawn ID instead', onSelect: () => void removeIdPicture(record.id) }]
                : []),
              ...(record.archived
                ? []
                : [{ label: 'Suspend', icon: <CalendarX aria-hidden />, hint: 'Not allowed in on certain weekdays for a while', onSelect: () => setDialog('suspend') }]),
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
          <input
            ref={idPictureRef}
            type="file"
            hidden
            accept={ACCEPT_ATTRIBUTE.photo}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void uploadIdPicture(record.id, file);
            }}
          />
        </>
      }
    >
      <div className="record-grid">
        <div className="record-side">
          <IdFlip record={record} />
        </div>
        <div className="record-main">
          <SuspensionNotices record={record} onRecord={setData} />
          {record.profile.remarks ? (
            <p className="record-remarks">
              <strong>Remarks</strong> {record.profile.remarks}
            </p>
          ) : null}
          {/* The tabs, with the open tab's own action on the same line (Update hours on OJT details). */}
          <div className="record-tab-row">
            <Segmented
              className="record-tabs"
              label="Record sections"
              value={currentTab}
              onChange={(value) => {
                setEditingHours(false);
                setTab({ tab: value });
              }}
              options={[
                { value: 'requirements', label: 'Requirements' },
                { value: 'hours', label: `OJT details${toCheck ? ` · ${toCheck} to check` : ''}` },
                { value: 'documents', label: `Documents${documentCount ? ` · ${documentCount}` : ''}` },
              ]}
            />
            {currentTab === 'hours' && !editingHours ? (
              <button type="button" className="btn btn-outline btn-small" onClick={() => setEditingHours(true)} title="Type the hours rendered so far">
                <Pencil aria-hidden />
                Update hours
              </button>
            ) : null}
          </div>
          {currentTab === 'documents' ? (
            <DocumentsPanel record={record} onRecord={setData} onView={setViewing} />
          ) : currentTab === 'hours' ? (
            <HoursPanel record={record} onRecord={setData} onView={setViewing} editing={editingHours} onEditDone={() => setEditingHours(false)} />
          ) : (
            <RequirementsPanel record={record} onRecord={setData} onView={setViewing} />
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
      {dialog === 'suspend' ? (
        <SuspendDialog
          record={record}
          onClose={() => setDialog(null)}
          onSaved={(saved) => {
            setData(saved);
            setDialog(null);
          }}
        />
      ) : null}
      {viewing ? <FileViewer file={viewing.file} title={viewing.title} onClose={() => setViewing(null)} /> : null}
      {confirmDelete ? (
        <ConfirmDialog
          title="Delete this intern record?"
          message={
            <p className="field-hint" style={{ color: 'var(--muted)' }}>
              {record.fullName}'s profile, every uploaded scanned copy and the issued documents are deleted for good. This cannot be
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
