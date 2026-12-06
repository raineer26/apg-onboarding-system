import { Copy, Download, Link2, Maximize2, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { type InternRecord, type InternSummary, formatDateLong, formatDateShort, officeDay, reminderMessage, reviewPlacesToSend, todayIso } from '@apg/shared';
import { api, errorMessage } from '../api.ts';
import { Dialog } from '../components/Dialog.tsx';
import { QrBigView } from '../components/QrBigView.tsx';
import { type QrCard, QrCode, downloadQrPng, downloadQrSheet } from '../components/QrCode.tsx';
import { Segmented } from '../components/ui.tsx';
import { Link } from '../router.tsx';
import { useSession } from '../session.tsx';
import { useToast } from '../toasts.tsx';
import { copyText, isLocalOnly, linkBase } from './RecordDialogs.tsx';
import './batchLinks.css';

const DAY_CHOICES = [7, 14, 30, 60];

/**
 * Intern links for many interns at once (a whole batch): each gets their own private link, as with Intern link on
 * their record; links still open are kept. Then, per intern, the link or a ready-made message to copy, or their QR code
 * to scan straight off the screen (shown big, one after another) or saved as a picture. There is no "copy all": each
 * link is private and goes to that intern only.
 */
/**
 * Something an intern link collects is still missing: a requirement, a detail such as the mobile number, or (near the
 * end, once that step is open) a Google review.
 */
function owesSomething(intern: InternSummary): boolean {
  return intern.requirementsComplete < intern.requirementsTotal || intern.detailsMissing > 0 || (intern.reviews.open && intern.reviews.toSend > 0);
}

export function BatchLinksDialog({ interns, scope, onClose }: { interns: InternSummary[]; scope: string; onClose: () => void }) {
  const { settings } = useSession();
  const toast = useToast();
  const base = linkBase(settings?.linkBaseUrl);
  // Ticked at first: interns still here, not finished by HR, without a link that still opens, who still owe a paper
  // or a detail the link asks for.
  const [chosen, setChosen] = useState<Set<number>>(
    () =>
      new Set(
        interns
          .filter((intern) => !intern.archived && !intern.outcome && !intern.linkOpenUntil && owesSomething(intern))
          .map((intern) => intern.id),
      ),
  );
  const [days, setDays] = useState(14);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ records: InternRecord[]; made: number[] } | null>(null);
  // After making them: the links (to copy) or the QR codes (to scan or save), and which QR is shown big.
  const [view, setView] = useState<'links' | 'qr'>('links');
  const [big, setBig] = useState<number | null>(null);

  const picked = interns.filter((intern) => chosen.has(intern.id));
  const newCount = picked.filter((intern) => !intern.linkOpenUntil).length;
  const keptCount = picked.length - newCount;
  const toggle = (id: number) =>
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function make() {
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ made: number[]; records: InternRecord[] }>('/links/batch', {
        method: 'POST',
        body: { internIds: picked.map((intern) => intern.id), days },
      });
      setDone(result);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const urlOf = (record: InternRecord) => `${base}/submit/${record.link!.token}`;
  const messageOf = (record: InternRecord) =>
    reminderMessage({
      profile: record.profile,
      requirements: record.requirements,
      url: urlOf(record),
      linkExpiresOn: officeDay(record.link!.expiresAt),
      reviewsToSend: reviewPlacesToSend(record.reviews),
    });

  const cardOf = (record: InternRecord): QrCard => ({
    text: urlOf(record),
    title: record.fullName,
    note: `Open until ${formatDateLong(officeDay(record.link!.expiresAt))} · for ${record.profile.firstName} only`,
  });
  const copyLink = async (record: InternRecord) => {
    const ok = await copyText(urlOf(record), null);
    toast(ok ? `Link for ${record.profile.firstName} copied. Send it to them only.` : 'Copying did not work here. Open their record to copy it.', ok ? 'success' : 'info');
  };
  const copyMessage = async (record: InternRecord) => {
    const ok = await copyText(messageOf(record), null);
    toast(ok ? `Message for ${record.profile.firstName} copied. Send it to them only.` : 'Copying did not work here. Open their record to copy it.', ok ? 'success' : 'info');
  };

  if (done) {
    const keptNow = done.records.length - done.made.length;
    const cards = done.records.map(cardOf);
    return (
      <Dialog
        title="Intern links"
        description="Each link opens one intern's own record: send it, or let them scan it, for that intern only."
        size="wide"
        onClose={onClose}
        footer={
          <>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => downloadQrSheet(cards, `APG intern links · ${scope}`, `QR codes - ${scope.replace(/[\\/:*?"<>|]/g, '')} - ${todayIso()}.png`)}
            >
              <Download aria-hidden />
              Save QR codes as a picture
            </button>
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Done
            </button>
          </>
        }
      >
        <p className="batch-links-summary" role="status">
          {done.made.length ? `${done.made.length} new link${done.made.length === 1 ? '' : 's'} made.` : 'No new links were needed.'}
          {keptNow ? ` ${keptNow} link${keptNow === 1 ? ' that was' : 's that were'} still open ${keptNow === 1 ? 'was' : 'were'} kept.` : ''}
        </p>
        {isLocalOnly(base) ? (
          <div className="notice is-warning batch-links-warning">
            <TriangleAlert />
            <span>
              These links start with {new URL(base).host}, so they only open on this computer. Set the link address in{' '}
              <Link to="/settings">Settings</Link> so interns can open them from their phones.
            </span>
          </div>
        ) : null}
        <div className="batch-links-view">
          <Segmented
            label="Show"
            value={view}
            onChange={setView}
            options={[
              { value: 'links', label: 'Links' },
              { value: 'qr', label: 'QR codes' },
            ]}
          />
          {view === 'qr' ? <span className="field-hint">Click a code to show it big, then let each intern scan their own.</span> : null}
        </div>
        {view === 'links' ? (
          <ul className="batch-links-list">
            {done.records.map((record) => (
              <li key={record.id}>
                <span className="batch-links-who">
                  <strong>{record.fullName}</strong>
                  <span>
                    {done.made.includes(record.id) ? 'New link' : 'Link kept'} · open until {formatDateShort(officeDay(record.link!.expiresAt))}
                  </span>
                </span>
                <span className="batch-links-actions">
                  <button type="button" className="btn btn-outline btn-small" onClick={() => void copyLink(record)}>
                    <Link2 aria-hidden />
                    Copy link
                  </button>
                  <button type="button" className="btn btn-outline btn-small" onClick={() => void copyMessage(record)}>
                    <Copy aria-hidden />
                    Copy message
                  </button>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="batch-qr-grid" aria-label="QR codes">
            {done.records.map((record, index) => (
              <li key={record.id} className="batch-qr-card">
                <strong>{record.fullName}</strong>
                <button type="button" className="batch-qr-show" onClick={() => setBig(index)} aria-label={`Show ${record.fullName}'s QR code big`}>
                  <QrCode text={urlOf(record)} label={`QR code for ${record.fullName}'s intern link`} size={150} />
                  <Maximize2 aria-hidden className="batch-qr-zoom" />
                </button>
                <span className="batch-qr-until">Open until {formatDateShort(officeDay(record.link!.expiresAt))}</span>
                <button
                  type="button"
                  className="btn btn-text btn-small"
                  onClick={() => downloadQrPng(urlOf(record), `${record.fullName} · APG requirements`, `QR - ${record.fullName}.png`)}
                >
                  <Download aria-hidden />
                  Save image
                </button>
              </li>
            ))}
          </ul>
        )}
        {big !== null ? <QrBigView cards={cards} index={big} onIndex={setBig} onClose={() => setBig(null)} /> : null}
      </Dialog>
    );
  }

  return (
    <Dialog
      title="Intern links"
      description={`A private link for each intern chosen, the same as Intern link on their record. From ${scope}.`}
      size="wide"
      onClose={busy ? () => {} : onClose}
      footer={
        <>
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void make()} disabled={busy || !picked.length}>
            {busy ? 'Making links…' : newCount ? `Make ${newCount} link${newCount === 1 ? '' : 's'}` : `Show ${picked.length} link${picked.length === 1 ? '' : 's'}`}
          </button>
        </>
      }
    >
      <div className="batch-links-head">
        <span className="field-hint">
          {picked.length} chosen{keptCount ? ` · ${keptCount} already open, kept as they are` : ''}
        </span>
        <span className="batch-links-pick">
          <button type="button" className="btn btn-text btn-small" onClick={() => setChosen(new Set(interns.filter((intern) => !intern.archived).map((intern) => intern.id)))}>
            Choose all
          </button>
          <button type="button" className="btn btn-text btn-small" onClick={() => setChosen(new Set())}>
            Choose none
          </button>
        </span>
      </div>
      <ul className="batch-links-list is-choosing" aria-label="Interns">
        {interns.map((intern) => {
          const note = intern.archived
            ? 'Archived: restore the record first'
            : intern.linkOpenUntil
              ? `Link open until ${formatDateShort(officeDay(intern.linkOpenUntil))} · kept`
              : intern.outcome
                ? 'Internship ended'
                : owesSomething(intern)
                  ? 'Gets a new link'
                  : 'Has everything in';
          return (
            <li key={intern.id}>
              <label className={`batch-links-choice${intern.archived ? ' is-disabled' : ''}`}>
                <input type="checkbox" checked={chosen.has(intern.id)} disabled={intern.archived} onChange={() => toggle(intern.id)} />
                <span className="batch-links-who">
                  <strong>{intern.fullName}</strong>
                  <span>{note}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <div className="field batch-links-days">
        <label htmlFor="batch-link-days">New links work for</label>
        <select id="batch-link-days" className="select" value={days} onChange={(event) => setDays(Number(event.target.value))}>
          {DAY_CHOICES.map((choice) => (
            <option key={choice} value={choice}>
              {choice} days
            </option>
          ))}
        </select>
      </div>
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
    </Dialog>
  );
}
