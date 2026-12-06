import {
  ArrowLeft,
  ArrowRight,
  Bold,
  BookmarkPlus,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eye,
  FileCheck2,
  Image as ImageIcon,
  PenLine,
  Plus,
  Redo2,
  RotateCcw,
  Trash2,
  TriangleAlert,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  type CertificateEditorData,
  type CertificateField,
  type CertificateDraft,
  type CertificateLayout,
  type CertificateMember,
  type CertificateSignatory,
  type CertificateSummary,
  type CertifyIntern,
  type SavedTemplate,
  type SignatoryPreset,
  CERTIFICATE_TOKENS,
  certificateKindInfo,
  certificateTexts,
  certificateValues,
  hasMembersField,
  isMembersField,
  isOneOffSignatoryKey,
  missingTokens,
  newSignatoryKey,
  normalizeEmployeeId,
  printedSignatories,
  resolveTemplateText,
  tidyName,
  unresolvedPlaceholders,
} from '@apg/shared';
import { ApiError, api, errorMessage } from '../api.ts';
import { ConfirmDialog, Dialog } from '../components/Dialog.tsx';
import { MoreMenu } from '../components/MoreMenu.tsx';
import { FileViewer } from '../components/FileViewer.tsx';
import { LockedField } from '../components/LockedField.tsx';
import { RichTextBox, boldSelection } from '../components/RichTextBox.tsx';
import { CertificateStatusText, LoadFailed, Shell, clearLoadCache, formatTimestamp, useLoad } from '../components/ui.tsx';
import { appUrl } from '../apps.ts';
import { Link, useRouter } from '../router.tsx';
import { useSession } from '../session.tsx';
import { useToast } from '../toasts.tsx';
import { CertificateArt } from './CertificateArt.tsx';
import { MembersPicker, NewCertificateDialog, openCompletionCertificate } from './NewCertificateDialog.tsx';
import { downloadEditorPicture } from './certificateDownloads.ts';
import { editorPath, readCertificateSet } from './certificateSet.ts';

type SaveState = 'saved' | 'saving' | 'unsaved' | 'error';

/** Preview sizes: 1 fits the certificate to the window. */
const ZOOM_STEPS = [1, 1.25, 1.5, 2, 3];

/** The template field that prints the employee ID. */
const ID_FIELD = 'employeeId';

/**
 * A box that shows the Settings value until it is changed. Saving the Settings value (or emptying the box) keeps the
 * certificate following Settings; anything else is a change for this certificate only.
 */
function PrefilledInput({
  id,
  value,
  preset,
  placeholder,
  label,
  onChange,
  onFocus,
}: {
  id: string;
  value: string;
  preset: string;
  placeholder: string;
  label: string;
  onChange: (value: string) => void;
  onFocus: () => void;
}) {
  const [text, setText] = useState(value || preset);
  useEffect(() => {
    // Follow outside changes (e.g. undo or a reload) unless the box is being typed in.
    if (document.activeElement?.id !== id) setText(value || preset);
  }, [value, preset, id]);
  return (
    <input
      id={id}
      className={`input${value && value !== preset ? ' is-changed' : ''}`}
      value={text}
      placeholder={placeholder}
      aria-label={label}
      title={value && value !== preset ? `Changed for this certificate. Settings say: ${preset || 'nothing'}` : undefined}
      onFocus={onFocus}
      onBlur={() => {
        if (!text.trim()) setText(preset);
      }}
      onChange={(event) => {
        setText(event.target.value);
        const next = event.target.value;
        onChange(next.trim() === preset.trim() ? '' : next);
      }}
    />
  );
}

/** One section of the side panel, open or folded. */
function Section({ title, hint, children, defaultOpen = true }: { title: string; hint?: string; children: ReactNode; defaultOpen?: boolean }) {
  return (
    <details className="editor-section" open={defaultOpen}>
      <summary>
        <span>
          <span className="editor-section-title">{title}</span>
          {hint ? <span className="editor-section-hint">{hint}</span> : null}
        </span>
        <ChevronDown aria-hidden className="editor-section-chevron" />
      </summary>
      <div className="editor-section-body">{children}</div>
    </details>
  );
}


