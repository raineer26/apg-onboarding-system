import { CircleCheck, Copy, Download, MessageSquareText, TriangleAlert } from 'lucide-react';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { type ActivityEntry, type InternRecord, formatDateLong, missingDetails, missingItems, officeDay, reminderMessage, reviewPlacesToSend } from '@apg/shared';
import { api, errorMessage } from '../api.ts';
import { ConfirmDialog, Dialog } from '../components/Dialog.tsx';
import { Pager, usePaging } from '../components/Pager.tsx';
import { QrCode, downloadQrPng } from '../components/QrCode.tsx';
import { QrBigView } from '../components/QrBigView.tsx';
import { LoadFailed, formatTimestamp, useLoad } from '../components/ui.tsx';
import { Link } from '../router.tsx';
import { useSession } from '../session.tsx';
import { useToast } from '../toasts.tsx';

const DAY_CHOICES = [7, 14, 30, 60];

export function linkBase(settingsBase: string | undefined): string {
  return (settingsBase || window.location.origin).replace(/\/+$/, '');
}

export function isLocalOnly(base: string): boolean {
  try {
    const host = new URL(base).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  } catch {
    return false;
  }
}

/**
 * Copies text. Over plain http on the office network the browser's clipboard is not available, so the older way is
 * used: the text is selected in a box (the one given, or a hidden one made for the moment) and copied.
 */
export async function copyText(text: string, fallbackInput: HTMLInputElement | HTMLTextAreaElement | null): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the older way
  }
  const box = fallbackInput ?? document.createElement('textarea');
  if (!fallbackInput) {
    box.value = text;
    box.setAttribute('readonly', '');
    box.style.position = 'fixed';
    box.style.opacity = '0';
    // Inside the open dialog, so its focus trap does not pull focus back out of the box.
    (document.querySelector('.dialog') ?? document.body).appendChild(box);
  }
  const before = document.activeElement as HTMLElement | null;
  box.focus();
  box.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    if (!fallbackInput) {
      box.remove();
      before?.focus();
    }
  }
}

