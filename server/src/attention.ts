import { type AttentionItem, REQUIREMENTS, earnsCertificate, formatDateShort, hoursProgress, officeDay, todayIso } from '@apg/shared';
import { type Db, all } from './db/index.ts';
import { listSummaries } from './records.ts';

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const shortLabel = (key: string) => REQUIREMENTS.find((item) => item.key === key)?.shortLabel ?? key;

/**
 * What HR should look at next, most urgent first: finished interns without a certificate, papers to collect, scans
 * still missing, intern links about to stop, interns behind on hours, and internships ending soon. Lines with nothing
 * in them are left out.
 */
export function attentionItems(db: Db, today = todayIso()): AttentionItem[] {
  const current = listSummaries(db).filter((intern) => !intern.archived);
  // Interns whose internship HR marked as ended (completed, incomplete, terminated) are not chased for papers or hours.
  const interns = current.filter((intern) => !intern.outcome);
  const issued = new Set(
    all<{ intern_id: number }>(
      db,
      "SELECT intern_id FROM issued_documents WHERE doc_key = 'coc' UNION SELECT id AS intern_id FROM interns WHERE coc_outside = 1",
    ).map((row) => row.intern_id),
  );
  const links = new Map(
    all<{ intern_id: number; expires_at: string; revoked_at: string | null }>(db, 'SELECT intern_id, expires_at, revoked_at FROM intern_links').map(
      (row) => [row.intern_id, row],
    ),
  );
  const items: AttentionItem[] = [];
  const push = (key: AttentionItem['key'], tone: AttentionItem['tone'], list: AttentionItem['interns']) => {
    if (list.length) items.push({ key, tone, count: list.length, interns: list });
  };

  push(
    'certificate',
    'danger',
    current
      // Ready for Certify: their Google reviews (when asked) are verified or waived.
      .filter((intern) => earnsCertificate(intern.internshipStatus) && !issued.has(intern.id) && intern.reviews.cleared)
      .map((intern) => ({ id: intern.id, name: intern.fullName, note: intern.internshipStatus === 'completed' ? 'Marked Completed' : 'Hours done' })),
  );
  // Google reviews: sent and waiting for HR, or still to come from an intern whose hours are done.
  push(
    'reviews',
    'warning',
    current
      .filter((intern) => intern.reviews.asked && !intern.reviews.cleared && (intern.reviews.toCheck > 0 || earnsCertificate(intern.internshipStatus)))
      .map((intern) => ({
        id: intern.id,
        name: intern.fullName,
        note: [intern.reviews.toCheck ? `${intern.reviews.toCheck} to check` : '', intern.reviews.toSend ? `${intern.reviews.toSend} not sent yet` : ''].filter(Boolean).join(', '),
      })),
  );
  push(
    'physical',
    'warning',
    interns
      .filter((intern) => intern.requirements.some((cell) => cell.physical === false))
      .map((intern) => ({
        id: intern.id,
        name: intern.fullName,
        note: intern.requirements.filter((cell) => cell.physical === false).map((cell) => shortLabel(cell.key)).join(', '),
      })),
  );
  push(
    'scan',
    'warning',
    interns
      // scan is null where none is asked for (a batch before scanned copies started).
      .filter((intern) => intern.requirements.some((cell) => cell.scan === false))
      .map((intern) => ({
        id: intern.id,
        name: intern.fullName,
        note: intern.requirements.filter((cell) => cell.scan === false).map((cell) => shortLabel(cell.key)).join(', '),
      })),
  );
  push(
    'links',
    'warning',
    interns
      .filter((intern) => {
        const link = links.get(intern.id);
        const day = link ? officeDay(link.expires_at) : null;
        return link && !link.revoked_at && day && day >= today && day <= addDays(today, 3) && intern.requirementsComplete < intern.requirementsTotal;
      })
      .map((intern) => ({ id: intern.id, name: intern.fullName, note: `Link stops ${formatDateShort(officeDay(links.get(intern.id)!.expires_at))}` })),
  );
  push(
    'behind',
    'info',
    interns
      .filter((intern) => {
        if (intern.internshipStatus !== 'ongoing') return false;
        const progress = hoursProgress(intern, today);
        return progress.percent !== null && progress.calendarPercent !== null && progress.percent + 5 < progress.calendarPercent;
      })
      .map((intern) => {
        const progress = hoursProgress(intern, today);
        return { id: intern.id, name: intern.fullName, note: `${Math.round(progress.percent!)}% of hours, ${Math.round(progress.calendarPercent!)}% of the time` };
      }),
  );
  // Ending soon: by the fixed end date, or else by the estimate from the intern's own pace.
  const ending = interns
    .filter((intern) => intern.internshipStatus === 'ongoing')
    .map((intern) => ({ intern, progress: hoursProgress(intern, today) }))
    .filter(({ progress }) => progress.shownEnd && progress.shownEnd <= addDays(today, 30))
    .sort((a, b) => a.progress.shownEnd!.localeCompare(b.progress.shownEnd!));
  push(
    'ending',
    'info',
    ending.map(({ intern, progress }) => ({
      id: intern.id,
      name: intern.fullName,
      // Past the end date with hours still short, the internship goes on: say so instead of "Ends" a day already gone.
      note:
        progress.shownEnd! < today
          ? `End date passed ${formatDateShort(progress.shownEnd!)}`
          : `Ends ${formatDateShort(progress.shownEnd!)}${progress.endIsEstimate ? ' (est.)' : ''}`,
    })),
  );
  return items;
}
