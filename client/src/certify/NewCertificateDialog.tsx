import { Plus, Search, UserPlus, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  type CertificateKind,
  type CertificateMember,
  type CertificateSummary,
  type CertifyIntern,
  type TemplateChoice,
  certificateKindInfo,
  monthYear,
  tidyName,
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

/** What a new certificate starts from: one of the designs, or a saved template. */
export interface Starter {
  kind: CertificateKind;
  templateKey: string;
  /** Shown as the dialog's title. */
  name: string;
  /** A group design: a group name and its members instead of one person. */
  members: boolean;
  savedTemplateId?: number;
  awardTitle?: string;
}

type Props = {
  onClose: () => void;
  /** Starting several at once (not for custom certificates): what to do with the ones started. */
  onBatchDone?: (certificates: CertificateSummary[], created: number) => void;
} & (
  | { starter: Starter; copyFrom?: undefined }
  | { /** "Make a copy": same type, layout, text changes and signatories, for someone else. */ copyFrom: CertificateSummary; starter?: undefined }
);

/**
 * Members of a group: interns ticked from the list, plus names typed in for people who are not on it. Shared by the
 * New certificate dialog and the editor.
 */
export function MembersPicker({
  members,
  onChange,
  interns,
  onRetry,
}: {
  members: CertificateMember[];
  onChange: (members: CertificateMember[]) => void;
  interns: ReturnType<typeof useLoad<CertifyIntern[]>>['result'];
  onRetry: () => void;
}) {
  const [query, setQuery] = useState('');
  const [typed, setTyped] = useState('');
  const ticked = new Set(members.filter((member) => member.internId).map((member) => member.internId));
  const candidates = useMemo(() => {
    if (interns.state !== 'ready') return [];
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return interns.data
      .filter((intern) => !intern.archived)
      .filter((intern) => words.every((word) => `${intern.fullName} ${intern.employeeId}`.toLowerCase().includes(word)))
      .sort((a, b) => a.sortName.localeCompare(b.sortName));
  }, [interns, query]);

  const toggle = (intern: CertifyIntern, on: boolean) =>
    onChange(on ? [...members, { internId: intern.id, name: intern.fullName }] : members.filter((member) => member.internId !== intern.id));
  const addTyped = () => {
    const name = tidyName(typed, 'person');
    if (!name) return;
    if (!members.some((member) => member.name.toLowerCase() === name.toLowerCase())) onChange([...members, { internId: null, name }]);
    setTyped('');
  };

  return (
    <div className="members-picker">
      {members.length ? (
        <ul className="member-chips" aria-label="Members">
          {members.map((member) => (
            <li key={member.internId ? `i${member.internId}` : `n${member.name}`} className={`member-chip${member.internId ? '' : ' is-typed'}`}>
              <span>{member.name}</span>
              <button
                type="button"
                aria-label={`Remove ${member.name}`}
                title="Remove"
                onClick={() => onChange(members.filter((other) => other !== member))}
              >
                <X aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="field-hint">No members yet. Tick interns below, or type a name that is not on the list.</p>
      )}
      <label className="search">
        <span className="visually-hidden">Search interns</span>
        <Search aria-hidden />
        <input className="input" type="search" placeholder="Search a name or employee ID" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {interns.state === 'failed' ? <LoadFailed error={interns.error} onRetry={onRetry} /> : null}
      <div className="intern-options is-short" role="group" aria-label="Interns">
        {candidates.map((intern) => (
          <label key={intern.id} className={`intern-option${ticked.has(intern.id) ? ' is-selected' : ''}`}>
            <input type="checkbox" checked={ticked.has(intern.id)} onChange={(event) => toggle(intern, event.target.checked)} />
            <span className="intern-option-name">{intern.fullName}</span>
            {intern.employeeId ? <span className="employee-id tabular">{intern.employeeId}</span> : null}
          </label>
        ))}
        {interns.state === 'ready' && candidates.length === 0 ? <p className="field-hint">No intern matches.</p> : null}
      </div>
      <div className="member-add">
        <label className="visually-hidden" htmlFor="member-typed">
          Someone not on the list
        </label>
        <input
          id="member-typed"
          className="input"
          placeholder="Not on the list? Type their name"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              addTyped();
            }
          }}
        />
        <button type="button" className="btn btn-outline btn-small" onClick={addTyped} disabled={!typed.trim()}>
          <UserPlus aria-hidden />
          Add
        </button>
      </div>
    </div>
  );
}

/** Who receives a new certificate (and its period or title): the last step before the editor opens. */
export function NewCertificateDialog({ onClose, starter, copyFrom, onBatchDone }: Props) {
  const { navigate } = useRouter();
  const designs = useLoad((signal) => api<TemplateChoice[]>('/certificate-templates', { signal }), [], 'certify-designs');
  const kind = starter ? starter.kind : copyFrom!.kind;
  const info = certificateKindInfo(kind);
  const group = starter
    ? starter.members
    : designs.result.state === 'ready' && Boolean(designs.result.data.find((item) => item.key === copyFrom!.templateKey)?.members);
  const [selected, setSelected] = useState<number | null>(null);
  const [picked, setPicked] = useState<Set<number>>(() => new Set());
  const [recipientMode, setRecipientMode] = useState<'intern' | 'other'>('intern');
  const [recipientName, setRecipientName] = useState('');
  const [members, setMembers] = useState<CertificateMember[]>([]);
  const [awardTitle, setAwardTitle] = useState(copyFrom?.awardTitle ?? starter?.awardTitle ?? '');
  const [query, setQuery] = useState('');
  const [period, setPeriod] = useState(() => monthYear(todayIso()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);

  const interns = useLoad((signal) => api<CertifyIntern[]>('/interns', { signal }), []);
  const forIntern = !group && (!info.freeHand || recipientMode === 'intern');
  const canBatch = Boolean(onBatchDone) && !copyFrom && !info.freeHand;
  // Ticks, not a mode switch: one ticked intern opens the editor, two or more start one certificate each.
  const multi = canBatch;
  const batch = multi && picked.size > 1;
  const title = starter ? starter.name : 'Make a copy';

  const candidates = useMemo(() => {
    if (interns.result.state !== 'ready') return [];
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return interns.result.data
      .filter((intern) => !intern.archived)
      .filter((intern) => words.every((word) => `${intern.fullName} ${intern.employeeId}`.toLowerCase().includes(word)))
      .sort((a, b) => a.sortName.localeCompare(b.sortName));
  }, [interns.result, query]);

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
    const one = multi ? [...picked][0] ?? null : selected;
    if (info.freeHand && !awardTitle.trim()) return setError({ message: 'Type the award or event, for example "Mr. Valentine".', field: 'awardTitle' });
    if (info.award && !info.freeHand && !period.trim()) return setError({ message: 'Enter the award period, for example November 2026.', field: 'period' });
    if (group && !recipientName.trim()) return setError({ message: 'Type the name of the group.', field: 'recipientName' });
    if (forIntern && !one) return setError({ message: multi ? 'Tick who receives it.' : 'Choose who receives it.', field: 'intern' });
    if (!group && !forIntern && !recipientName.trim()) return setError({ message: 'Type the name or group to print.', field: 'recipientName' });
    setBusy(true);
    setError(null);
    try {
      const certificate = await api<CertificateSummary>(copyFrom ? `/certificates/${copyFrom.id}/copy` : '/certificates', {
        method: 'POST',
        body: {
          kind,
          internId: forIntern ? one : null,
          recipientName: forIntern ? undefined : tidyName(recipientName, group ? 'title' : 'person'),
          awardTitle: info.freeHand ? tidyName(awardTitle, 'title') : undefined,
          templateKey: starter?.templateKey,
          savedTemplateId: starter?.savedTemplateId,
          awardPeriod: info.award && !info.freeHand ? period : undefined,
          members: group ? members : undefined,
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
      title={title}
      description={
        copyFrom
          ? `Same text and signatories as ${copyFrom.internName}'s. Choose who receives this one.`
          : group
            ? 'Name the group and add its members. Their names fill in by themselves.'
            : 'Choose who receives it. Their details fill in by themselves.'
      }
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void create()} disabled={busy}>
            {batch ? (busy ? 'Starting…' : `Make ${picked.size || ''} ${picked.size === 1 ? 'certificate' : 'certificates'}`.replace('  ', ' ')) : busy ? 'Opening…' : 'Open in editor'}
          </button>
        </>
      }
    >
      {info.freeHand || info.award ? (
        <div className="new-cert-fields">
          {info.freeHand ? (
            <div className="field">
              <label htmlFor="award-title">Award or event</label>
              <input
                id="award-title"
                className="input"
                placeholder='e.g. "Mr. Valentine" or "Best Team of the Year"'
                value={awardTitle}
                aria-invalid={error?.field === 'awardTitle'}
                onChange={(event) => setAwardTitle(event.target.value)}
                onBlur={() => setAwardTitle((value) => tidyName(value, 'title'))}
              />
              {fieldError('awardTitle')}
            </div>
          ) : (
            <div className="field">
              <label htmlFor="award-period">Award period</label>
              <input id="award-period" className="input" value={period} onChange={(event) => setPeriod(event.target.value)} aria-invalid={error?.field === 'period'} />
              {fieldError('period')}
            </div>
          )}
          {group ? (
            <div className="field">
              <label htmlFor="group-name">Group name</label>
              <input
                id="group-name"
                className="input"
                placeholder="e.g. Team Alpha"
                value={recipientName}
                aria-invalid={error?.field === 'recipientName'}
                onChange={(event) => setRecipientName(event.target.value)}
                onBlur={() => setRecipientName((value) => tidyName(value, 'title'))}
              />
              {fieldError('recipientName')}
            </div>
          ) : null}
        </div>
      ) : null}

      {group ? (
        <fieldset className="intern-picker">
          <legend className="section-label">Members</legend>
          <MembersPicker members={members} onChange={setMembers} interns={interns.result} onRetry={interns.reload} />
          {fieldError('members')}
        </fieldset>
      ) : (
        <fieldset className="intern-picker">
          <legend className="section-label">Who receives it</legend>
          {info.freeHand ? (
            <div className="picker-modes">
              <Segmented
                label="Who receives it"
                value={recipientMode}
                onChange={(value) => {
                  setRecipientMode(value);
                  setError(null);
                }}
                options={[
                  { value: 'intern', label: 'An intern' },
                  { value: 'other', label: 'Someone else' },
                ]}
              />
            </div>
          ) : multi ? (
            <p className="field-hint picker-hint">Tick one intern, or several to make one certificate each.</p>
          ) : null}

          {forIntern ? (
            <>
              <div className="picker-search">
                <label className="search">
                  <span className="visually-hidden">Search interns</span>
                  <Search aria-hidden />
                  <input className="input" type="search" placeholder="Search a name or employee ID" value={query} onChange={(event) => setQuery(event.target.value)} autoFocus />
                </label>
                {multi ? (
                  <span className="pick-tools">
                    <span className="field-hint tabular">{picked.size} ticked</span>
                    <button type="button" className="btn btn-text btn-small" onClick={() => setPicked(new Set(candidates.map((intern) => intern.id)))}>
                      <Plus aria-hidden />
                      All shown
                    </button>
                    {picked.size ? (
                      <button type="button" className="btn btn-text btn-small" onClick={() => setPicked(new Set())}>
                        Clear
                      </button>
                    ) : null}
                  </span>
                ) : null}
              </div>
              {interns.result.state === 'failed' ? <LoadFailed error={interns.result.error} onRetry={interns.reload} /> : null}
              <div className="intern-options" role={multi ? 'group' : 'radiogroup'} aria-label="Intern" aria-invalid={error?.field === 'intern'}>
                {candidates.map((intern) => {
                  const on = multi ? picked.has(intern.id) : selected === intern.id;
                  return (
                    <label key={intern.id} className={`intern-option${on ? ' is-selected' : ''}`}>
                      {multi ? (
                        <input
                          type="checkbox"
                          checked={on}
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
                        <input type="radio" name="certificate-intern" checked={on} onChange={() => setSelected(intern.id)} />
                      )}
                      <span className="intern-option-name">{intern.fullName}</span>
                      {intern.employeeId ? <span className="employee-id tabular">{intern.employeeId}</span> : null}
                      {kind === 'completion' && intern.coc ? <span className="status is-success">Has one</span> : null}
                      {/* It can be prepared, but issuing waits for the intern's Google reviews (checked in Onboard). */}
                      {kind === 'completion' && !intern.coc && intern.reviewsHold ? (
                        <span className="status is-warning" title="It can be prepared now; issuing waits until the reviews are checked in Onboard">
                          Google reviews {intern.reviewsHold.done} of {intern.reviewsHold.total}
                        </span>
                      ) : null}
                    </label>
                  );
                })}
                {interns.result.state === 'ready' && candidates.length === 0 ? <p className="field-hint">No intern matches.</p> : null}
              </div>
              {fieldError('intern')}
            </>
          ) : (
            <div className="field">
              <label htmlFor="recipient-name">Name to print</label>
              <input
                id="recipient-name"
                className="input"
                placeholder="e.g. Juan Dela Cruz"
                value={recipientName}
                aria-invalid={error?.field === 'recipientName'}
                onChange={(event) => setRecipientName(event.target.value)}
                onBlur={() => setRecipientName((value) => tidyName(value, 'person'))}
                autoFocus
              />
              {fieldError('recipientName')}
            </div>
          )}
        </fieldset>
      )}

      {error && !['awardTitle', 'intern', 'recipientName', 'period', 'members'].includes(error.field ?? '') ? (
        <p className="field-error" role="alert" style={{ marginTop: 10 }}>
          {error.message}
        </p>
      ) : null}
    </Dialog>
  );
}