/** A ready-to-send message listing what the intern still owes. HR can edit it; the dialog's main button copies it. */
function ReminderMessage({
  record,
  text,
  initial,
  onChange,
  textRef,
}: {
  record: InternRecord;
  text: string;
  initial: string;
  onChange: (text: string) => void;
  textRef: RefObject<HTMLTextAreaElement>;
}) {
  // Each missing requirement, plus one line for any details still empty: the same lines as the message.
  const missing = missingItems(record.requirements).length + (missingDetails(record.profile).length ? 1 : 0) + (reviewPlacesToSend(record.reviews).length ? 1 : 0);
  return (
    <div className="reminder">
      <div className="reminder-head">
        <label htmlFor="reminder-text">
          <MessageSquareText aria-hidden />
          Message for {record.profile.firstName}
        </label>
        <span className="field-hint">{missing ? `${missing} ${missing === 1 ? 'thing' : 'things'} still missing` : 'Nothing missing'}</span>
      </div>
      <textarea
        id="reminder-text"
        ref={textRef}
        className="textarea"
        rows={Math.min(10, text.split('\n').length + 1)}
        value={text}
        onChange={(event) => onChange(event.target.value)}
      />
      {text !== initial ? (
        <div className="reminder-actions">
          <button type="button" className="btn btn-text btn-small" onClick={() => onChange(initial)}>
            Undo my changes to the message
          </button>
        </div>
      ) : null}
    </div>
  );
}
/** The intern's private link and reminder: make it, send it, replace it or turn it off. */
export function LinkDialog({
  record,
  onRecord,
  onClose,
}: {
  record: InternRecord;
  onRecord: (record: InternRecord) => void;
  onClose: () => void;
}) {
  const { settings } = useSession();
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [days, setDays] = useState(14);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const [showBig, setShowBig] = useState(false);
  const link = record.link;
  const active = Boolean(link && !link.revoked && !link.expired);
  const base = linkBase(settings?.linkBaseUrl);
  const url = link ? `${base}/submit/${link.token}` : '';
  const initialMessage = link
    ? reminderMessage({ profile: record.profile, requirements: record.requirements, url, linkExpiresOn: officeDay(link.expiresAt), reviewsToSend: reviewPlacesToSend(record.reviews) })
    : '';
  const [message, setMessage] = useState(initialMessage);
  useEffect(() => setMessage(initialMessage), [initialMessage]);
  const messageRef = useRef<HTMLTextAreaElement>(null);

  async function make() {
    setBusy(true);
    setError(null);
    try {
      onRecord(await api<InternRecord>(`/interns/${record.id}/link`, { method: 'POST', body: { days } }));
      toast(active ? 'New link made. The old link no longer works.' : 'Link made.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (confirmOff) {
    return (
      <ConfirmDialog
        title="Turn off this link?"
        message={<p style={{ color: 'var(--muted)' }}>{record.profile.firstName} will no longer be able to open it. You can make a new link at any time.</p>}
        confirmLabel="Turn off link"
        onConfirm={async () => {
          onRecord(await api<InternRecord>(`/interns/${record.id}/link`, { method: 'DELETE' }));
          toast('Link turned off.');
        }}
        onClose={() => setConfirmOff(false)}
      />
    );
  }

  const daysPicker = (
    <div className="field" style={{ maxWidth: 220 }}>
      <label htmlFor="link-days">{active ? 'New link works for' : 'Link works for'}</label>
      <select id="link-days" className="select" value={days} onChange={(event) => setDays(Number(event.target.value))}>
        {DAY_CHOICES.map((choice) => (
          <option key={choice} value={choice}>
            {choice} days
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <Dialog
      title="Intern link"
      description={`A private page where ${record.profile.firstName} can fill in their details and upload scanned copies of their requirements. It cannot show any stored file.`}
      onClose={onClose}
      size="wide"
      footer={
        active ? (
          <>
            <button type="button" className="btn btn-outline" onClick={onClose}>
              Done
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={async () => {
                const ok = await copyText(message, messageRef.current);
                toast(ok ? 'Message copied. Paste it in Viber, Messenger or a text.' : 'Select the message and copy it.', ok ? 'success' : 'info');
              }}
            >
              <Copy aria-hidden />
              Copy message
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-outline" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void make()} disabled={busy || record.archived}>
              {busy ? 'Working…' : 'Make link'}
            </button>
          </>
        )
      }
    >
      {record.archived ? (
        <div className="notice is-warning">
          <TriangleAlert />
          <span>This record is archived. Restore it before making a link.</span>
        </div>
      ) : active && link ? (
        <>
          {record.submittedAt ? (
            <div className="notice is-success" style={{ marginBottom: 12 }}>
              <CircleCheck />
              <span>
                {record.profile.firstName} submitted their details on {formatTimestamp(record.submittedAt)}.
              </span>
            </div>
          ) : null}
          <div className="link-share">
            <div className="link-share-main">
              <ReminderMessage record={record} text={message} initial={initialMessage} onChange={setMessage} textRef={messageRef} />
              <div className="field" style={{ marginTop: 14 }}>
                <label htmlFor="link-url">Or send just the link</label>
                <div className="link-box">
                  <input id="link-url" ref={inputRef} className="input" readOnly value={url} onFocus={(event) => event.target.select()} />
                  <button
                    type="button"
                    className="btn btn-outline btn-small"
                    onClick={async () => {
                      const ok = await copyText(url, inputRef.current);
                      toast(ok ? 'Link copied.' : 'Select the link and copy it.', ok ? 'success' : 'info');
                    }}
                  >
                    <Copy aria-hidden />
                    Copy link
                  </button>
                </div>
                <span className="field-hint">
                  Works until {formatDateLong(officeDay(link.expiresAt))} · {link.lastUsedAt ? `last opened ${formatTimestamp(link.lastUsedAt)}` : 'not opened yet'}
                </span>
              </div>
            </div>
            <figure className="link-qr">
              {/* Click to show it big, for the intern to scan straight off the screen. */}
              <button type="button" className="batch-qr-show" onClick={() => setShowBig(true)} aria-label={`Show ${record.profile.firstName}'s QR code big`}>
                <QrCode text={url} label={`QR code for ${record.profile.firstName}'s intern link`} />
              </button>
              <figcaption>Scan with a phone camera to open the link. Click it to show it big.</figcaption>
              <button
                type="button"
                className="btn btn-text btn-small"
                onClick={() => downloadQrPng(url, `${record.fullName} · APG requirements`, `QR - ${record.fullName}.png`)}
              >
                <Download aria-hidden />
                Save QR image
              </button>
            </figure>
          </div>
          {showBig ? (
            <QrBigView
              cards={[{ text: url, title: record.fullName, note: `Open until ${formatDateLong(officeDay(link.expiresAt))} · for ${record.profile.firstName} only` }]}
              index={0}
              onIndex={() => {}}
              onClose={() => setShowBig(false)}
            />
          ) : null}
          {isLocalOnly(base) ? (
            <div className="notice is-warning" style={{ marginTop: 12 }}>
              <TriangleAlert />
              <span>
                This link starts with {new URL(base).host}, so it only opens on this computer. Set the link address in{' '}
                <Link to="/settings">Settings</Link> so interns can open it from their phones.
              </span>
            </div>
          ) : null}
          <details className="link-options">
            <summary>Link options</summary>
            <div className="link-options-body">
              <p className="field-hint">Make a new link if the old one was shared by mistake or is about to stop working. The current link stops working.</p>
              <div className="link-options-row">
                {daysPicker}
                <button type="button" className="btn btn-outline btn-small" onClick={() => void make()} disabled={busy}>
                  {busy ? 'Working…' : 'Make a new link'}
                </button>
                <button type="button" className="btn btn-danger-text btn-small" onClick={() => setConfirmOff(true)} disabled={busy}>
                  Turn off link
                </button>
              </div>
            </div>
          </details>
        </>
      ) : (
        <>
          {link ? (
            <p style={{ marginBottom: 12, color: 'var(--muted)' }}>
              {link.revoked ? 'The last link was turned off.' : `The last link stopped working on ${formatDateLong(officeDay(link.expiresAt))}.`}
            </p>
          ) : null}
          {daysPicker}
        </>
      )}
      {error ? (
        <p className="field-error" role="alert" style={{ marginTop: 10 }}>
          {error}
        </p>
      ) : null}
    </Dialog>
  );
}

/** Who changed what in this record, newest first. */
export function HistoryDialog({ record, onClose }: { record: InternRecord; onClose: () => void }) {
  const { result, reload } = useLoad((signal) => api<ActivityEntry[]>(`/interns/${record.id}/activity`, { signal }), [record.id]);
  const paging = usePaging(result.state === 'ready' ? result.data : [], record.id, 'history');
  return (
    <Dialog
      title="History"
      description={record.fullName}
      size="wide"
      onClose={onClose}
      footer={
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Close
        </button>
      }
    >
      {result.state === 'failed' ? <LoadFailed error={result.error} onRetry={reload} /> : null}
      {result.state === 'loading' ? <p className="field-hint">Loading…</p> : null}
      {result.state === 'ready' ? (
        result.data.length ? (
          <>
            <ol className="activity-list">
              {paging.rows.map((entry) => (
                <li key={entry.id}>
                  <time dateTime={entry.createdAt}>{formatTimestamp(entry.createdAt)}</time>
                  <span>
                    <span className="actor">{entry.actor}</span>
                    {entry.action}
                  </span>
                </li>
              ))}
            </ol>
            <Pager paging={paging} noun="changes" />
          </>
        ) : (
          <p className="field-hint">Nothing recorded yet.</p>
        )
      ) : null}
    </Dialog>
  );
}
