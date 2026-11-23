import {
  ArrowDown,
  ArrowUp,
  Bold,
  ChevronDown,
  Copy,
  Download,
  Eye,
  FileCheck2,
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
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  type CertificateEditorData,
  type CertificateField,
  type CertificateDraft,
  type CertificateLayout,
  type CertificateSignatory,
  type SignatoryPreset,
  CERTIFICATE_TOKENS,
  certificateKindInfo,
  certificateTexts,
  certificateValues,
  isOneOffSignatoryKey,
  missingTokens,
  newSignatoryKey,
  normalizeEmployeeId,
  printedSignatories,
  resolveTemplateText,
  unresolvedPlaceholders,
} from '@apg/shared';
import { api, errorMessage } from '../api.ts';
import { ConfirmDialog } from '../components/Dialog.tsx';
import { FileViewer } from '../components/FileViewer.tsx';
import { LockedField } from '../components/LockedField.tsx';
import { CertificateStatusText, LoadFailed, Shell, formatTimestamp, useLoad } from '../components/ui.tsx';
import { Link, useRouter } from '../router.tsx';
import { useSession } from '../session.tsx';
import { useToast } from '../toasts.tsx';
import { NewCertificateDialog, openCompletionCertificate } from './NewCertificateDialog.tsx';

const fontFamily = (templateKey: string, fontKey: string) => `cert-${templateKey}-${fontKey}`;

/** Loads the template's font files into the page so the preview uses the same fonts as the PDF. */
function useTemplateFonts(data: CertificateEditorData): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const { template } = data;
    const loads = template.fonts.map((font) => {
      const face = new FontFace(fontFamily(template.key, font.key), `url(${template.fontUrls[font.key]})`);
      return face.load().then((loaded) => {
        document.fonts.add(loaded);
      });
    });
    Promise.allSettled(loads).then(() => {
      if (!cancelled) setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [data]);
  return ready;
}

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

