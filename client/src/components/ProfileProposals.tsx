import { Info } from 'lucide-react';
import { useState } from 'react';
import {
  type InternRecord,
  type InternInternshipField,
  type ProfileProposal,
  type WorkDay,
  dayList,
  formatDateShort,
  formatHours,
  formatWorkDays,
  internshipText,
} from '@apg/shared';
import { api, errorMessage } from '../api.ts';
import { useToast } from '../toasts.tsx';

/** Sent on the window when HR answered from the bell, so an open record of that intern shows the change at once. */
export const RECORD_CHANGED_EVENT = 'apg:record-changed';

/** A value short enough for a button: "600 h", "Jun 29, 2026", "Mon–Sat". */
export function proposalShort(field: InternInternshipField, value: string): string {
  if (!value) return 'none';
  if (field === 'requiredHours') return `${formatHours(Number(value))} h`;
  if (field === 'startDate') return formatDateShort(value);
  return formatWorkDays(dayList(value.split(',')) as WorkDay[]) || 'none';
}

/** "Juan says their school requires 600 h of OJT; the record has 486 h." */
export function proposalSentence(firstName: string, proposal: ProfileProposal): string {
  const who = firstName || 'The intern';
  const sent = internshipText(proposal.field, proposal.value);
  const has = internshipText(proposal.field, proposal.current);
  if (proposal.field === 'requiredHours') return `${who} says their school requires ${sent} of OJT; the record has ${has}.`;
  if (proposal.field === 'startDate') return `${who} says their first day is ${sent}; the record has ${has}.`;
  return `${who} says they report ${sent}; the record has ${has}.`;
}

/** Use the intern's answer (the record takes it) or keep the record as it is. */
export async function answerProposal(internId: number, proposal: ProfileProposal, use: boolean): Promise<InternRecord> {
  const record = await api<InternRecord>(`/interns/${internId}/proposals/${proposal.id}`, { method: 'POST', body: { use } });
  window.dispatchEvent(new CustomEvent(RECORD_CHANGED_EVENT, { detail: record }));
  return record;
}

/** The two buttons, with the values on them so the choice is plain: "Use 600 h" and "Keep 486 h". */
export function ProposalButtons({
  internId,
  proposal,
  onAnswered,
  small = true,
}: {
  internId: number;
  proposal: ProfileProposal;
  onAnswered: (record: InternRecord | null, use: boolean) => void;
  small?: boolean;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function answer(use: boolean) {
    setBusy(true);
    try {
      const record = await answerProposal(internId, proposal, use);
      toast(use ? `Record updated: ${proposalShort(proposal.field, proposal.value)}.` : `Kept ${proposalShort(proposal.field, proposal.current)}.`);
      onAnswered(record, use);
    } catch (error) {
      toast(errorMessage(error), 'error');
      onAnswered(null, use);
    } finally {
      setBusy(false);
    }
  }
  const size = small ? ' btn-small' : '';
  return (
    <span className="proposal-actions">
      <button type="button" className={`btn btn-primary${size}`} disabled={busy} onClick={() => void answer(true)}>
        Use {proposalShort(proposal.field, proposal.value)}
      </button>
      <button type="button" className={`btn btn-outline${size}`} disabled={busy} onClick={() => void answer(false)}>
        Keep {proposalShort(proposal.field, proposal.current)}
      </button>
    </span>
  );
}

/** On the intern's OJT details: each answer from their link that differs from the record, with Use and Keep. */
export function ProposalNotices({ record, onRecord }: { record: InternRecord; onRecord: (record: InternRecord) => void }) {
  if (!record.proposals.length) return null;
  return (
    <div className="proposal-notices">
      {record.proposals.map((proposal) => (
        <div key={proposal.id} className="notice is-warning proposal-notice" role="status">
          <Info aria-hidden />
          <span className="proposal-text">
            {proposalSentence(record.profile.firstName, proposal)} <span className="proposal-from">Sent through their intern link.</span>
          </span>
          <ProposalButtons
            internId={record.id}
            proposal={proposal}
            // Already answered elsewhere (another HR account, or the bell): show the record as it is now.
            onAnswered={(next) => (next ? onRecord(next) : void api<InternRecord>(`/interns/${record.id}`).then(onRecord).catch(() => {}))}
          />
        </div>
      ))}
    </div>
  );
}
