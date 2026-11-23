import { Copy, Download, MessageSquareText, TriangleAlert } from 'lucide-react';
import { useRef, useState } from 'react';
import { type ActivityEntry, type InternRecord, formatDateLong, missingItems, reminderMessage } from '@apg/shared';
import { api, errorMessage } from '../api.ts';
import { ConfirmDialog, Dialog } from '../components/Dialog.tsx';
import { QrCode, downloadQrPng } from '../components/QrCode.tsx';
import { LoadFailed, formatTimestamp, useLoad } from '../components/ui.tsx';
import { Link } from '../router.tsx';
import { useSession } from '../session.tsx';
import { useToast } from '../toasts.tsx';

const DAY_CHOICES = [7, 14, 30, 60];

export function linkBase(settingsBase: string | undefined): string {
  return (settingsBase || window.location.origin).replace(/\/+$/, '');
}

function isLocalOnly(base: string): boolean {
  try {
    const host = new URL(base).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  } catch {
    return false;
  }
}

async function copyText(text: string, fallbackInput: HTMLInputElement | HTMLTextAreaElement | null): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the older way
  }
  if (!fallbackInput) return false;
  fallbackInput.focus();
  fallbackInput.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  }
}

/** A ready-to-send message listing what the intern still owes, which HR can edit, then copy into Viber or Messenger. */
function ReminderMessage({ record, url, expiresOn }: { record: InternRecord; url: string; expiresOn: string }) {
  const toast = useToast();
  const textRef = useRef<HTMLTextAreaElement>(null);
  const initial = reminderMessage({ profile: record.profile, requirements: record.requirements, url, linkExpiresOn: expiresOn });
  const [text, setText] = useState(initial);
  const missing = missingItems(record.requirements).length;
  return (
    <div className="reminder">
      <div className="reminder-head">
        <label htmlFor="reminder-text">
          <MessageSquareText aria-hidden />
          Message for {record.profile.firstName}
        </label>
        <span className="field-hint">{missing ? `${missing} ${missing === 1 ? 'item' : 'items'} still missing` : 'Nothing missing'}</span>
      </div>
      <textarea
        id="reminder-text"
        ref={textRef}
        className="textarea"
        rows={Math.min(10, text.split('\n').length + 1)}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="reminder-actions">
        {text !== initial ? (
          <button type="button" className="btn btn-text btn-small" onClick={() => setText(initial)}>
            Start over
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn-outline btn-small"
          onClick={async () => {
            const ok = await copyText(text, textRef.current);
            toast(ok ? 'Message copied. Paste it in Viber, Messenger or a text.' : 'Select the message and copy it.', ok ? 'success' : 'info');
          }}
        >
          <Copy aria-hidden />
          Copy message
        </button>
      </div>
    </div>
  );
}

/** The intern's private submission link: make it, copy it, replace it or turn it off. */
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
  const link = record.link;
  const active = Boolean(link && !link.revoked && !link.expired);
  const base = linkBase(settings?.linkBaseUrl);
  const url = link ? `${base}/submit/${link.token}` : '';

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
      <label htmlFor="link-days">Link works for</label>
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
      title="Submission link"
      description={`A private page where ${record.profile.firstName} can fill in their details and upload scans of their requirements. It cannot show any stored file.`}
      onClose={onClose}
      size="wide"
      footer={
        active ? (
          <>
            <div className="foot-start">
              <button type="button" className="btn btn-danger-text" onClick={() => setConfirmOff(true)} disabled={busy}>
                Turn off link
              </button>
            </div>
            <button type="button" className="btn btn-outline" onClick={() => void make()} disabled={busy}>
              {busy ? 'Working…' : 'Make a new link'}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={async () => {
                const ok = await copyText(url, inputRef.current);
                toast(ok ? 'Link copied. Send it to the intern by email or chat.' : 'Select the link and copy it.', ok ? 'success' : 'info');
              }}
            >
              <Copy aria-hidden />
              Copy link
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
          <div className="link-share">
            <div className="link-share-main">
              <div className="link-box">
                <label className="visually-hidden" htmlFor="link-url">
                  Submission link
                </label>
                <input id="link-url" ref={inputRef} className="input" readOnly value={url} onFocus={(event) => event.target.select()} />
              </div>
              <div className="meta-list">
                <span>Works until {formatDateLong(link.expiresAt.slice(0, 10))}.</span>
                <span>{link.lastUsedAt ? `Last opened ${formatTimestamp(link.lastUsedAt)}.` : 'Not opened yet.'}</span>
              </div>
              <ReminderMessage record={record} url={url} expiresOn={link.expiresAt.slice(0, 10)} />
            </div>
            <figure className="link-qr">
              <QrCode text={url} label={`QR code for ${record.profile.firstName}'s submission link`} />
              <figcaption>Scan with a phone camera to open the link.</figcaption>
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
          {isLocalOnly(base) ? (
            <div className="notice is-warning" style={{ marginTop: 12 }}>
              <TriangleAlert />
              <span>
                This link starts with {new URL(base).host}, so it only opens on this computer. Set the link address in{' '}
                <Link to="/settings">Settings</Link> so interns can open it from their phones.
              </span>
            </div>
          ) : null}
          <div style={{ marginTop: 16 }}>{daysPicker}</div>
          <p className="field-hint" style={{ marginTop: 6 }}>
            Making a new link stops the current one from working.
          </p>
        </>
      ) : (
        <>
          {link ? (
            <p style={{ marginBottom: 12, color: 'var(--muted)' }}>
              {link.revoked ? 'The last link was turned off.' : `The last link stopped working on ${formatDateLong(link.expiresAt.slice(0, 10))}.`}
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
  return (
    <Dialog title="History" description={record.fullName} size="wide" onClose={onClose}>
      {result.state === 'failed' ? <LoadFailed error={result.error} onRetry={reload} /> : null}
      {result.state === 'loading' ? <p className="field-hint">Loading…</p> : null}
      {result.state === 'ready' ? (
        result.data.length ? (
          <ol className="activity-list">
            {result.data.map((entry) => (
              <li key={entry.id}>
                <time dateTime={entry.createdAt}>{formatTimestamp(entry.createdAt)}</time>
                <span>
                  <span className="actor">{entry.actor}</span>
                  {entry.action}
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="field-hint">Nothing recorded yet.</p>
        )
      ) : null}
    </Dialog>
  );
}
