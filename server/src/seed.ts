/**
 * Placeholder data for trying the system: one demo HR account and a handful of made-up interns at different stages.
 * Every name, school and file here is fictional. Run with `npm run seed` on an empty data folder.
 *
 * The demo sign-in is in demo.ts and is shown on the sign-in page until its password is changed or it is turned off.
 */
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { EMPTY_PROFILE, type InternProfile, type RequirementKey, monthYear, todayIso } from '@apg/shared';
import { createCertificate } from './certificateService.ts';
import { storeIssuedDocument, storeRequirementFile } from './actions.ts';
import { createContext } from './app.ts';
import { hashPassword } from './auth.ts';
import { loadConfig } from './config.ts';
import { nowIso, one, run } from './db/index.ts';
import { createLink, insertIntern, logActivity } from './records.ts';
import { DEMO_EMAIL, DEMO_NAME, DEMO_PASSWORD } from './demo.ts';

function shiftDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function samplePdf(title: string, name: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  page.drawRectangle({ x: 40, y: 40, width: 515, height: 762, borderColor: rgb(0.75, 0.75, 0.75), borderWidth: 1 });
  page.drawText('SAMPLE SCAN - PLACEHOLDER', { x: 60, y: 770, size: 10, font: bold, color: rgb(0.7, 0.2, 0.1) });
  page.drawText(title, { x: 60, y: 720, size: 22, font: bold });
  page.drawText(`Issued to: ${name}`, { x: 60, y: 690, size: 12, font });
  page.drawText('This file stands in for a scanned document while the system is being tried out.', {
    x: 60,
    y: 660,
    size: 10,
    font,
    color: rgb(0.35, 0.35, 0.35),
  });
  return Buffer.from(await doc.save());
}

interface SeedIntern {
  profile: Partial<InternProfile>;
  /** Requirement key → whether the original was received too. */
  scans: Partial<Record<RequirementKey, boolean>>;
  clearance?: 'nbi' | 'police';
  workPlan?: boolean;
  archived?: boolean;
  link?: boolean;
}

const today = todayIso();

const INTERNS: SeedIntern[] = [
  {
    profile: {
      employeeId: 'APG-2026-101', gender: 'male', firstName: 'Juan', middleName: 'Santos', lastName: 'Dela Cruz', school: 'Sample State University',
      course: 'BS Information Technology', department: 'IT', supervisor: 'Sample Supervisor',
      requiredHours: 486, completedHours: 486, startDate: shiftDays(today, -120), endDate: shiftDays(today, -5),
      email: 'juan.delacruz@example.test', phone: '0917 000 0001', address: 'Sample Street, Sample City',
      emergencyContactName: 'Maria Dela Cruz', emergencyContactPhone: '0917 000 0101',
    },
    scans: { medical_certificate: true, clearance: true, mou: true, endorsement_letter: true, resume: false },
    clearance: 'nbi',
    workPlan: true,
  },
  {
    profile: {
      employeeId: 'APG-2026-102', gender: 'female', firstName: 'Maria', middleName: 'Reyes', lastName: 'Bautista', school: 'Sample College of Business',
      course: 'BS Business Administration, Major in Marketing', department: 'Marketing', supervisor: 'Sample Supervisor',
      requiredHours: 300, completedHours: 164, startDate: shiftDays(today, -40), endDate: shiftDays(today, 35),
      email: 'maria.bautista@example.test', phone: '0917 000 0002',
    },
    scans: { medical_certificate: true, clearance: false, mou: true, resume: false },
    clearance: 'police',
    workPlan: true,
    link: true,
  },
  {
    profile: {
      employeeId: 'APG-2026-103', gender: 'male', firstName: 'Jose', middleName: '', lastName: 'Ramos', suffix: 'Jr.', school: 'Sample Institute of Technology',
      course: 'BS Computer Science', department: 'IT', requiredHours: 600, completedHours: 72,
      startDate: shiftDays(today, -10), endDate: shiftDays(today, 80), email: 'jose.ramos@example.test',
    },
    scans: { resume: false, endorsement_letter: false },
    link: true,
  },
  {
    profile: {
      employeeId: 'APG-2026-104', gender: 'female', firstName: 'Andrea', middleName: 'Mae', lastName: 'Villanueva', school: 'Sample State University',
      course: 'BS Accountancy', department: 'Finance', requiredHours: 400, completedHours: 0,
      startDate: shiftDays(today, 14), endDate: shiftDays(today, 90),
    },
    scans: {},
  },
  {
    profile: {
      employeeId: 'APG-2026-105', gender: 'male', firstName: 'Carlo', middleName: 'Miguel', lastName: 'Peñaflor', school: 'Sample College of Arts and Design',
      course: 'Bachelor of Multimedia Arts', department: 'Creatives', supervisor: 'Sample Supervisor',
      requiredHours: 240, completedHours: 198, startDate: shiftDays(today, -50), endDate: shiftDays(today, 10),
    },
    scans: { medical_certificate: true, clearance: true, mou: false, endorsement_letter: true, resume: false },
    clearance: 'nbi',
  },
  {
    profile: {
      employeeId: 'APG-2026-106', gender: 'female', firstName: 'Patricia', middleName: 'Anne', lastName: 'Gomez', school: 'Sample Institute of Technology',
      course: 'BS Industrial Engineering', department: 'Operations', requiredHours: 500, completedHours: 500,
      startDate: shiftDays(today, -200), endDate: shiftDays(today, -60),
    },
    scans: { medical_certificate: true, clearance: true, mou: true, endorsement_letter: true, resume: false },
    clearance: 'police',
    archived: true,
  },
];