/** "Add signatory" under the list: a short form for a name and role, without going to Settings. */
function AddSignatory({ canKeep, onAdd }: { canKeep: boolean; onAdd: (entry: { name: string; role: string; keep: boolean }) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [keep, setKeep] = useState(canKeep);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const reset = () => {
    setOpen(false);
    setName('');
    setRole('');
    setKeep(canKeep);
    setError('');
  };

  if (!open) {
    return (
      <button type="button" className="btn btn-outline btn-small signatory-add-open" onClick={() => setOpen(true)}>
        <Plus aria-hidden />
        Add signatory
      </button>
    );
  }

  const submit = async () => {
    if (!name.trim()) {
      setError('Type the name.');
      document.getElementById('new-signatory-name')?.focus();
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onAdd({ name: name.trim(), role: role.trim(), keep: canKeep && keep });
      reset();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="signatory-add-form"
      role="group"
      aria-label="Add a signatory"
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT' && (event.target as HTMLInputElement).type !== 'checkbox') {
          event.preventDefault();
          void submit();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          reset();
        }
      }}
    >
      <div className="field">
        <label htmlFor="new-signatory-name">Name</label>
        <input id="new-signatory-name" className="input" value={name} placeholder="e.g. MS. JUANA DELA CRUZ" autoFocus aria-invalid={Boolean(error)} onChange={(event) => setName(event.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="new-signatory-role">Role</label>
        <input id="new-signatory-role" className="input" value={role} placeholder="e.g. Operations Manager" onChange={(event) => setRole(event.target.value)} />
      </div>
      {canKeep ? (
        <label className="check">
          <input type="checkbox" checked={keep} onChange={(event) => setKeep(event.target.checked)} />
          <span>Keep for future certificates (adds them to Settings)</span>
        </label>
      ) : (
        <p className="field-hint">For this certificate only. An admin can add people to Settings for every certificate.</p>
      )}
      {error ? (
        <span className="field-error" role="alert">
          {error}
        </span>
      ) : null}
      <div className="signatory-add-actions">
        <button type="button" className="btn btn-text btn-small" onClick={reset} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary btn-small" onClick={() => void submit()} disabled={busy}>
          {busy ? 'Adding…' : 'Add'}
        </button>
      </div>
    </div>
  );
}

/** "Save as template": names the certificate's wording and signatories so new certificates can start from them. */
function SaveTemplateDialog({ certificateId, suggestion, onClose, onSaved }: { certificateId: number; suggestion: string; onClose: () => void; onSaved: (saved: SavedTemplate) => void }) {
  const [name, setName] = useState(suggestion);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [taken, setTaken] = useState(false);
  async function save(replace: boolean) {
    const clean = tidyName(name, 'title');
    if (!clean) return setError('Give the template a name.');
    setBusy(true);
    setError(null);
    try {
      onSaved(await api<SavedTemplate>('/saved-templates', { method: 'POST', body: { certificateId, name: clean, replace } }));
    } catch (err) {
      setTaken(err instanceof ApiError && err.status === 409);
      setError(errorMessage(err));
      setBusy(false);
    }
  }
  return (
    <Dialog
      title="Save as template"
      description="Keeps this certificate's design, wording and signatories. The name, employee ID and members are left out, so it is ready for the next person or group."
      onClose={onClose}
      dirty={!busy && name !== suggestion}
      footer={
        <>
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy} data-dismiss>
            Cancel
          </button>
          {taken ? (
            <button type="button" className="btn btn-outline" onClick={() => void save(true)} disabled={busy}>
              Replace it
            </button>
          ) : null}
          <button type="button" className="btn btn-primary" onClick={() => void save(false)} disabled={busy}>
            <BookmarkPlus aria-hidden />
            {busy ? 'Saving…' : 'Save template'}
          </button>
        </>
      }
    >
      <div className="field">
        <label htmlFor="template-name">Template name</label>
        <input
          id="template-name"
          className="input"
          value={name}
          autoFocus
          aria-invalid={Boolean(error)}
          onChange={(event) => {
            setName(event.target.value);
            setTaken(false);
          }}
          onBlur={() => setName((value) => tidyName(value, 'title'))}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void save(false);
          }}
        />
        {error ? (
          <span className="field-error" role="alert">
            {error}
          </span>
        ) : (
          <span className="field-hint">It appears under "Your templates" on the Certificates page.</span>
        )}
      </div>
    </Dialog>
  );
}

