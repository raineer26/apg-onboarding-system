import { Award, FileBadge, Search, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  CERTIFICATE_KINDS,
  type CertificateKind,
  type CertificateSummary,
  type InternSummary,
  INTERNSHIP_STATUS_LABEL,
  type TemplateChoice,
  monthYear,
  todayIso,
} from '@apg/shared';
import { ApiError, api, errorMessage } from '../api.ts';
import { Dialog } from '../components/Dialog.tsx';
import { LoadFailed, Segmented, useLoad } from '../components/ui.tsx';
import { useRouter } from '../router.tsx';

/** Opens the intern's Certificate of Completion in the editor, starting it if it does not exist yet. */
export async function openCompletionCertificate(internId: number, navigate: (to: string) => void) {
  const certificate = await api<CertificateSummary>('/certificates', { method: 'POST', body: { internId, kind: 'completion' } });
  navigate(`/certificates/${certificate.id}`);
}

interface Props {
  onClose: () => void;
  /** Fixed intern (from their record); otherwise HR picks one. */
  internId?: number;
  initialKind?: CertificateKind;
  /** From an intern's record: awards and custom only (the Completion certificate has its own button there). */
  awardsOnly?: boolean;
  /** "Make a copy": the new certificate takes this one's type, layout, text edits and signatories. */
  copyFrom?: CertificateSummary;
  /** When given, HR can also start the same certificate for several interns at once (Certificates page). */
  onBatchDone?: (certificates: CertificateSummary[], created: number) => void;
}

const KIND_ICON: Record<CertificateKind, typeof Award> = {
  completion: FileBadge,
  best_listing: Award,
  best_inquiries: Award,
  custom: Sparkles,
};

