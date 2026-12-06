import { CircleAlert, ExternalLink, Eye, LockKeyhole, MapPin, Undo2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { type FileInfo, type InternRecord, type InternReview, REVIEWS_OPEN_PERCENT, REVIEW_STATUS_LABEL, type ReviewStatus } from '@apg/shared';
import { api, errorMessage } from '../api.ts';
import { formatTimestamp } from '../components/ui.tsx';
import { useSession } from '../session.tsx';
import { useToast } from '../toasts.tsx';

const STATUS_CLASS: Record<ReviewStatus, string> = {
  none: ' is-muted',
  sent: ' is-warning',
  verified: ' is-success',
  not_found: ' is-danger',
  waived: ' is-gold',
};

type Action = 'verify' | 'not_found' | 'waive' | 'undo';

/** One place: what the intern sent (the review's link, a screenshot), where it stands, and HR's answer. */
function ReviewRow({
  record,
  item,
  onRecord,
  onView,
}: {
  record: InternRecord;
  item: InternReview;
  onRecord: (record: InternRecord) => void;
  onView: (viewing: { file: FileInfo; title: string }) => void;
}) {
  const toast = useToast();
  const { user } = useSession();
  const admin = user?.role === 'admin';
  // "Not found" and "Waive" ask for a few words first, in place.
  const [asking, setAsking] = useState<'not_found' | 'waive' | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const id = `review-${item.place.id}`;

  async function act(action: Action, words = '') {
    setBusy(true);
    setError('');
    try {
      onRecord(await api<InternRecord>(`/interns/${record.id}/reviews/${item.place.id}`, { method: 'POST', body: { action, note: words, sentAt: item.sentAt ?? '' } }));
      setAsking(null);
      setNote('');
      toast(
        action === 'verify'
          ? `Verified the review of ${item.place.name}.`
          : action === 'not_found'
            ? `${record.profile.firstName || 'The intern'} will see on their link page that it was not found.`
            : action === 'waive'
              ? `Waived the review of ${item.place.name}.`
              : 'Back to be checked.',
      );
    } catch (err) {
      // Asked in place: the reason shows under the box. Otherwise it is a message.
      if (asking) setError(errorMessage(err));
      else toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (asking === 'waive' && !note.trim()) return setError('Say why it is waived, in a few words.');
    void act(asking!, note.trim());
  }

  const checked = item.checkedBy ? `${item.checkedBy}${item.checkedAt ? `, ${formatTimestamp(item.checkedAt)}` : ''}` : '';
  return (
    <div className="doc-row review-row">
      <div className="doc-main">
        <div className="doc-title">
          <MapPin aria-hidden />
          <h3>{item.place.name}</h3>
          <span className={`status${STATUS_CLASS[item.status]}`}>{REVIEW_STATUS_LABEL[item.status]}</span>
        </div>
        {item.link || item.screenshot ? (
          <p className="review-links">
            {item.link ? (
              <a href={item.link} target="_blank" rel="noopener noreferrer" title="Opens their review on Google Maps in a new tab">
                <ExternalLink aria-hidden />
                Open review
              </a>
            ) : null}
            {item.screenshot ? (
              <button type="button" className="link-button" onClick={() => onView({ file: item.screenshot!, title: `Review of ${item.place.name} (screenshot)` })}>
                <Eye aria-hidden />
                Screenshot
              </button>
            ) : null}
          </p>
        ) : null}
        <p className="doc-hint">
          {item.status === 'none'
            ? 'Nothing sent yet.'
            : [
                item.sentAt ? `Sent ${formatTimestamp(item.sentAt)}` : '',
                item.status === 'verified' ? `Verified by ${checked}` : '',
                item.status === 'not_found' ? `Not found by ${checked}${item.note ? `: ${item.note}` : ''}. The intern can send it again.` : '',
                item.status === 'waived' ? `Waived by ${checked}: ${item.note}` : '',
              ]
                .filter(Boolean)
                .join(' · ')}
        </p>
        {item.sameLinkAs.length ? (
          <p className="notice is-warning review-twin" role="status">
            <CircleAlert />
            <span>
              {item.sameLinkAs.join(' and ')} sent this same link. A review belongs to one person: check whose name is on it.
            </span>
          </p>
        ) : null}
        {asking ? (
          <form className="review-ask" onSubmit={submit} noValidate>
            <label htmlFor={`${id}-note`}>{asking === 'waive' ? 'Why is it waived?' : 'What should the intern know? (optional)'}</label>
            <div className="review-ask-row">
              <input
                id={`${id}-note`}
                className="input"
                value={note}
                maxLength={200}
                autoFocus
                placeholder={asking === 'waive' ? 'e.g. The review does not show on Google yet' : 'e.g. The link opens another place'}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? `${id}-error` : undefined}
                onChange={(event) => {
                  setNote(event.target.value);
                  setError('');
                }}
              />
              <button type="submit" className="btn btn-primary btn-small" disabled={busy}>
                {busy ? 'Saving…' : asking === 'waive' ? 'Waive' : 'Mark not found'}
              </button>
              <button
                type="button"
                className="btn btn-text btn-small"
                disabled={busy}
                onClick={() => {
                  setAsking(null);
                  setError('');
                }}
              >
                Cancel
              </button>
            </div>
            {error ? (
              <span id={`${id}-error`} className="field-error" role="alert">
                {error}
              </span>
            ) : null}
          </form>
        ) : null}
      </div>
      {asking ? null : (
        <div className="doc-actions">
          {item.status === 'sent' || item.status === 'not_found' ? (
            <button type="button" className="btn btn-primary btn-small" onClick={() => void act('verify')} disabled={busy} title="You opened the link and saw their review on Google Maps">
              Verified
            </button>
          ) : null}
          {item.status === 'sent' ? (
            <button type="button" className="btn btn-outline btn-small" onClick={() => setAsking('not_found')} disabled={busy}>
              Not found
            </button>
          ) : null}
          {admin && (item.status === 'none' || item.status === 'sent' || item.status === 'not_found') ? (
            <button type="button" className="btn btn-text btn-small" onClick={() => setAsking('waive')} disabled={busy} title="Let this one go, with a reason (admins)">
              Waive
            </button>
          ) : null}
          {item.status === 'verified' || (item.status === 'waived' && admin) ? (
            <button type="button" className="btn btn-text btn-small" onClick={() => void act('undo')} disabled={busy} title="Put it back to be checked">
              <Undo2 aria-hidden />
              Undo
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}

/**
 * On OJT details: the Google reviews asked for before the Certificate of Completion, one row per place in Settings.
 * It stays on the record afterwards (and in Past interns) with what was sent and who checked it. Hidden for an intern
 * who was never asked and sent nothing (the rule is off, or their certificate was already on record).
 */
export function GoogleReviewsCard({
  record,
  onRecord,
  onView,
}: {
  record: InternRecord;
  onRecord: (record: InternRecord) => void;
  onView: (viewing: { file: FileInfo; title: string }) => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const reviews = record.reviews;
  const begun = reviews.items.some((item) => item.status !== 'none');
  /** Something the intern sent keeps the step open, so it cannot be closed again. */
  const sentSomething = reviews.items.some((item) => item.status === 'sent' || item.status === 'verified' || item.status === 'not_found');
  const noHours = !record.profile.requiredHours;
  if (!reviews.items.length || (!reviews.asked && !begun)) return null;

  async function setOpen(open: boolean) {
    setBusy(true);
    try {
      onRecord(await api<InternRecord>(`/interns/${record.id}/reviews/open`, { method: 'POST', body: { open } }));
      toast(open ? 'The Google reviews step is open on their intern link now.' : 'Closed again: it opens by itself at 90% of the hours.');
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="reviews-card" aria-labelledby="reviews-heading">
      <div className="doc-group-head">
        <h3 className="doc-group-title" id="reviews-heading">
          Google reviews
        </h3>
        <div className="reviews-state">
          {!reviews.asked ? (
            <span className="doc-hint">Not asked now: a Certificate of Completion is on record, or the rule is off in Settings.</span>
          ) : reviews.cleared ? (
            <span className="status is-success">All checked</span>
          ) : !reviews.open ? (
            <>
              <span className="doc-hint">
                <LockKeyhole aria-hidden />{' '}
                {noHours ? 'No required hours are set, so it opens on their intern link when the internship ends.' : `Opens on their intern link at ${REVIEWS_OPEN_PERCENT}% of the hours.`}
              </span>
              <button type="button" className="btn btn-outline btn-small" onClick={() => void setOpen(true)} disabled={busy}>
                Open it now
              </button>
            </>
          ) : (
            <>
              <span className="doc-hint tabular">
                {reviews.done} of {reviews.total} checked · before the Certificate of Completion
              </span>
              {reviews.openedEarly && !sentSomething ? (
                <button type="button" className="btn btn-text btn-small" onClick={() => void setOpen(false)} disabled={busy} title="It then opens by itself at 90% of the hours">
                  Opened early · Close again
                </button>
              ) : null}
            </>
          )}
        </div>
      </div>
      {reviews.items.map((item) => (
        <ReviewRow key={item.place.id} record={record} item={item} onRecord={onRecord} onView={onView} />
      ))}
    </div>
  );
}