async function main() {
  const ctx = await createContext(loadConfig());
  const { db } = ctx;
  const existing = (one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM interns') as { n: number }).n;
  if (existing > 0) {
    console.log(`The database already has ${existing} intern record(s); nothing was added.`);
    return;
  }

  if (!one(db, 'SELECT id FROM users WHERE email = :email', { email: DEMO_EMAIL })) {
    run(db, 'INSERT INTO users (name, email, password_hash, created_at) VALUES (:name, :email, :hash, :now)', {
      name: DEMO_NAME,
      email: DEMO_EMAIL,
      hash: await hashPassword(DEMO_PASSWORD),
      now: nowIso(),
    });
  }
  // The office address and signatory names stay empty on purpose: the certificate editor asks for them in Settings.
  const actor = DEMO_NAME;
  const ids: number[] = [];
  for (const item of INTERNS) {
    const profile: InternProfile = { ...EMPTY_PROFILE, ...item.profile };
    const id = insertIntern(db, profile);
    ids.push(id);
    logActivity(db, id, actor, 'Created the intern record');
    const name = `${profile.firstName} ${profile.lastName}`;
    for (const [key, original] of Object.entries(item.scans) as [RequirementKey, boolean][]) {
      const title = key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
      const pdf = await samplePdf(title, name);
      storeRequirementFile(
        ctx,
        id,
        key,
        { buffer: pdf, originalname: `${title} - ${name}.pdf`, size: pdf.length },
        actor,
        key === 'clearance' ? (item.clearance ?? null) : undefined,
      );
      if (original) {
        run(db, 'UPDATE intern_requirements SET original_received = 1 WHERE intern_id = :id AND requirement_key = :key', {
          id,
          key,
        });
      }
    }
    if (item.workPlan) {
      const pdf = await samplePdf('Internship Work Plan', name);
      storeIssuedDocument(ctx, id, 'work_plan', { buffer: pdf, originalname: `Work Plan - ${name}.pdf`, size: pdf.length }, actor, 'uploaded');
    }
    if (item.link) createLink(db, id, 14);
    if (item.archived) run(db, 'UPDATE interns SET archived_at = :now WHERE id = :id', { now: nowIso(), id });
  }

  // A few certificate drafts so the Certificates page has something to show.
  const lastMonth = monthYear(shiftDays(today, -30));
  createCertificate(ctx, { internId: ids[0], kind: 'completion' }, actor);
  createCertificate(ctx, { internId: ids[0], kind: 'best_listing', awardPeriod: lastMonth }, actor);
  createCertificate(ctx, { internId: ids[1], kind: 'best_inquiries', awardPeriod: lastMonth }, actor);
  createCertificate(ctx, { internId: ids[4], kind: 'best_listing', awardPeriod: monthYear(today) }, actor);
  createCertificate(ctx, { internId: null, kind: 'custom', awardTitle: 'Mr. Valentine', recipientName: 'Sample Recipient' }, actor);
  console.log(`Added ${INTERNS.length} placeholder interns and the demo HR account (shown on the sign-in page).`);
  ctx.db.close();
}

await main();