export function NewCertificateDialog({ onClose, internId, initialKind, awardsOnly, copyFrom, onBatchDone }: Props) {
  const { navigate } = useRouter();
  const kinds = CERTIFICATE_KINDS.filter((kind) => !awardsOnly || kind.key !== 'completion');
  const [kind, setKind] = useState<CertificateKind>(
    copyFrom ? copyFrom.kind : initialKind && kinds.some((k) => k.key === initialKind) ? initialKind : kinds[0].key,
  );
  const info = CERTIFICATE_KINDS.find((item) => item.key === kind)!;
  const [selected, setSelected] = useState<number | null>(internId ?? null);
  const [several, setSeveral] = useState(false);
  const [picked, setPicked] = useState<Set<number>>(() => new Set());
  const [recipientMode, setRecipientMode] = useState<'intern' | 'other'>('intern');
  const [recipientName, setRecipientName] = useState('');
  const [awardTitle, setAwardTitle] = useState(copyFrom?.awardTitle ?? '');
  const [layoutKey, setLayoutKey] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [period, setPeriod] = useState(() => monthYear(todayIso()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);

  const interns = useLoad((signal) => api<InternSummary[]>('/interns', { signal }), []);
  const layouts = useLoad((signal) => api<TemplateChoice[]>('/certificate-templates?kind=custom', { signal }), []);
  const customLayouts = layouts.result.state === 'ready' ? layouts.result.data : [];
  const chosenLayout = layoutKey ?? customLayouts.find((item) => item.default)?.key ?? customLayouts[0]?.key ?? null;
  const forIntern = !info.freeHand || recipientMode === 'intern';
  const canBatch = Boolean(onBatchDone) && !internId && !copyFrom && !info.freeHand;
  const batch = canBatch && several;

  const candidates = useMemo(() => {
    if (interns.result.state !== 'ready') return [];
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return interns.result.data
      .filter((intern) => !intern.archived)
      .filter((intern) => words.every((word) => `${intern.fullName} ${intern.school}`.toLowerCase().includes(word)))
      .sort((a, b) => {
        // Finished interns first for a Certificate of Completion.
        if (kind === 'completion') {
          const af = a.internshipStatus === 'finished' ? 0 : 1;
          const bf = b.internshipStatus === 'finished' ? 0 : 1;
          if (af !== bf) return af - bf;
        }
        return a.sortName.localeCompare(b.sortName);
      });
  }, [interns.result, query, kind]);
  const fixedIntern = internId && interns.result.state === 'ready' ? interns.result.data.find((intern) => intern.id === internId) : undefined;

  async function createSeveral() {
    if (!picked.size) return setError({ message: 'Tick at least one intern.', field: 'intern' });
    if (info.award && !period.trim()) return setError({ message: 'Enter the award period, for example November 2026.', field: 'period' });
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ certificates: CertificateSummary[]; created: number }>('/certificates/batch', {
        method: 'POST',
        body: { kind, internIds: [...picked], awardPeriod: info.award ? period : undefined },
      });
      onBatchDone?.(result.certificates, result.created);
      onClose();
    } catch (err) {
      setError({ message: errorMessage(err), field: err instanceof ApiError ? err.field : undefined });
      setBusy(false);
    }
  }

  async function create() {
    if (batch) return createSeveral();
    if (info.freeHand && !awardTitle.trim()) return setError({ message: 'Type the award or event, for example "Mr. Valentine".', field: 'awardTitle' });
    if (forIntern && !selected) return setError({ message: 'Choose an intern.', field: 'intern' });
    if (!forIntern && !recipientName.trim()) return setError({ message: 'Type the name or group to print.', field: 'recipientName' });
    if (info.award && !info.freeHand && !period.trim()) return setError({ message: 'Enter the award period, for example November 2026.', field: 'period' });
    setBusy(true);
    setError(null);
    try {
      const certificate = await api<CertificateSummary>(copyFrom ? `/certificates/${copyFrom.id}/copy` : '/certificates', {
        method: 'POST',
        body: {
          kind,
          internId: forIntern ? selected : null,
          recipientName: forIntern ? undefined : recipientName,
          awardTitle: info.freeHand ? awardTitle : undefined,
          templateKey: info.freeHand && !copyFrom ? chosenLayout : undefined,
          awardPeriod: info.award && !info.freeHand ? period : undefined,
        },
      });
      navigate(`/certificates/${certificate.id}`);
    } catch (err) {
      setError({ message: errorMessage(err), field: err instanceof ApiError ? err.field : undefined });
      setBusy(false);
    }
  }

  const fieldError = (field: string) =>
    error?.field === field ? (
      <span className="field-error" role="alert">
        {error.message}
      </span>
    ) : null;

  return (
    <Dialog
      title={copyFrom ? 'Make a copy' : awardsOnly ? 'New award or custom certificate' : 'New certificate'}
      description={
        copyFrom
          ? `A new ${info.freeHand ? 'custom certificate' : info.label} with the same text changes and signatories as ${copyFrom.internName}'s. Choose who receives it.`
          : fixedIntern
            ? `For ${fixedIntern.fullName}`
            : 'Pick what to make. The editor opens with everything filled in, ready to check.'
      }
      size="wide"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void create()} disabled={busy}>
            {batch
              ? busy
                ? 'Starting…'
                : `Start ${picked.size || ''} ${picked.size === 1 ? 'certificate' : 'certificates'}`.replace('  ', ' ')
              : busy
                ? 'Opening…'
                : 'Open in editor'}
          </button>
        </>
      }
    >
      {copyFrom ? null : (
      <fieldset className="kind-picker">
        <legend className="section-label">1. Certificate</legend>
        <div className="kind-options">
          {kinds.map((item) => {
            const Icon = KIND_ICON[item.key];
            return (
              <label key={item.key} className={`kind-option${kind === item.key ? ' is-selected' : ''}`}>
                <input type="radio" name="certificate-kind" value={item.key} checked={kind === item.key} onChange={() => { setKind(item.key); setError(null); }} />
                <Icon aria-hidden />
                <span className="kind-name">{item.label}</span>
                <span className="kind-desc">{item.description}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
      )}

      {info.freeHand ? (
        <fieldset className="intern-picker">
          <legend className="section-label">{copyFrom ? 'Award or event' : '2. Layout and title'}</legend>
          {copyFrom ? null : (
          <div className="layout-options">
            {layouts.result.state === 'failed' ? <LoadFailed error={layouts.result.error} onRetry={layouts.reload} /> : null}
            {customLayouts.map((item) => (
              <label key={item.key} className={`kind-option${chosenLayout === item.key ? ' is-selected' : ''}`}>
                <input type="radio" name="certificate-layout" checked={chosenLayout === item.key} onChange={() => setLayoutKey(item.key)} />
                <Sparkles aria-hidden />
                <span className="kind-name">{item.name}</span>
                <span className="kind-desc">{item.description}</span>
              </label>
            ))}
          </div>
          )}
          <div className="field" style={{ marginTop: copyFrom ? 0 : 12 }}>
            <label htmlFor="award-title">Award or event</label>
            <input
              id="award-title"
              className="input"
              placeholder='e.g. "Mr. Valentine" or "Mr. and Ms. APG"'
              value={awardTitle}
              aria-invalid={error?.field === 'awardTitle'}
              onChange={(event) => setAwardTitle(event.target.value)}
            />
            {fieldError('awardTitle')}
            <span className="field-hint">{copyFrom ? 'Change it for the next event, e.g. "Mr. Valentine 2027".' : 'It starts with sample words that you replace in the editor.'}</span>
          </div>
        </fieldset>
      ) : null}

      {info.award && !info.freeHand ? (
        <div className="field" style={{ maxWidth: 320, marginTop: 14 }}>
          <label htmlFor="award-period">Award period</label>
          <input id="award-period" className="input" value={period} onChange={(event) => setPeriod(event.target.value)} aria-invalid={error?.field === 'period'} />
          {fieldError('period')}
          <span className="field-hint">For example "November 2026". Used to group awards.</span>
        </div>
      ) : null}

      {!internId ? (
        <fieldset className="intern-picker">
          <legend className="section-label">{copyFrom ? 'Who receives it' : info.freeHand ? '3. Who receives it' : '2. Intern'}</legend>
          {kind === 'completion' && !copyFrom ? (
            <p className="field-hint intern-picker-note">
              {batch
                ? 'Each intern has one Certificate of Completion. Ones started before are kept as they are.'
                : 'Each intern has one Certificate of Completion. If it was started before, it opens where it was left.'}
            </p>
          ) : null}
          {info.freeHand ? (
            <Segmented
              label="Who receives it"
              value={recipientMode}
              onChange={(value) => setRecipientMode(value)}
              options={[
                { value: 'intern', label: 'An intern' },
                { value: 'other', label: 'Someone else or a group' },
              ]}
            />
          ) : null}
          {canBatch ? (
            <Segmented
              label="How many interns"
              value={several ? 'several' : 'one'}
              onChange={(value) => {
                setSeveral(value === 'several');
                setError(null);
              }}
              options={[
                { value: 'one', label: 'One intern' },
                { value: 'several', label: 'Several interns' },
              ]}
            />
          ) : null}
          {forIntern ? (
            <>
              <label className="search" style={{ maxWidth: 'none', marginTop: info.freeHand || canBatch ? 10 : 0 }}>
                <span className="visually-hidden">Search interns</span>
                <Search aria-hidden />
                <input className="input" type="search" placeholder="Search by name or school" value={query} onChange={(event) => setQuery(event.target.value)} />
              </label>
              {interns.result.state === 'failed' ? <LoadFailed error={interns.result.error} onRetry={interns.reload} /> : null}
              {batch ? (
                <div className="pick-tools">
                  <span className="field-hint tabular">{picked.size} ticked</span>
                  {kind === 'completion' ? (
                    <button
                      type="button"
                      className="btn btn-text btn-small"
                      onClick={() => setPicked(new Set(candidates.filter((intern) => intern.internshipStatus === 'finished').map((intern) => intern.id)))}
                    >
                      Tick finished interns
                    </button>
                  ) : null}
                  <button type="button" className="btn btn-text btn-small" onClick={() => setPicked(new Set(candidates.map((intern) => intern.id)))}>
                    Tick all shown
                  </button>
                  {picked.size ? (
                    <button type="button" className="btn btn-text btn-small" onClick={() => setPicked(new Set())}>
                      Clear
                    </button>
                  ) : null}
                </div>
              ) : null}
              <div className="intern-options" role={batch ? 'group' : 'radiogroup'} aria-label="Intern" aria-invalid={error?.field === 'intern'}>
                {candidates.map((intern) => (
                  <label key={intern.id} className={`intern-option${(batch ? picked.has(intern.id) : selected === intern.id) ? ' is-selected' : ''}`}>
                    {batch ? (
                      <input
                        type="checkbox"
                        checked={picked.has(intern.id)}
                        onChange={(event) =>
                          setPicked((current) => {
                            const next = new Set(current);
                            if (event.target.checked) next.add(intern.id);
                            else next.delete(intern.id);
                            return next;
                          })
                        }
                      />
                    ) : (
                      <input type="radio" name="certificate-intern" checked={selected === intern.id} onChange={() => setSelected(intern.id)} />
                    )}
                    <span className="intern-option-name">{intern.fullName}</span>
                    <span className="intern-option-meta">{intern.school || 'School not set'}</span>
                    <span className={`status ${intern.internshipStatus === 'finished' ? 'is-success' : intern.internshipStatus === 'ongoing' ? 'is-gold' : ''}`}>
                      {INTERNSHIP_STATUS_LABEL[intern.internshipStatus]}
                    </span>
                  </label>
                ))}
                {interns.result.state === 'ready' && candidates.length === 0 ? <p className="field-hint">No current intern matches.</p> : null}
              </div>
              {fieldError('intern')}
            </>
          ) : (
            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor="recipient-name">Name or group to print</label>
              <input
                id="recipient-name"
                className="input"
                placeholder="e.g. Juan Dela Cruz, or Group 1"
                value={recipientName}
                aria-invalid={error?.field === 'recipientName'}
                onChange={(event) => setRecipientName(event.target.value)}
              />
              {fieldError('recipientName')}
            </div>
          )}
        </fieldset>
      ) : null}


      {error && !['awardTitle', 'intern', 'recipientName', 'period'].includes(error.field ?? '') ? (
        <p className="field-error" role="alert" style={{ marginTop: 10 }}>
          {error.message}
        </p>
      ) : null}
    </Dialog>
  );
}
