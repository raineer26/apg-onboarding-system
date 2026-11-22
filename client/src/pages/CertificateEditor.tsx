import { ArrowDown, ArrowLeft, ArrowUp, Bold, ChevronDown, Download, Eye, FileCheck2, PenLine, TriangleAlert, Undo2 } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  type CertificateEditorData,
  type CertificateField,
  type CertificateLayout,
  type CertificateSignatory,
  CERTIFICATE_TOKENS,
  certificateKindInfo,
  certificateTexts,
  certificateValues,
  missingTokens,
  printedSignatories,
  resolveTemplateText,
  unresolvedPlaceholders,
} from '@apg/shared';
import { api, errorMessage } from '../api.ts';
import { ConfirmDialog } from '../components/Dialog.tsx';
import { FileViewer } from '../components/FileViewer.tsx';
import { CertificateStatusText, LoadFailed, Shell, formatTimestamp, useLoad } from '../components/ui.tsx';
import { Link, useRouter } from '../router.tsx';
import { useToast } from '../toasts.tsx';
import { openCompletionCertificate } from './NewCertificateDialog.tsx';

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

function Editor({ initial }: { initial: CertificateEditorData }) {
  const toast = useToast();
  const { navigate } = useRouter();
  const [data, setData] = useState(initial);
  const { template, profile, settings, certificate, signatoryPresets } = data;
  const id = certificate.id;
  const kindInfo = certificateKindInfo(certificate.kind);
  const [issueDate, setIssueDate] = useState(initial.draft.issueDate);
  const [awardPeriod, setAwardPeriod] = useState(initial.draft.awardPeriod);
  const [awardTitle, setAwardTitle] = useState(initial.draft.awardTitle);
  const [recipientName, setRecipientName] = useState(initial.draft.recipientName);
  const [certificateNo, setCertificateNo] = useState(initial.draft.certificateNo);
  const [overrides, setOverrides] = useState<Record<string, string>>(initial.draft.overrides);
  const [signatories, setSignatories] = useState<CertificateSignatory[]>(initial.draft.signatories);
  const [selected, setSelected] = useState<string | null>(null);
  const [layout, setLayout] = useState<CertificateLayout | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [issuing, setIssuing] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [viewing, setViewing] = useState(false);
  const fontsReady = useTemplateFonts(initial);

  const values = useMemo(
    () => certificateValues(profile, settings, { issueDate, awardPeriod, awardTitle, certificateNo, recipientName }),
    [profile, settings, issueDate, awardPeriod, awardTitle, certificateNo, recipientName],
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
          body: { templateKey: template.key, texts, signatories: printed },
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
  }, [template.key, texts, printed]);

  // Save the draft by itself a moment after each edit.
  const draft = useMemo(
    () => JSON.stringify({ issueDate, awardPeriod, awardTitle, recipientName, certificateNo, overrides, signatories }),
    [issueDate, awardPeriod, awardTitle, recipientName, certificateNo, overrides, signatories],
  );
  const savedDraft = useRef(draft);
  const latestDraft = useRef(draft);
  latestDraft.current = draft;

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
    const targetId = key.startsWith('sig:') ? `sig-${key.split(':')[1]}-${key.split(':')[2]}` : `cf-${key}`;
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
  const mainFields = template.fields.filter((field) => field.group === 'main');
  const moreFields = template.fields.filter((field) => field.group !== 'main');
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
                <Undo2 />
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
      kicker={kindInfo.freeHand ? `Custom certificate · ${awardTitle || 'untitled'}` : kindInfo.label}
      title={displayName}
      description="Click any words on the certificate to change them. Changes save by themselves."
      toolbar={
        <>
          <span className={`save-state is-${saveState}`} role="status">
            {saveState === 'saving' ? 'Saving…' : saveState === 'unsaved' ? 'Unsaved changes' : saveState === 'error' ? "Couldn't save" : 'All changes saved'}
          </span>
          {certificate.internId ? (
            <Link to={`/interns/${certificate.internId}`} className="btn btn-outline">
              <ArrowLeft aria-hidden />
              Intern record
            </Link>
          ) : (
            <Link to="/certificates" className="btn btn-outline">
              <ArrowLeft aria-hidden />
              Certificates
            </Link>
          )}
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
          <div className="cert-canvas" style={{ ['--cert-ratio' as string]: ratio }}>
            {fontsReady && layout ? (
              <svg viewBox={`0 0 ${template.width} ${template.height}`} role="img" aria-label={`${kindInfo.label} for ${displayName}`}>
                <image href={template.backgroundUrl} x={0} y={0} width={template.width} height={template.height} preserveAspectRatio="none" />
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
              <div className="field">
                <label htmlFor="certificate-no">Certificate no.</label>
                <input id="certificate-no" className="input" value={certificateNo} onChange={(event) => setCertificateNo(event.target.value)} />
              </div>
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
              Tick who signs. The row spreads out by itself. Names and roles come from Settings; change them here for this certificate only.
            </p>
            <div className="signatory-list">
              {signatories.map((item, index) => {
                const preset = signatoryPresets.find((entry) => entry.key === item.key);
                const atLimit = !item.include && includedCount >= 4;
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
                        aria-label={`Show ${preset?.role ?? 'this signatory'} on the certificate`}
                      />
                      <span aria-hidden>{item.role || preset?.role}</span>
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
                    </div>
                    {item.include ? (
                      <div className="signatory-fields">
                        <input
                          id={`sig-${item.key}-name`}
                          className="input"
                          value={item.name}
                          placeholder={preset?.name || 'Type the name'}
                          aria-label={`${preset?.role ?? 'Signatory'}: name`}
                          onFocus={() => setSelected(`sig:${item.key}:name`)}
                          onChange={(event) => updateSignatory(item.key, { name: event.target.value })}
                        />
                        <input
                          id={`sig-${item.key}-role`}
                          className="input"
                          value={item.role}
                          placeholder={preset?.role}
                          aria-label={`${preset?.role ?? 'Signatory'}: role`}
                          onFocus={() => setSelected(`sig:${item.key}:role`)}
                          onChange={(event) => updateSignatory(item.key, { role: event.target.value })}
                        />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </Section>

          <Section title="Main text" hint="Name and statements">
            <div className="cert-fields">{mainFields.map(fieldEditor)}</div>
          </Section>
          <Section title="More text" hint="Titles, number, date line" defaultOpen={false}>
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