/** Wraps the selected words in **…** so they print in bold (or removes the markers if they are there). */
function toggleBold(element: HTMLTextAreaElement | HTMLInputElement, onChange: (value: string) => void) {
  const { value } = element;
  const start = element.selectionStart ?? 0;
  const end = element.selectionEnd ?? 0;
  if (start === end) return;
  const selected = value.slice(start, end);
  const wrapped = value.slice(Math.max(0, start - 2), start) === '**' && value.slice(end, end + 2) === '**';
  const next = wrapped
    ? value.slice(0, start - 2) + selected + value.slice(end + 2)
    : value.slice(0, start) + `**${selected}**` + value.slice(end);
  onChange(next);
  requestAnimationFrame(() => {
    element.focus();
    const offset = wrapped ? -2 : 2;
    element.setSelectionRange(start + offset, end + offset);
  });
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

function Editor({ initial }: { initial: CertificateEditorData }) {
  const toast = useToast();
  const { navigate } = useRouter();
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
  const [selected, setSelected] = useState<string | null>(null);
  const [layout, setLayout] = useState<CertificateLayout | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [issuing, setIssuing] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [viewing, setViewing] = useState(false);
  const [copying, setCopying] = useState(false);
  const fontsReady = useTemplateFonts(initial);

  const values = useMemo(
    () => certificateValues(profile, settings, { issueDate, awardPeriod, awardTitle, recipientName, employeeId }),
    [profile, settings, issueDate, awardPeriod, awardTitle, recipientName, employeeId],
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
    () => JSON.stringify({ issueDate, awardPeriod, awardTitle, recipientName, employeeId, overrides, signatories, printSignatures }),
    [issueDate, awardPeriod, awardTitle, recipientName, employeeId, overrides, signatories, printSignatures],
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
    const snapshot = JSON.parse(json) as Pick<CertificateDraft, 'issueDate' | 'awardPeriod' | 'awardTitle' | 'recipientName' | 'employeeId' | 'overrides' | 'signatories' | 'printSignatures'>;
    history.current.expect = json;
    setIssueDate(snapshot.issueDate);
    setAwardPeriod(snapshot.awardPeriod);
    setAwardTitle(snapshot.awardTitle);
    setRecipientName(snapshot.recipientName);
    setEmployeeId(snapshot.employeeId);
    setOverrides(snapshot.overrides);
    setSignatories(snapshot.signatories);
    setPrintSignatures(Boolean(snapshot.printSignatures));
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

  const [zoom, setZoom] = useState(1);

  async function saveNow(): Promise<boolean> {
    const snapshot = latestDraft.current;
    if (snapshot === savedDraft.current) return true;
    setSaveState('saving');
    try {
      await api(`/certificates/${id}`, { method: 'PUT', body: JSON.parse(snapshot) });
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
      toast(certificate.internId ? `Saved to ${data.recipientName}'s record.` : 'Certificate saved.');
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
  const mainFields = template.fields.filter((field) => field.group === 'main' && field.key !== ID_FIELD);
  const moreFields = template.fields.filter((field) => field.group !== 'main' && field.key !== ID_FIELD);
  const includedCount = signatories.filter((item) => item.include).length;

  const fieldEditor = (field: CertificateField) => {
    const edited = field.key in overrides;
    const multi = (field.maxLines ?? 1) > 1;
    const gaps = edited ? [] : missingTokens(field.source, values);
    const overflow = overflowing.includes(field.key);
    const common = {
      id: `cf-${field.key}`,
      value: texts[field.key] ?? '',
      onFocus: () => setSelected(field.key),
      'aria-invalid': overflow || undefined,
    };
    return (
      <div key={field.key} className={`cert-field-item${selected === field.key ? ' is-selected' : ''}`}>
        <div className="cert-field-top">
          <label htmlFor={`cf-${field.key}`}>{field.label}</label>
          <span className="cert-field-tools">
            {multi ? (
              <button
                type="button"
                className="icon-btn"
                title="Bold: select words, then click"
                aria-label={`Make the selected words in ${field.label} bold`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  const element = document.getElementById(`cf-${field.key}`) as HTMLTextAreaElement | null;
                  if (element) toggleBold(element, (value) => setText(field, value));
                }}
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
        {multi ? (
          <textarea {...common} className="textarea" rows={(field.maxLines ?? 2) + 1} onChange={(event) => setText(field, event.target.value)} />
        ) : (
          <input {...common} className="input" onChange={(event) => setText(field, event.target.value)} />
        )}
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
      back={{ fallback: certificate.internId ? `/interns/${certificate.internId}?tab=documents` : '/certificates', label: 'Back' }}
      kicker={kindInfo.freeHand ? `Custom certificate · ${awardTitle || 'untitled'}` : kindInfo.label}
      title={displayName}
      description="Click any words on the certificate to change them. Changes save by themselves."
      toolbar={
        <>
          <span className={`save-state is-${saveState}`} role="status">
            {saveState === 'saving' ? 'Saving…' : saveState === 'unsaved' ? 'Unsaved changes' : saveState === 'error' ? "Couldn't save" : 'All changes saved'}
          </span>

          <button
            type="button"
            className="btn btn-outline"
            title="Start a new certificate with the same text and signatories"
            onClick={async () => {
              if (await saveNow()) setCopying(true);
            }}
          >
            <Copy aria-hidden />
            Make a copy
          </button>
          <button type="button" className="btn btn-outline" onClick={() => void download()}>
            <Download aria-hidden />
            Download PDF
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={blocked || issuing}
            title={blocked ? 'Fix the items listed beside the certificate first' : undefined}
            onClick={() => (inRecord ? setConfirmReplace(true) : void issue())}
          >
            <FileCheck2 aria-hidden />
            {issuing ? 'Saving…' : certificate.internId ? 'Save to record' : 'Save certificate'}
          </button>
        </>
      }
    >
      <div className="cert-layout">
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
            {fontsReady && layout ? (
              <svg viewBox={`0 0 ${template.width} ${template.height}`} role="img" aria-label={`${kindInfo.label} for ${displayName}`}>
                <image href={template.backgroundUrl} x={0} y={0} width={template.width} height={template.height} preserveAspectRatio="none" />
                {layout.images.map((box) => {
                  const signatureId = printed.find((item) => item.key === box.key)?.signatureId;
                  return signatureId ? (
                    <image
                      key={`sig-${box.key}`}
                      href={`/api/signatories/${box.key}/signature?v=${signatureId}`}
                      x={box.x}
                      y={box.y}
                      width={box.width}
                      height={box.height}
                      preserveAspectRatio="xMidYMax meet"
                    />
                  ) : null;
                })}
                {layout.rules.map((rule, index) => (
                  <line key={index} x1={rule.x1} x2={rule.x2} y1={rule.y} y2={rule.y} stroke={rule.color} strokeWidth={rule.width} />
                ))}
                {layout.fields.map((field) => (
                  <g
                    key={field.key}
                    className={`cert-field${selected === field.key ? ' is-selected' : ''}${field.overflow ? ' is-overflow' : ''}`}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      select(field.key);
                    }}
                  >
                    <rect x={field.box.x - 4} y={field.box.y - 2} width={field.box.width + 8} height={field.box.height + 4} rx={2} />
                    {field.lines.map((line, lineIndex) =>
                      line.segments.map((segment, segmentIndex) =>
                        segment.text ? (
                          <text
                            key={`${lineIndex}-${segmentIndex}`}
                            x={segment.x}
                            y={line.y}
                            fontFamily={fontFamily(template.key, segment.bold && field.boldFont ? field.boldFont : field.font)}
                            fontSize={field.size}
                            fill={field.color}
                            stroke={segment.bold && !field.boldFont ? field.color : undefined}
                            strokeWidth={segment.bold && !field.boldFont ? field.boldStroke : undefined}
                            letterSpacing={field.letterSpacing || undefined}
                            textLength={segment.width > 0 ? segment.width : undefined}
                            lengthAdjust="spacing"
                            style={{ whiteSpace: 'pre', fontKerning: 'none', fontVariantLigatures: 'none' }}
                          >
                            {segment.text}
                          </text>
                        ) : null,
                      ),
                    )}
                  </g>
                ))}
              </svg>
            ) : (
              <div className="cert-loading">Preparing the certificate…</div>
            )}
          </div>
          </div>
          <p className="cert-stage-hint">
            <PenLine aria-hidden /> Click any words to change them. Select words and press <Bold aria-label="the bold button" className="inline-icon" /> to make them bold.
          </p>
        </section>

        <aside className="panel cert-panel" aria-label="Certificate details and text">
          <div className="cert-panel-status">
            <CertificateStatusText status={certificate.status} />
            {certificate.file ? (
              <button type="button" className="btn btn-text btn-small" onClick={() => setViewing(true)}>
                <Eye aria-hidden />
                View saved PDF
              </button>
            ) : null}
          </div>
          {missing.length || unnamed.length ? (
            <div className="notice is-warning">
              <TriangleAlert />
              <span>
                {missing.length ? (
                  <>
                    Missing: <strong>{missing.join(', ')}</strong>.{' '}
                    {certificate.internId ? (
                      <>
                        Add it to the <Link to={`/interns/${certificate.internId}`}>intern's profile</Link>, in <Link to="/settings">Settings</Link>, or type it into the text below.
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
          {inRecord && certificate.file ? (
            <div className="notice is-success">
              <FileCheck2 />
              <span>
                {certificate.status === 'uploaded' ? 'A signed copy is in the record' : 'Saved'} on {formatTimestamp(certificate.file.uploadedAt)}. Saving again replaces it.
              </span>
            </div>
          ) : null}

          <Section title="Details">
            <div className="cert-settings">
              {kindInfo.freeHand ? (
                <div className="field span-all">
                  <label htmlFor="award-title">Award or event</label>
                  <input id="award-title" className="input" value={awardTitle} placeholder="e.g. Mr. Valentine" onChange={(event) => setAwardTitle(event.target.value)} />
                </div>
              ) : null}
              {!profile ? (
                <div className="field span-all">
                  <label htmlFor="recipient-name">Name or group printed</label>
                  <input id="recipient-name" className="input" value={recipientName} onChange={(event) => setRecipientName(event.target.value)} />
                </div>
              ) : null}
              <div className="field">
                <label htmlFor="issue-date">Date given</label>
                <input id="issue-date" className="input" type="date" value={issueDate} onChange={(event) => event.target.value && setIssueDate(event.target.value)} />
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
                        <Link to={`/interns/${certificate.internId}`} className="link-button">
                          the intern's profile
                        </Link>{' '}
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
                  <span className="field-hint">For your records; it groups awards on the Certificates page.</span>
                </div>
              ) : null}
            </div>
          </Section>

          <Section title="Signatures" hint={`${includedCount} of 4 shown`}>
            <p className="field-hint" style={{ marginBottom: 8 }}>
              Tick who signs. The row spreads out by itself. Names and roles come from Settings; a change here is for this certificate only.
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
                      <button type="button" className="icon-btn" aria-label="Move up (prints further left)" title="Move up (prints further left)" disabled={index === 0} onClick={() => moveSignatory(item.key, -1)}>
                        <ArrowUp />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="Move down (prints further right)"
                        title="Move down (prints further right)"
                        disabled={index === signatories.length - 1}
                        onClick={() => moveSignatory(item.key, 1)}
                      >
                        <ArrowDown />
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

          <Section title="Main text" hint="Name and statements">
            <div className="cert-fields">{mainFields.map(fieldEditor)}</div>
          </Section>
          <Section title="More text" hint="Titles and the date line" defaultOpen={false}>
            <div className="cert-fields">{moreFields.map(fieldEditor)}</div>
          </Section>
          {certificate.kind === 'completion' && !profile?.gender ? (
            <p className="field-hint">
              Tip: set {data.recipientName}'s pronouns (He or She) in their{' '}
              <button type="button" className="link-button" onClick={() => navigate(`/interns/${certificate.internId}`)}>
                profile
              </button>{' '}
              so the wording fills in by itself.
            </p>
          ) : null}
        </aside>
      </div>
      {confirmReplace ? (
        <ConfirmDialog
          title="Replace the saved certificate?"
          tone="normal"
          message={<p>The {kindInfo.freeHand ? 'certificate' : kindInfo.label} saved before is replaced by this one.</p>}
          confirmLabel="Replace certificate"
          onConfirm={issue}
          onClose={() => setConfirmReplace(false)}
        />
      ) : null}
      {viewing && certificate.file ? <FileViewer file={certificate.file} title={kindInfo.label} onClose={() => setViewing(false)} /> : null}
      {copying ? <NewCertificateDialog copyFrom={certificate} onClose={() => setCopying(false)} /> : null}
    </Shell>
  );
}

export function CertificateEditor({ certificateId }: { certificateId: number }) {
  const { result, reload } = useLoad((signal) => api<CertificateEditorData>(`/certificates/${certificateId}`, { signal }), [certificateId]);
  if (result.state !== 'ready') {
    return (
      <Shell kicker="Certificate" title={result.state === 'loading' ? 'Loading…' : 'Certificate'}>
        {result.state === 'failed' ? <LoadFailed error={result.error} onRetry={reload} /> : null}
      </Shell>
    );
  }
  return <Editor key={certificateId} initial={result.data} />;
}

/** Old address /interns/:id/certificate: opens that intern's Certificate of Completion. */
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