function Editor({ initial }: { initial: CertificateEditorData }) {
  const toast = useToast();
  const { user } = useSession();
  const [data, setData] = useState(initial);
  const { template, profile, settings, certificate, signatoryPresets } = data;
  const id = certificate.id;
  const kindInfo = certificateKindInfo(certificate.kind);
  const [issueDate, setIssueDate] = useState(initial.draft.issueDate);
  const [awardPeriod, setAwardPeriod] = useState(initial.draft.awardPeriod);
  const [awardTitle, setAwardTitle] = useState(initial.draft.awardTitle);
  const [recipientName, setRecipientName] = useState(initial.draft.recipientName);
  const [employeeId, setEmployeeId] = useState(initial.draft.employeeId);
  const [printSignatures, setPrintSignatures] = useState(initial.draft.printSignatures);
  const [overrides, setOverrides] = useState<Record<string, string>>(initial.draft.overrides);
  const [signatories, setSignatories] = useState<CertificateSignatory[]>(initial.draft.signatories);
  const [members, setMembers] = useState<CertificateMember[]>(initial.draft.members);
  const isGroup = hasMembersField(template);
  // The intern list for adding members (group certificates only).
  const interns = useLoad((signal) => (isGroup ? api<CertifyIntern[]>('/interns', { signal }) : Promise.resolve([])), [isGroup]);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [layout, setLayout] = useState<CertificateLayout | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  // Issued, then edited: the issued PDF still has the earlier text. Each save says whether that is still so.
  const [changedSinceIssued, setChangedSinceIssued] = useState(certificate.changedSinceIssued);
  const [issuing, setIssuing] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [viewing, setViewing] = useState(false);
  const [copying, setCopying] = useState(false);
  const memberNames = useMemo(() => members.map((member) => member.name), [members]);

  // A set: several certificates gone through together (made at once, ticked in the list, or the list as it was
  // shown). Previous and Next move between them here, like the pages of one job.
  const { navigate } = useRouter();
  const setIds = useMemo(() => readCertificateSet(), [id]);
  const inSet = setIds.length > 1 && setIds.includes(id);
  const setList = useLoad(
    (signal) => (inSet ? api<CertificateSummary[]>('/certificates', { signal }) : Promise.resolve<CertificateSummary[]>([])),
    [inSet ? setIds.join(',') : ''],
    inSet ? 'certify-list' : undefined,
  );
  const pages = useMemo(() => {
    if (!inSet) return [];
    const known = setList.result.state === 'ready' ? new Map(setList.result.data.map((item) => [item.id, item])) : null;
    // Until the names arrive the ids are enough to move with; after that, ones deleted since are left out.
    return setIds.filter((value) => value === id || !known || known.has(value)).map((value) => ({ id: value, summary: known?.get(value) ?? null }));
  }, [inSet, setIds, setList.result, id]);
  const pageIndex = pages.findIndex((page) => page.id === id);
  const previousPage = pageIndex > 0 ? pages[pageIndex - 1] : null;
  const nextPage = pageIndex >= 0 && pageIndex < pages.length - 1 ? pages[pageIndex + 1] : null;
  const [moving, setMoving] = useState(false);
  async function goTo(targetId: number) {
    if (targetId === id || moving) return;
    setMoving(true);
    // Changes are saved first. The address is replaced, so Back still leads to the list in one step.
    if (await saveNow()) navigate(editorPath(targetId, pages.map((page) => page.id)), { replace: true });
    else setMoving(false);
  }

  const values = useMemo(
    () => certificateValues(profile, settings, { issueDate, awardPeriod, awardTitle, recipientName, employeeId, members: memberNames }),
    [profile, settings, issueDate, awardPeriod, awardTitle, recipientName, employeeId, memberNames],
  );
  const texts = useMemo(() => certificateTexts(template, values, overrides), [template, values, overrides]);
  const printed = useMemo(() => printedSignatories(signatoryPresets, signatories), [signatoryPresets, signatories]);
  const missing = useMemo(() => unresolvedPlaceholders(texts), [texts]);
  const unnamed = printed.filter((item) => !item.name);
  const overflowing = useMemo(() => (layout?.fields ?? []).filter((field) => field.overflow).map((field) => field.key), [layout]);

  // Lay the text out on the server with the certificate's own fonts, shortly after each change.
  const firstLayout = useRef(true);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => {
        api<CertificateLayout>('/certificate-layout', {
          method: 'POST',
          body: {
            templateKey: template.key,
            texts,
            signatories: printed.map((item) => ({ ...item, image: printSignatures && item.signatureId !== null })),
          },
          signal: controller.signal,
        })
          .then(setLayout)
          .catch(() => {});
      },
      firstLayout.current ? 0 : 120,
    );
    firstLayout.current = false;
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [template.key, texts, printed, printSignatures]);

  // Save the draft by itself a moment after each edit.
  const draft = useMemo(
    () => JSON.stringify({ issueDate, awardPeriod, awardTitle, recipientName, employeeId, overrides, signatories, printSignatures, members }),
    [issueDate, awardPeriod, awardTitle, recipientName, employeeId, overrides, signatories, printSignatures, members],
  );
  const savedDraft = useRef(draft);
  const latestDraft = useRef(draft);
  latestDraft.current = draft;

  // Undo and redo over every change in this editor. Quick edits in a row (typing) count as one step.
  const history = useRef({ past: [] as string[], future: [] as string[], current: draft, lastAt: 0, expect: null as string | null });
  const [, setHistoryVersion] = useState(0);
  useEffect(() => {
    const h = history.current;
    if (draft === h.current) return;
    if (h.expect !== null && draft === h.expect) {
      h.expect = null;
      h.current = draft;
      setHistoryVersion((n) => n + 1);
      return;
    }
    const now = Date.now();
    if (now - h.lastAt > 800 || h.past.length === 0) {
      h.past.push(h.current);
      if (h.past.length > 100) h.past.shift();
    }
    h.lastAt = now;
    h.current = draft;
    h.future = [];
    setHistoryVersion((n) => n + 1);
  }, [draft]);

  function applySnapshot(json: string) {
    const snapshot = JSON.parse(json) as Pick<CertificateDraft, 'issueDate' | 'awardPeriod' | 'awardTitle' | 'recipientName' | 'employeeId' | 'overrides' | 'signatories' | 'printSignatures' | 'members'>;
    history.current.expect = json;
    setIssueDate(snapshot.issueDate);
    setAwardPeriod(snapshot.awardPeriod);
    setAwardTitle(snapshot.awardTitle);
    setRecipientName(snapshot.recipientName);
    setEmployeeId(snapshot.employeeId);
    setOverrides(snapshot.overrides);
    setSignatories(snapshot.signatories);
    setPrintSignatures(Boolean(snapshot.printSignatures));
    setMembers(snapshot.members ?? []);
  }
  function undo() {
    const h = history.current;
    const previous = h.past.pop();
    if (previous === undefined) return;
    h.future.push(h.current);
    h.lastAt = 0;
    applySnapshot(previous);
  }
  function redo() {
    const h = history.current;
    const next = h.future.pop();
    if (next === undefined) return;
    h.past.push(h.current);
    h.lastAt = 0;
    applySnapshot(next);
  }
  const canUndo = history.current.past.length > 0;
  const canRedo = history.current.future.length > 0;

  // Ctrl+Z / Ctrl+Y outside text boxes (inside a box, the browser undoes typing in that box).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const target = event.target as HTMLElement;
      if (target.closest('input, textarea, select, [contenteditable="true"]')) return;
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        undo();
      } else if (key === 'y' || (key === 'z' && event.shiftKey)) {
        event.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Page Down / Page Up move to the next / previous certificate of the set (outside text boxes and windows).
  useEffect(() => {
    if (!inSet) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      if (event.key !== 'PageDown' && event.key !== 'PageUp') return;
      const target = event.target as HTMLElement;
      if (target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
      const page = event.key === 'PageDown' ? nextPage : previousPage;
      if (!page) return;
      event.preventDefault();
      void goTo(page.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const [zoom, setZoom] = useState(1);

  // The editor fills the window below the header, so the whole certificate and the side panel fit without the page
  // scrolling (also on a 150% laptop). The room left is measured and handed to the CSS.
  const layoutRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = layoutRef.current;
    if (!element) return;
    const update = () => {
      const top = element.getBoundingClientRect().top + window.scrollY;
      element.style.setProperty('--avail', `${Math.max(420, Math.round(window.innerHeight - top - 34))}px`);
    };
    update();
    window.addEventListener('resize', update);
    const observer = new ResizeObserver(update);
    const header = document.querySelector('.app-header');
    if (header) observer.observe(header);
    return () => {
      window.removeEventListener('resize', update);
      observer.disconnect();
    };
  }, []);

  async function saveNow(): Promise<boolean> {
    const snapshot = latestDraft.current;
    if (snapshot === savedDraft.current) return true;
    setSaveState('saving');
    try {
      const saved = await api<{ changedSinceIssued?: boolean }>(`/certificates/${id}`, { method: 'PUT', body: JSON.parse(snapshot) });
      setChangedSinceIssued(Boolean(saved.changedSinceIssued));
      savedDraft.current = snapshot;
      setSaveState(latestDraft.current === snapshot ? 'saved' : 'unsaved');
      return true;
    } catch (error) {
      setSaveState('error');
      toast(errorMessage(error), 'error');
      return false;
    }
  }

  useEffect(() => {
    if (draft === savedDraft.current) return;
    setSaveState('unsaved');
    const timer = window.setTimeout(() => void saveNow(), 700);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  function setText(field: CertificateField, value: string) {
    const original = resolveTemplateText(field.source, values);
    setOverrides((current) => {
      const next = { ...current };
      if (value === original) delete next[field.key];
      else next[field.key] = value;
      return next;
    });
  }

  /**
   * The employee ID printed at the top left. For an intern it comes from the profile; a change here applies to this
   * certificate only. For someone outside the intern list it is typed here (optional).
   */
  const idField = template.fields.find((field) => field.key === ID_FIELD);
  const printedEmployeeId = ID_FIELD in overrides ? overrides[ID_FIELD] : profile ? profile.employeeId : employeeId;
  function setEmployeeIdText(value: string) {
    if (!profile) setEmployeeId(value);
    setOverrides((current) => {
      const next = { ...current };
      if (!profile || value === profile.employeeId) delete next[ID_FIELD];
      else next[ID_FIELD] = value;
      return next;
    });
  }

  /** Adds someone to this certificate, ticked when there is room; "keep" also saves them to Settings. */
  async function addSignatory({ name, role, keep }: { name: string; role: string; keep: boolean }) {
    const room = signatories.filter((item) => item.include).length < 4;
    if (keep) {
      const result = await api<{ signatory: SignatoryPreset }>('/signatories', { method: 'POST', body: { name, role } });
      setData((current) => ({ ...current, signatoryPresets: [...current.signatoryPresets, result.signatory] }));
      setSignatories((list) => [
        ...list.filter((item) => item.key !== result.signatory.key),
        { key: result.signatory.key, include: room, name: '', role: '' },
      ]);
      toast(`${name} was added to the signatories in Settings.`);
    } else {
      setSignatories((list) => [...list, { key: newSignatoryKey('once'), include: room, name, role }]);
    }
    if (!room) toast('Four people are already ticked. Untick someone to show the new signatory.', 'info');
  }

  function removeOneOff(key: string) {
    setSignatories((list) => list.filter((item) => item.key !== key));
  }

  function updateSignatory(key: string, change: Partial<CertificateSignatory>) {
    setSignatories((list) => list.map((item) => (item.key === key ? { ...item, ...change } : item)));
  }

  function moveSignatory(key: string, by: -1 | 1) {
    setSignatories((list) => {
      const index = list.findIndex((item) => item.key === key);
      const target = index + by;
      if (target < 0 || target >= list.length) return list;
      const next = [...list];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  /** Clicking text on the certificate opens its box in the side panel. */
  function select(key: string) {
    setSelected(key);
    const targetId = key === ID_FIELD ? 'employee-id' : key.startsWith('sig:') ? `sig-${key.split(':')[1]}-${key.split(':')[2]}` : `cf-${key}`;
    const input = document.getElementById(targetId);
    const section = input?.closest('details');
    if (section && !section.open) section.open = true;
    input?.focus({ preventScroll: true });
    input?.closest('.cert-field-item, .signatory-row')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  async function download() {
    if (!(await saveNow())) return;
    window.location.href = `/api/certificates/${id}/pdf?download=1`;
  }

  async function issue() {
    setIssuing(true);
    try {
      const fresh = await api<CertificateEditorData>(`/certificates/${id}/issue`, {
        method: 'POST',
        body: JSON.parse(latestDraft.current),
      });
      savedDraft.current = latestDraft.current;
      setSaveState('saved');
      setData(fresh);
      setChangedSinceIssued(fresh.certificate.changedSinceIssued);
      toast(
        certificate.internId ? `Issued and saved to ${data.recipientName}'s record.` : 'Certificate issued.',
        'success',
        nextPage ? { action: { label: `Next: ${nextPage.summary?.internName || 'the next one'}`, onClick: () => goTo(nextPage.id) } } : undefined,
      );
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setIssuing(false);
    }
  }

  const blocked = missing.length > 0 || overflowing.length > 0 || unnamed.length > 0;
  const ratio = template.width / template.height;
  const inRecord = certificate.status === 'saved' || certificate.status === 'uploaded';
  const displayName = profile ? data.recipientName : recipientName || 'New certificate';
  // The employee ID is changed in Details (behind a pencil), not with the other text.
  // The members line is built from the Members list, so it has no text box of its own.
  const mainFields = template.fields.filter((field) => field.group === 'main' && field.key !== ID_FIELD && !isMembersField(field));
  const moreFields = template.fields.filter((field) => field.group !== 'main' && field.key !== ID_FIELD && !isMembersField(field));
  const includedCount = signatories.filter((item) => item.include).length;

  const fieldEditor = (field: CertificateField) => {
    const edited = field.key in overrides;
    const multi = (field.maxLines ?? 1) > 1;
    const gaps = edited ? [] : missingTokens(field.source, values);
    const overflow = overflowing.includes(field.key);
    return (
      <div key={field.key} className={`cert-field-item${selected === field.key ? ' is-selected' : ''}`}>
        <div className="cert-field-top">
          <span className="cert-field-label" id={`cf-${field.key}-label`}>{field.label}</span>
          <span className="cert-field-tools">
            {multi ? (
              <button
                type="button"
                className="icon-btn"
                title="Bold: select words, then click (or press Ctrl+B)"
                aria-label={`Make the selected words in ${field.label} bold`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => boldSelection(`cf-${field.key}`)}
              >
                <Bold />
              </button>
            ) : null}
            {edited ? (
              <button
                type="button"
                className="icon-btn"
                title="Go back to the automatic text"
                aria-label={`Go back to the automatic text for ${field.label}`}
                onClick={() => setText(field, resolveTemplateText(field.source, values))}
              >
                <RotateCcw />
              </button>
            ) : null}
          </span>
        </div>
        <RichTextBox
          id={`cf-${field.key}`}
          value={texts[field.key] ?? ''}
          multiline={multi}
          label={field.label}
          invalid={overflow}
          onFocus={() => setSelected(field.key)}
          onChange={(value) => setText(field, value)}
        />
        {overflow ? <span className="field-error">Too long to fit. Shorten this text.</span> : null}
        {gaps.length ? (
          <span className="field-hint is-warning">Missing: {gaps.map((token) => CERTIFICATE_TOKENS[token]).join(', ')}</span>
        ) : edited ? (
          <span className="field-hint">Changed by hand</span>
        ) : null}
      </div>
    );
  };

  return (
    <Shell
      back={{ fallback: '/', label: 'Back to Certificates' }}
      kicker={kindInfo.freeHand ? `Custom certificate · ${awardTitle || 'untitled'}` : kindInfo.label}
      title={displayName}
      toolbar={
        <div className="editor-actions">
          <span className={`save-state is-${saveState}`} role="status">
            {saveState === 'saving' ? 'Saving the draft…' : saveState === 'unsaved' ? 'Editing…' : saveState === 'error' ? "Couldn't save the draft" : 'Draft saved'}
          </span>

          <MoreMenu
            items={[
              {
                label: 'Make a copy',
                icon: <Copy aria-hidden />,
                hint: 'The same text and signatories, for someone else',
                onSelect: async () => {
                  if (await saveNow()) setCopying(true);
                },
              },
              {
                label: 'Save as template',
                icon: <BookmarkPlus aria-hidden />,
                hint: 'Reuse this wording for future certificates',
                onSelect: async () => {
                  if (await saveNow()) setSavingTemplate(true);
                },
              },
              {
                label: 'Download as picture',
                icon: <ImageIcon aria-hidden />,
                hint: 'A JPG of what is shown, print quality (300 dpi)',
                onSelect: async () => {
                  if (!(await saveNow())) return;
                  try {
                    await downloadEditorPicture(id, inRecord && !changedSinceIssued);
                  } catch (error) {
                    toast(errorMessage(error), 'error');
                  }
                },
              },
            ]}
          />
          <button type="button" className="btn btn-outline" onClick={() => void download()}>
            <Download aria-hidden />
            Download PDF
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={blocked || issuing || Boolean(data.reviewsHold)}
            title={
              blocked
                ? 'Fix the items listed beside the certificate first'
                : data.reviewsHold
                  ? "Waits for the intern's Google reviews to be checked in Onboard"
                  : undefined
            }
            onClick={() => (inRecord ? setConfirmReplace(true) : void issue())}
          >
            <FileCheck2 aria-hidden />
            {issuing ? 'Issuing…' : 'Issue certificate'}
          </button>
        </div>
      }
    >
      <div className="cert-layout" ref={layoutRef}>
        <section className="panel cert-stage" aria-label="Certificate preview">
          <div className="cert-stage-bar">
            <div className="cert-stage-group" role="group" aria-label="Undo and redo">
              <button type="button" className="icon-btn" onClick={undo} disabled={!canUndo} aria-label="Undo" title="Undo (Ctrl+Z)">
                <Undo2 />
              </button>
              <button type="button" className="icon-btn" onClick={redo} disabled={!canRedo} aria-label="Redo" title="Redo (Ctrl+Y)">
                <Redo2 />
              </button>
            </div>
            {inSet ? (
              <nav className="cert-pages" aria-label="Certificates in this set">
                <button
                  type="button"
                  className="btn btn-outline btn-small"
                  onClick={() => previousPage && void goTo(previousPage.id)}
                  disabled={!previousPage || moving}
                  title={previousPage ? `Previous: ${previousPage.summary?.internName ?? ''} (Page Up)` : 'This is the first one'}
                >
                  <ChevronLeft aria-hidden />
                  Previous
                </button>
                <label className="cert-pages-pick">
                  <span className="visually-hidden">Go to another certificate in this set</span>
                  <select className="select" value={id} onChange={(event) => void goTo(Number(event.target.value))} disabled={moving}>
                    {pages.map((page, index) => {
                      const status = page.id === id ? certificate.status : page.summary?.status;
                      const name = page.id === id ? displayName : page.summary?.internName || 'No name yet';
                      return (
                        <option key={page.id} value={page.id}>
                          {index + 1}. {name}
                          {status && status !== 'draft' ? ' · issued' : ''}
                        </option>
                      );
                    })}
                  </select>
                </label>
                <span className="cert-pages-count tabular" aria-live="polite">
                  {pageIndex + 1} of {pages.length}
                </span>
                <button
                  type="button"
                  className="btn btn-outline btn-small"
                  onClick={() => nextPage && void goTo(nextPage.id)}
                  disabled={!nextPage || moving}
                  title={nextPage ? `Next: ${nextPage.summary?.internName ?? ''} (Page Down)` : 'This is the last one'}
                >
                  Next
                  <ChevronRight aria-hidden />
                </button>
              </nav>
            ) : (
              <p className="cert-stage-tip">
                <PenLine aria-hidden /> Click any words on the certificate to edit them on the right.
              </p>
            )}
            <div className="cert-stage-group" role="group" aria-label="Zoom">
              <button
                type="button"
                className="icon-btn"
                onClick={() => setZoom((value) => ZOOM_STEPS[Math.max(0, ZOOM_STEPS.indexOf(value) - 1)])}
                disabled={zoom === ZOOM_STEPS[0]}
                aria-label="Zoom out"
                title="Zoom out"
              >
                <ZoomOut />
              </button>
              <button type="button" className="zoom-value tabular" onClick={() => setZoom(1)} title="Fit the certificate to the window" aria-label="Fit to window">
                {zoom === 1 ? 'Fit' : `${Math.round(zoom * 100)}%`}
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setZoom((value) => ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, ZOOM_STEPS.indexOf(value) + 1)])}
                disabled={zoom === ZOOM_STEPS[ZOOM_STEPS.length - 1]}
                aria-label="Zoom in"
                title="Zoom in"
              >
                <ZoomIn />
              </button>
            </div>
          </div>
          <div className="cert-viewport">
          <div className="cert-canvas" style={{ ['--cert-ratio' as string]: ratio, ['--zoom' as string]: zoom }}>
            <CertificateArt
              template={template}
              layout={layout}
              label={`${kindInfo.label} for ${displayName}`}
              selected={selected}
              onSelectField={select}
              signatureUrl={(key) => {
                const signatureId = printed.find((item) => item.key === key)?.signatureId;
                return signatureId ? `/api/signatories/${key}/signature?v=${signatureId}` : null;
              }}
            />
          </div>
          </div>
        </section>

        <aside className="panel cert-panel" aria-label="Certificate details and text">
          <div className="cert-panel-status">
            <CertificateStatusText status={certificate.status} />
            {certificate.file ? (
              <button type="button" className="btn btn-text btn-small" onClick={() => setViewing(true)}>
                <Eye aria-hidden />
                View issued PDF
              </button>
            ) : null}
          </div>
          {data.reviewsHold ? (
            <div className="notice is-warning" role="status">
              <TriangleAlert />
              <span>
                Google reviews not verified yet ({data.reviewsHold.done} of {data.reviewsHold.total}). You can prepare this certificate, but it can be issued only once the
                reviews are checked on the intern's <a href={appUrl('onboard', `/interns/${certificate.internId}?tab=hours`)}>OJT details in Onboard</a>.
              </span>
            </div>
          ) : null}
          {missing.length || unnamed.length ? (
            <div className="notice is-warning">
              <TriangleAlert />
              <span>
                {missing.length ? (
                  <>
                    Missing: <strong>{missing.join(', ')}</strong>.{' '}
                    {certificate.internId ? (
                      <>
                        Add it to the <a href={appUrl('onboard', `/interns/${certificate.internId}`)}>intern's profile in Onboard</a>, in <Link to="/settings">Settings</Link>, or type it into the text below.
                      </>
                    ) : (
                      'Type it into the text below.'
                    )}
                  </>
                ) : null}
                {unnamed.length ? <> A ticked signatory has no name: type it below or add it in Settings.</> : null}
              </span>
            </div>
          ) : null}
          {overflowing.length ? (
            <div className="notice is-error">
              <TriangleAlert />
              <span>Some text is too long to fit, even at its smallest size. Shorten the boxes marked in red.</span>
            </div>
          ) : null}
          {inRecord && certificate.file && changedSinceIssued ? (
            <div className="notice is-warning">
              <TriangleAlert />
              <span>
                Changed since it was issued on {formatTimestamp(certificate.file.uploadedAt)}. The issued PDF still has the earlier text: issue it
                again to replace it.
              </span>
            </div>
          ) : inRecord && certificate.file ? (
            <div className="notice is-success">
              <FileCheck2 />
              <span>
                {certificate.status === 'uploaded' ? 'A signed copy was uploaded' : 'Issued'} on {formatTimestamp(certificate.file.uploadedAt)}. Issuing again replaces it.
              </span>
            </div>
          ) : null}

          <Section title="Details">
            <div className="cert-settings">
              {kindInfo.freeHand ? (
                <div className="field span-all">
                  <label htmlFor="award-title">Award or event</label>
                  <input
                    id="award-title"
                    className="input"
                    value={awardTitle}
                    placeholder="e.g. Mr. Valentine"
                    onChange={(event) => setAwardTitle(event.target.value)}
                    onBlur={() => setAwardTitle((value) => tidyName(value, 'title'))}
                  />
                </div>
              ) : null}
              {!profile ? (
                <div className="field span-all">
                  <label htmlFor="recipient-name">{isGroup ? 'Group name' : 'Name printed'}</label>
                  <input
                    id="recipient-name"
                    className="input"
                    value={recipientName}
                    onChange={(event) => setRecipientName(event.target.value)}
                    onBlur={() => setRecipientName((value) => tidyName(value, isGroup ? 'title' : 'person'))}
                  />
                </div>
              ) : null}
              <div className="field">
                <label htmlFor="issue-date">Date given</label>
                <input id="issue-date" className="input" type="date" value={issueDate} onChange={(event) => event.target.value && setIssueDate(event.target.value)} />
                <span className="field-hint">Prints as: {values.issueDay} day of {values.issueMonth} {values.issueYear}</span>
              </div>
              {idField ? (
                <LockedField
                  id="employee-id"
                  label="Employee ID"
                  value={printedEmployeeId}
                  onChange={setEmployeeIdText}
                  normalize={normalizeEmployeeId}
                  emptyText={profile ? 'Not in the profile yet' : 'None'}
                  placeholder="APG-2026-108"
                  className={selected === ID_FIELD ? 'is-selected' : ''}
                  hint={
                    !profile ? (
                      'Optional for someone outside the intern list. Leave empty to print none.'
                    ) : ID_FIELD in overrides ? (
                      <>
                        Changed for this certificate only.{' '}
                        <button type="button" className="link-button" onClick={() => setEmployeeIdText(profile.employeeId)}>
                          {profile.employeeId ? `Use ${profile.employeeId}` : 'Clear it'}
                        </button>
                      </>
                    ) : profile.employeeId ? (
                      "From the intern's profile."
                    ) : (
                      <>
                        Add it to{' '}
                        <a href={appUrl('onboard', `/interns/${certificate.internId}`)} className="link-button">
                          the intern's profile in Onboard
                        </a>{' '}
                        so every certificate gets it.
                      </>
                    )
                  }
                />
              ) : null}
              {kindInfo.award && !kindInfo.freeHand ? (
                <div className="field span-all">
                  <label htmlFor="award-period">Award period</label>
                  <input id="award-period" className="input" value={awardPeriod} onChange={(event) => setAwardPeriod(event.target.value)} />
                  </div>
              ) : null}
            </div>
          </Section>

          <Section title="Signatures" hint={`${includedCount} of 4 shown`}>
            <p className="field-hint" style={{ marginBottom: 8 }}>
              Tick who signs (up to four). ← → change the order.
            </p>
            <div className="signatory-list">
              {signatories.map((item, index) => {
                const preset = signatoryPresets.find((entry) => entry.key === item.key);
                const atLimit = !item.include && includedCount >= 4;
                const oneOff = isOneOffSignatoryKey(item.key);
                return (
                  <div
                    key={item.key}
                    className={`signatory-row${item.include ? ' is-on' : ''}${selected?.startsWith(`sig:${item.key}:`) ? ' is-selected' : ''}`}
                  >
                    <label className="check signatory-toggle">
                      <input
                        type="checkbox"
                        checked={item.include}
                        disabled={atLimit}
                        onChange={(event) => updateSignatory(item.key, { include: event.target.checked })}
                        aria-label={`Show ${item.role || preset?.role || item.name || preset?.name || 'this signatory'} on the certificate`}
                      />
                      <span aria-hidden>{item.role || preset?.role || item.name || preset?.name}</span>
                      {oneOff ? <span className="signatory-once">This certificate only</span> : null}
                    </label>
                    <div className="signatory-move">
                      <button type="button" className="icon-btn" aria-label="Move left on the certificate" title="Move left on the certificate" disabled={index === 0} onClick={() => moveSignatory(item.key, -1)}>
                        <ArrowLeft />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="Move right on the certificate"
                        title="Move right on the certificate"
                        disabled={index === signatories.length - 1}
                        onClick={() => moveSignatory(item.key, 1)}
                      >
                        <ArrowRight />
                      </button>
                      {oneOff ? (
                        <button
                          type="button"
                          className="icon-btn is-danger"
                          aria-label={`Remove ${item.name || 'this signatory'} from this certificate`}
                          title="Remove"
                          onClick={() => removeOneOff(item.key)}
                        >
                          <Trash2 />
                        </button>
                      ) : null}
                    </div>
                    {item.include ? (
                      <div className="signatory-fields">
                        <PrefilledInput
                          id={`sig-${item.key}-name`}
                          value={item.name}
                          preset={preset?.name ?? ''}
                          placeholder="Type the name"
                          label={`${preset?.role ?? 'Signatory'}: name`}
                          onFocus={() => setSelected(`sig:${item.key}:name`)}
                          onChange={(name) => updateSignatory(item.key, { name })}
                        />
                        <PrefilledInput
                          id={`sig-${item.key}-role`}
                          value={item.role}
                          preset={preset?.role ?? ''}
                          placeholder="Type the role"
                          label={`${preset?.role ?? 'Signatory'}: role`}
                          onFocus={() => setSelected(`sig:${item.key}:role`)}
                          onChange={(role) => updateSignatory(item.key, { role })}
                        />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
            <AddSignatory canKeep={user.role === 'admin'} onAdd={addSignatory} />
            {signatoryPresets.some((item) => item.signatureId) ? (
              <div className="print-signatures">
                <label className="check">
                  <input type="checkbox" checked={printSignatures} onChange={(event) => setPrintSignatures(event.target.checked)} />
                  <span>Print signature pictures</span>
                </label>
                <span className="field-hint">
                  {printSignatures
                    ? (() => {
                        const without = printed.filter((item) => item.signatureId === null).map((item) => item.name || item.role);
                        return without.length ? `No picture yet for ${without.join(', ')}; they sign by hand.` : 'Each ticked signatory’s picture prints above their name.';
                      })()
                    : 'Off: the certificate is signed by hand after printing.'}
                </span>
              </div>
            ) : user.role === 'admin' ? (
              <p className="field-hint print-signatures-note">
                Signature pictures can be added in <Link to="/settings">Settings → Signatories</Link>.
              </p>
            ) : null}
          </Section>

          {isGroup ? (
            <Section title="Members" hint={members.length ? `${members.length} ${members.length === 1 ? 'name' : 'names'}` : 'None yet'}>
              <MembersPicker members={members} onChange={setMembers} interns={interns.result} onRetry={interns.reload} />
              <p className="field-hint">{members.length ? 'They print as one line, in this order.' : 'With no members, the members line is left off.'}</p>
            </Section>
          ) : null}
          <Section title="Main text" hint="Name and statements">
            <div className="cert-fields">{mainFields.map(fieldEditor)}</div>
          </Section>
          <Section title="More text" hint="Titles and the date line" defaultOpen={false}>
            <div className="cert-fields">{moreFields.map(fieldEditor)}</div>
          </Section>
        </aside>
      </div>
      {confirmReplace ? (
        <ConfirmDialog
          title="Replace the issued certificate?"
          tone="normal"
          message={<p>The {kindInfo.freeHand ? 'certificate' : kindInfo.label} saved before is replaced by this one.</p>}
          confirmLabel="Replace certificate"
          onConfirm={issue}
          onClose={() => setConfirmReplace(false)}
        />
      ) : null}
      {viewing && certificate.file ? <FileViewer file={certificate.file} title={kindInfo.label} onClose={() => setViewing(false)} /> : null}
      {copying ? <NewCertificateDialog copyFrom={certificate} onClose={() => setCopying(false)} /> : null}
      {savingTemplate ? (
        <SaveTemplateDialog
          certificateId={certificate.id}
          suggestion={kindInfo.freeHand ? awardTitle : kindInfo.label}
          onClose={() => setSavingTemplate(false)}
          onSaved={(saved) => {
            setSavingTemplate(false);
            clearLoadCache('certify-saved');
            toast(`Saved as the template "${saved.name}".`);
          }}
        />
      ) : null}
    </Shell>
  );
}

export function CertificateEditor({ certificateId }: { certificateId: number }) {
  const { result, reload } = useLoad((signal) => api<CertificateEditorData>(`/certificates/${certificateId}`, { signal }), [certificateId]);
  // Moving to another certificate (Previous / Next) keeps the last one's data until the new one arrives: the editor
  // only opens once the data is for the certificate in the address.
  if (result.state !== 'ready' || result.data.certificate.id !== certificateId) {
    return (
      <Shell back={{ fallback: '/', label: 'Back to Certificates' }} kicker="Certificate" title={result.state === 'failed' ? 'Certificate' : 'Loading…'}>
        {result.state === 'failed' ? <LoadFailed error={result.error} onRetry={reload} /> : null}
      </Shell>
    );
  }
  return <Editor key={certificateId} initial={result.data} />;
}

/** /interns/:id/completion (Onboard's "Open in Certify"): opens that intern's Certificate of Completion, starting it if needed. */
export function CompletionRedirect({ internId }: { internId: number }) {
  const { navigate } = useRouter();
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    openCompletionCertificate(internId, (to) => navigate(to, { replace: true })).catch(setError);
  }, [internId, navigate]);
  return (
    <Shell kicker="Certificate of Completion" title="Opening…">
      {error ? <LoadFailed error={error} onRetry={() => window.location.reload()} /> : null}
    </Shell>
  );
}
