import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PassThrough, Writable } from 'node:stream';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { PDFDocument } from 'pdf-lib';
import {
  type AttendanceImportReport,
  type AttentionItem,
  type BatchInfo,
  type CertifyIntern,
  type InternRecord,
  type InternSummary,
  type NotificationsView,
  type SchoolEntry,
  type SubmissionView,
  addDaysIso,
  endOfOfficeDay,
  officeDay,
  todayIso,
} from '@apg/shared';
import { createApp, createContext } from '../src/app.ts';
import { OutputClosed, ZipWriter } from '../src/zip.ts';
import { writeBackup } from '../src/backup.ts';
import { readZip } from '../src/attendanceImport.ts';
import { readWorkbook } from '../src/sheetImport.ts';
import { hashPassword } from '../src/auth.ts';
import { DEMO_EMAIL, DEMO_NAME, DEMO_PASSWORD } from '../src/demo.ts';
import { loadConfig } from '../src/config.ts';
import type { AppContext } from '../src/context.ts';
import { purgeTrash } from '../src/trash.ts';
import { raiseInternIdFloor } from '../src/records.ts';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

/** A real (tiny, grey) PNG picture, for routes that open the image. */
function photo(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 0, 0, 0, 0], 8); // 8-bit greyscale
  const rows = Buffer.alloc((width + 1) * height, 0x80);
  for (let y = 0; y < height; y += 1) rows[y * (width + 1)] = 0; // no filter on each row
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

let ctx: AppContext;
let app: ReturnType<typeof createApp>;
let dataDir: string;
const hr = () => request.agent(app);
let agent: ReturnType<typeof hr>;

beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apg-test-'));
  ctx = await createContext(loadConfig({ APG_DATA_DIR: dataDir }));
  app = createApp(ctx);
  agent = hr();
});

afterAll(() => {
  ctx.db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function uploads(): string[] {
  return fs.readdirSync(path.join(dataDir, 'uploads'));
}

describe('HR accounts', () => {
  it('asks for setup until the first account exists, then only once', async () => {
    expect((await request(app).get('/api/auth/state')).body).toEqual({ setupRequired: true, user: null, sessionExpiresAt: null, demoAccount: null });
    const setup = await agent
      .post('/api/auth/setup')
      .send({ name: 'Test HR', email: 'hr@example.test', password: 'correct-horse-1' });
    expect(setup.status).toBe(201);
    expect(setup.body.user.email).toBe('hr@example.test');
    const again = await request(app)
      .post('/api/auth/setup')
      .send({ name: 'Other', email: 'x@example.test', password: 'whatever-123' });
    expect(again.status).toBe(409);
  });

  it('keeps intern records behind sign-in', async () => {
    expect((await request(app).get('/api/interns')).status).toBe(401);
    const wrong = await request(app).post('/api/auth/login').send({ email: 'hr@example.test', password: 'nope-nope' });
    expect(wrong.status).toBe(401);
    expect((await agent.get('/api/interns')).status).toBe(200);
  });

  it('shows the demo sign-in only while the demo account keeps its demo password', async () => {
    expect((await request(app).get('/api/auth/state')).body.demoAccount).toBeNull();
    ctx.db
      .prepare('INSERT INTO users (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)')
      .run(DEMO_NAME, DEMO_EMAIL, await hashPassword(DEMO_PASSWORD), new Date().toISOString());
    const shown = (await request(app).get('/api/auth/state')).body;
    expect(shown.demoAccount).toEqual({ email: DEMO_EMAIL, password: DEMO_PASSWORD });
    expect((await agent.get('/api/auth/state')).body.demoAccount).toBeNull(); // not sent once signed in

    const users = (await agent.get('/api/users')).body as { id: number; email: string }[];
    const demo = users.find((user) => user.email === DEMO_EMAIL)!;
    await agent.patch(`/api/users/${demo.id}`).send({ password: 'a-new-private-password' });
    expect((await request(app).get('/api/auth/state')).body.demoAccount).toBeNull();
  });

  it('does not rate-limit HR pages with the intern-link limit', async () => {
    for (let i = 0; i < 160; i++) {
      const res = await agent.get('/api/health');
      if (res.status !== 200) throw new Error(`request ${i} got ${res.status}`);
    }
  });

  it('limits wrong passwords per browser, also for sign-ins passed through Certify', async () => {
    const wrong = { email: 'hr@example.test', password: 'not-the-password' };
    const through = (address: string, bridgeKey = ctx.bridgeKey) =>
      request(app).post('/api/auth/login').set('X-APG-Bridge-Key', bridgeKey).set('X-APG-Client-Address', address);
    for (let i = 0; i < 10; i += 1) expect((await through('10.0.0.5').send(wrong)).status).toBe(401);
    expect((await through('10.0.0.5').send(wrong)).status).toBe(429);
    // Someone else signing in through Certify is not locked out, nor is anyone signing in to Onboard directly.
    expect((await through('10.0.0.6').send({ email: 'hr@example.test', password: 'correct-horse-1' })).status).toBe(200);
    expect((await request(app).post('/api/auth/login').send({ email: 'hr@example.test', password: 'correct-horse-1' })).status).toBe(200);
    // Without the app key the address is ignored, so it cannot be changed to get around the limit.
    expect((await through('10.0.0.5', 'not-the-key-0123456789').send(wrong)).status).toBe(401);
  });

  it('tells the screens when the sign-in ends, and can restart its clock', async () => {
    const state = (await agent.get('/api/auth/state')).body;
    const ends = Date.parse(state.sessionExpiresAt);
    expect(ends - Date.now()).toBeGreaterThan(11 * 3600_000);
    // Pretend the sign-in is about to end, then press "Stay signed in".
    ctx.db.prepare('UPDATE sessions SET expires_at = ?').run(new Date(Date.now() + 5 * 60_000).toISOString());
    const soon = Date.parse((await agent.get('/api/auth/state')).body.sessionExpiresAt);
    expect(soon - Date.now()).toBeLessThan(6 * 60_000);
    const extended = await agent.post('/api/auth/extend');
    expect(extended.status).toBe(200);
    expect(Date.parse(extended.body.sessionExpiresAt) - Date.now()).toBeGreaterThan(11 * 3600_000);
    expect((await request(app).post('/api/auth/extend')).status).toBe(401);
  });

  it('blocks writes sent from another site', async () => {
    const res = await agent.post('/api/interns').set('Origin', 'http://evil.example').send({ firstName: 'A', lastName: 'B' });
    expect(res.status).toBe(403);
  });
});

describe('intern records and the checklist', () => {
  let intern: InternRecord;

  // These tests are about records, not the Google reviews rule (on by default): it has its own tests further down.
  beforeAll(async () => {
    expect((await agent.put('/api/settings').send({ reviewsRequired: false })).status).toBe(200);
  });

  it('validates and creates a profile', async () => {
    const missing = await agent.post('/api/interns').send({ firstName: 'Ana' });
    expect(missing.status).toBe(400);
    expect(missing.body.field).toBe('lastName');
    const badDates = await agent
      .post('/api/interns')
      .send({ firstName: 'Ana', lastName: 'Reyes', startDate: '2026-06-10', endDate: '2026-06-01' });
    expect(badDates.body.field).toBe('endDate');

    const res = await agent.post('/api/interns').send({
      firstName: 'Ana',
      middleName: 'Lopez',
      lastName: 'Reyes',
      school: 'Sample State University',
      course: 'BS Information Technology',
      requiredHours: '486',
      startDate: '2026-06-01',
      endDate: '2026-09-30',
    });
    expect(res.status).toBe(201);
    intern = res.body;
    expect(intern.fullName).toBe('Ana L. Reyes');
    expect(intern.profile.requiredHours).toBe(486);
    expect(intern.requirements).toHaveLength(5);
    expect(intern.requirements.every((item) => item.status === 'missing')).toBe(true);
  });

  it('tracks a scan, the submitted box and the original', async () => {
    const res = await agent
      .put(`/api/interns/${intern.id}/requirements/medical_certificate/file`)
      .attach('file', PDF, 'medical.pdf');
    expect(res.status).toBe(200);
    let item = (res.body as InternRecord).requirements.find((r) => r.key === 'medical_certificate')!;
    expect(item.submitted).toBe(true);
    expect(item.status).toBe('needs_original'); // scan in, physical copy still to come

    const received = await agent
      .patch(`/api/interns/${intern.id}/requirements/medical_certificate`)
      .send({ originalReceived: true });
    item = (received.body as InternRecord).requirements.find((r) => r.key === 'medical_certificate')!;
    expect(item.status).toBe('complete');

    const file = await agent.get(`/api/files/${item.file!.id}`);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toContain('application/pdf');
  });

  it('keeps batches, work days, outcomes, remarks and the day a physical copy came in', async () => {
    // A record of its own, removed at the end, so the other tests keep theirs as they were.
    const created = await agent.post('/api/interns').send({ firstName: 'Bea', lastName: 'Cruz', requiredHours: 300, startDate: '2026-06-01' });
    const id = (created.body as InternRecord).id;
    const reqItem = (record: InternRecord, key: string) => record.requirements.find((item) => item.key === key)!;

    expect((await agent.patch(`/api/interns/${id}`).send({ batch: 10 })).status).toBe(200);
    let res = await agent.patch(`/api/interns/${id}`).send({ workDays: ['sat', 'sun', 'mon', 'tue', 'wed'], remarks: 'Stayed on as a volunteer' });
    expect(res.status).toBe(200);
    expect((res.body as InternRecord).profile).toMatchObject({ batch: 10, workDays: ['mon', 'tue', 'wed', 'sat', 'sun'], remarks: 'Stayed on as a volunteer' });
    expect((await agent.patch(`/api/interns/${id}`).send({ workDays: [] })).status).toBe(400);
    expect((await agent.patch(`/api/interns/${id}`).send({ batch: 'ten' })).status).toBe(400);

    const saved = await agent.put('/api/batches/10').send({ startsOn: '2026-10-26', notes: 'October intake' });
    expect(saved.status).toBe(200);
    expect((saved.body as BatchInfo[]).find((batch) => batch.number === 10)).toMatchObject({ startsOn: '2026-10-26', notes: 'October intake', interns: 1, current: 1 });

    // The physical copy's day: today when ticked, then the day HR types; none once unticked.
    res = await agent.patch(`/api/interns/${id}/requirements/clearance`).send({ originalReceived: true });
    expect(reqItem(res.body, 'clearance').receivedOn).toBe(todayIso());
    res = await agent.patch(`/api/interns/${id}/requirements/clearance`).send({ receivedOn: '2026-10-05' });
    expect(reqItem(res.body, 'clearance').receivedOn).toBe('2026-10-05');
    expect((await agent.patch(`/api/interns/${id}/requirements/clearance`).send({ receivedOn: '05/10/2026' })).status).toBe(400);

    // Not needed (the HR sheet's N/A) counts as done and is not asked for.
    res = await agent.patch(`/api/interns/${id}/requirements/endorsement_letter`).send({ notNeeded: true });
    expect(reqItem(res.body, 'endorsement_letter').status).toBe('not_needed');
    const row = ((await agent.get('/api/interns')).body as InternSummary[]).find((intern) => intern.id === id)!;
    expect(row.pendingRequirements).not.toContain('endorsement_letter');
    expect(row).toMatchObject({ batch: 10, workDays: ['mon', 'tue', 'wed', 'sat', 'sun'], outcome: '' });

    // An outcome shows instead of the worked-out status. Completed earns a certificate until one is recorded.
    res = await agent.patch(`/api/interns/${id}`).send({ outcome: 'completed' });
    expect((res.body as InternRecord).internshipStatus).toBe('completed');
    const flagged = (items: AttentionItem[]) => items.find((item) => item.key === 'certificate')?.interns.some((intern) => intern.id === id) ?? false;
    expect(flagged((await agent.get('/api/attention')).body)).toBe(true);
    res = await agent.put(`/api/interns/${id}/documents/coc/outside`).send({ issuedOn: '2026-03-25' });
    expect((res.body as InternRecord).documents.find((doc) => doc.key === 'coc')).toMatchObject({ source: 'outside', issuedOn: '2026-03-25', file: null });
    expect(flagged((await agent.get('/api/attention')).body)).toBe(false);

    // A terminated intern is not chased for papers or hours.
    res = await agent.patch(`/api/interns/${id}`).send({ outcome: 'terminated' });
    expect((res.body as InternRecord).internshipStatus).toBe('terminated');
    const attention = (await agent.get('/api/attention')).body as AttentionItem[];
    expect(attention.some((item) => item.interns.some((intern) => intern.id === id))).toBe(false);
    const actions = ((await agent.get(`/api/interns/${id}/activity`)).body as { action: string }[]).map((entry) => entry.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'Put the intern in Batch 10',
        'Marked the internship as Terminated',
        'Marked the Recommendation or Endorsement Letter as not needed',
        'Set the day the physical copy of the NBI or Police Clearance came in to Oct 5, 2026',
      ]),
    );

    expect((await agent.delete(`/api/interns/${id}`)).status).toBe(204);
  });

  it('saves only what changed in Edit profile, and does not overwrite a change made meanwhile', async () => {
    const created = (await agent.post('/api/interns').send({ firstName: 'Mia', lastName: 'Tan', phone: '0917 123 4567', requiredHours: 300, completedHours: 120 }))
      .body as InternRecord;
    const id = created.id;
    const opened = created.profile;

    // While HR has the form open, someone else updates the hours. HR then changes only the school: the new hours stay.
    expect((await agent.patch(`/api/interns/${id}`).send({ completedHours: 128 })).status).toBe(200);
    let res = await agent.patch(`/api/interns/${id}`).send({ school: 'Polytechnic University of the Philippines', expected: { school: opened.school } });
    expect(res.status).toBe(200);
    expect((res.body as InternRecord).profile).toMatchObject({ school: 'Polytechnic University of the Philippines', completedHours: 128 });

    // Someone else changes the mobile number; HR's form, opened before that, changes it too: nothing is saved.
    expect((await agent.patch(`/api/interns/${id}`).send({ phone: '0918 222 3333' })).status).toBe(200);
    res = await agent.patch(`/api/interns/${id}`).send({ phone: '0919 444 5555', course: 'BS Information Technology', expected: { phone: opened.phone, course: '' } });
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('mobile number');
    expect(((await agent.get(`/api/interns/${id}`)).body as InternRecord).profile).toMatchObject({ phone: '0918 222 3333', course: '' });

    expect((await agent.delete(`/api/interns/${id}`)).status).toBe(204);
  });

  it('exports interns to Excel, one tab per batch or the interns shown', async () => {
    const make = async (firstName: string, batch: number | null, extra: Record<string, unknown> = {}) =>
      ((await agent.post('/api/interns').send({ firstName, lastName: 'Reyes', batch, requiredHours: 300, ...extra })).body as InternRecord).id;
    const ids = [
      await make('Ivy', 4, { startDate: '2026-06-01', endDate: '2026-08-14' }),
      await make('Jun', 3),
      await make('Kim', 4, { startDate: '2026-11-02' }),
      await make('Lea', null),
    ];
    // The file as bytes, not parsed as text.
    const binary = (res: unknown, done: (err: Error | null, body: Buffer) => void) => {
      const stream = res as NodeJS.ReadableStream;
      const chunks: Buffer[] = [];
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('end', () => done(null, Buffer.concat(chunks)));
    };
    const exported = async (body: object) => {
      const res = await agent.post('/api/export/interns').send(body).buffer(true).parse(binary);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('spreadsheetml.sheet');
      expect(res.headers['content-disposition']).toContain('.xlsx');
      return readWorkbook(res.body as Buffer).tabs;
    };
    const text = (cell: unknown) => (cell === null || cell === undefined ? '' : String(cell));
    const excelDay = (iso: string) => (Date.parse(`${iso}T00:00:00Z`) - Date.parse('1899-12-30T00:00:00Z')) / 86_400_000;

    // Batches: one tab each, oldest first, then interns with no batch; no Batch column inside a batch's tab.
    let tabs = await exported({ batches: [4, null, 3] });
    expect(tabs.map((tab) => tab.name)).toEqual(['Batch 3', 'Batch 4', 'No batch']);
    const batch4 = tabs[1];
    const header = batch4.rows[0].cells.map(text);
    expect(header.slice(0, 3)).toEqual(['Name', 'Employee ID', 'School']);
    expect(header).not.toContain('Batch');
    expect(header).toEqual(expect.arrayContaining(['Start date', 'End date', 'Work days', 'Medical Certificate', 'Archived']));
    const names = batch4.rows.slice(1).map((row) => text(row.cells[0]));
    expect(names).toEqual(['Ivy Reyes', 'Kim Reyes']);
    // Dates are real dates (Excel day numbers), so they sort and filter as dates.
    const ivy = batch4.rows[1].cells;
    expect(ivy[header.indexOf('Start date')]).toBe(excelDay('2026-06-01'));
    expect(ivy[header.indexOf('End date')]).toBe(excelDay('2026-08-14'));
    expect(text(ivy[header.indexOf('Work days')])).toBe('Mon–Fri');
    expect(tabs[2].rows.slice(1).some((row) => text(row.cells[0]) === 'Lea Reyes')).toBe(true);
    // The HR sheet's other columns: the certificate given and the remarks (blank when there are none).
    expect(header).toEqual(expect.arrayContaining(['Certificate of Completion', 'Remarks']));
    expect(text(ivy[header.indexOf('Certificate of Completion')])).toBe('');
    // A current intern with nothing in: "Not submitted", and the count.
    expect(text(ivy[header.indexOf('Medical Certificate')])).toBe('Not submitted');
    expect(text(ivy[header.indexOf('Requirements complete')])).toBe('0 of 5');

    // A past intern whose sheet tab had no Schedule and no requirement columns: those stay blank, not guessed.
    ctx.db.prepare("UPDATE interns SET work_days = '' WHERE id = ?").run(ids[1]);
    expect((await agent.patch(`/api/interns/${ids[1]}`).send({ remarks: 'Volunteer' })).status).toBe(200);
    expect((await agent.put(`/api/interns/${ids[1]}/documents/coc/outside`).send({ issuedOn: '2025-03-25' })).status).toBe(200);
    expect((await agent.patch(`/api/interns/${ids[1]}`).send({ archived: true })).status).toBe(200);
    expect(((await agent.get(`/api/interns/${ids[1]}`)).body as InternRecord).profile.workDays).toEqual([]);
    tabs = await exported({ batches: [3] });
    const pastHeader = tabs[0].rows[0].cells.map(text);
    const jun = tabs[0].rows[1].cells;
    expect(text(jun[0])).toBe('Jun Reyes');
    for (const column of ['Work days', 'Requirements complete', 'Medical Certificate', 'CV or Résumé']) expect(text(jun[pastHeader.indexOf(column)])).toBe('');
    expect(text(jun[pastHeader.indexOf('Archived')])).toBe('Yes');
    expect(text(jun[pastHeader.indexOf('Certificate of Completion')])).toBe('Given');
    expect(text(jun[pastHeader.indexOf('Remarks')])).toBe('Volunteer');

    // The interns shown on the list: one tab, in the order given, with the Batch column.
    tabs = await exported({ internIds: [ids[2], ids[1]] });
    expect(tabs.map((tab) => tab.name)).toEqual(['Interns']);
    expect(tabs[0].rows[0].cells.map(text).slice(0, 3)).toEqual(['Name', 'Employee ID', 'Batch']);
    expect(tabs[0].rows.slice(1).map((row) => [text(row.cells[0]), row.cells[2]])).toEqual([
      ['Kim Reyes', 4],
      ['Jun Reyes', 3],
    ]);

    expect((await agent.post('/api/export/interns').send({ batches: [] })).status).toBe(400);
    expect((await agent.post('/api/export/interns').send({ batches: [999] })).status).toBe(400);
    expect((await agent.post('/api/export/interns').send({})).status).toBe(400);
    for (const id of ids) expect((await agent.delete(`/api/interns/${id}`)).status).toBe(204);
  });

  it('makes intern links for a whole batch at once, keeping links that are still open', async () => {
    const make = async (firstName: string) => ((await agent.post('/api/interns').send({ firstName, lastName: 'Lim' })).body as InternRecord).id;
    const [ana, ben, cy] = [await make('Ana'), await make('Ben'), await make('Cy')];
    // Ben already has an open link; it must keep working.
    const bens = ((await agent.post(`/api/interns/${ben}/link`).send({ days: 14 })).body as InternRecord).link!.token;

    let res = await agent.post('/api/links/batch').send({ internIds: [ana, ben], days: 30 });
    expect(res.status).toBe(200);
    const body = res.body as { made: number[]; records: InternRecord[] };
    expect(body.made).toEqual([ana]);
    expect(body.records.map((record) => record.id)).toEqual([ana, ben]);
    expect(body.records[0].link).toMatchObject({ revoked: false, expired: false });
    // Open to the very end of the 30th day in the office (Manila), and that is the day it shows and logs.
    expect(body.records[0].link!.expiresAt).toBe(endOfOfficeDay(30));
    expect(officeDay(body.records[0].link!.expiresAt)).toBe(addDaysIso(todayIso(), 30));
    expect(officeDay('2026-11-28T23:30:00.000Z')).toBe('2026-11-29'); // 7:30 AM in Manila, the next day in UTC terms
    expect(body.records[1].link!.token).toBe(bens);
    // The list says what each one still owes a link for: Ana has no mobile number, school, course, emergency contact,
    // required OJT hours or start date.
    const listed = ((await agent.get('/api/interns')).body as InternSummary[]).find((intern) => intern.id === ana)!;
    expect(listed.detailsMissing).toBe(6);
    // Each link is the intern's own.
    expect(body.records[0].link!.token).not.toBe(bens);
    expect(((await request(app).get(`/api/submit/${body.records[0].link!.token}`)).body as SubmissionView).firstName).toBe('Ana');

    // An archived intern stops the whole batch, so nothing is half done; bad days, empty and repeated lists are refused.
    expect((await agent.patch(`/api/interns/${cy}`).send({ archived: true })).status).toBe(200);
    res = await agent.post('/api/links/batch').send({ internIds: [cy], days: 14 });
    expect(res.status).toBe(400);
    expect(((await agent.get(`/api/interns/${cy}`)).body as InternRecord).link).toBeNull();
    expect((await agent.post('/api/links/batch').send({ internIds: [ana], days: 999 })).status).toBe(400);
    expect((await agent.post('/api/links/batch').send({ internIds: [] })).status).toBe(400);
    expect((await agent.post('/api/links/batch').send({ internIds: [ana, ana] })).status).toBe(400);
    expect((await agent.post('/api/links/batch').send({ internIds: [999999] })).status).toBe(404);

    const actions = ((await agent.get(`/api/interns/${ana}/activity`)).body as { action: string }[]).map((entry) => entry.action);
    expect(actions.some((action) => action.startsWith('Made a new intern link, open until'))).toBe(true);
    for (const id of [ana, ben, cy]) expect((await agent.delete(`/api/interns/${id}`)).status).toBe(204);
  });

  it('suspends an intern on certain weekdays for a while, and lifts it', async () => {
    const id = ((await agent.post('/api/interns').send({ firstName: 'Rio', lastName: 'Dizon', requiredHours: 300 })).body as InternRecord).id;
    const today = todayIso();
    const lastWeek = addDaysIso(today, -7);
    const nextWeek = addDaysIso(today, 7);

    let res = await agent.post(`/api/interns/${id}/suspensions`).send({ days: ['tue'], startsOn: lastWeek, endsOn: nextWeek, reason: '3 lates' });
    expect(res.status).toBe(201);
    expect((res.body as InternRecord).suspensions).toMatchObject([{ days: ['tue'], startsOn: lastWeek, endsOn: nextWeek, reason: '3 lates' }]);
    const running = (res.body as InternRecord).suspensions[0].id;
    const row = async () => ((await agent.get('/api/interns')).body as InternSummary[]).find((intern) => intern.id === id)!;
    expect((await row()).suspensions.map((item) => item.id)).toEqual([running]);

    // Weekdays only, at least one; a first day; a last day after it (or none, until lifted).
    for (const bad of [
      { days: [], startsOn: today },
      { days: ['sat'], startsOn: today },
      { days: ['tue'], startsOn: 'next week' },
      { days: ['tue'], startsOn: today, endsOn: lastWeek },
    ]) {
      expect((await agent.post(`/api/interns/${id}/suspensions`).send(bad)).status).toBe(400);
    }

    // One that has not started is removed when lifted.
    res = await agent.post(`/api/interns/${id}/suspensions`).send({ days: ['fri', 'tue'], startsOn: addDaysIso(today, 3) });
    const upcoming = (res.body as InternRecord).suspensions.find((item) => item.id !== running)!;
    expect(upcoming).toMatchObject({ days: ['tue', 'fri'], endsOn: null, reason: '' });
    res = await agent.post(`/api/interns/${id}/suspensions/${upcoming.id}/lift`);
    expect((res.body as InternRecord).suspensions.map((item) => item.id)).toEqual([running]);

    // One that is running ends yesterday, stays on the record, and leaves the list.
    res = await agent.post(`/api/interns/${id}/suspensions/${running}/lift`);
    expect((res.body as InternRecord).suspensions[0].endsOn).toBe(addDaysIso(today, -1));
    expect((await row()).suspensions).toEqual([]);
    expect((await agent.post(`/api/interns/${id}/suspensions/${running}/lift`)).status).toBe(400);
    expect((await agent.post(`/api/interns/${id}/suspensions/999999/lift`)).status).toBe(404);

    const actions = ((await agent.get(`/api/interns/${id}/activity`)).body as { action: string }[]).map((entry) => entry.action);
    expect(actions.some((action) => action.startsWith('Suspended the intern: Every Tuesday, ') && action.endsWith('(3 lates)'))).toBe(true);
    expect(actions.some((action) => action.startsWith('Removed a suspension before it started: Every Tuesday and Friday'))).toBe(true);
    expect(actions.some((action) => action.startsWith('Lifted the suspension: Every Tuesday, '))).toBe(true);

    expect((await agent.delete(`/api/interns/${id}`)).status).toBe(204);
  });

  it('asks batches before scanned copies started for physical copies only', async () => {
    const created = await agent.post('/api/interns').send({ firstName: 'Lia', lastName: 'Ramos', requiredHours: 300, startDate: '2025-03-03' });
    const id = (created.body as InternRecord).id;
    expect((await agent.patch(`/api/interns/${id}`).send({ batch: 4 })).status).toBe(200);
    expect((await agent.patch(`/api/interns/${id}/requirements/clearance`).send({ originalReceived: true })).status).toBe(200);
    const clearance = (record: InternRecord) => record.requirements.find((item) => item.key === 'clearance')!;
    const scanFlagged = async () =>
      ((await agent.get('/api/attention')).body as AttentionItem[]).find((item) => item.key === 'scan')?.interns.some((intern) => intern.id === id) ?? false;

    // Every batch is asked for scans until a first batch is set.
    let record = (await agent.get(`/api/interns/${id}`)).body as InternRecord;
    expect(record.scansNeeded).toBe(true);
    expect(clearance(record).status).toBe('needs_scan');
    expect(await scanFlagged()).toBe(true);

    expect((await agent.put('/api/settings').send({ scansFromBatch: 'ten' })).status).toBe(400);
    expect((await agent.put('/api/settings').send({ scansFromBatch: 10 })).body.settings.scansFromBatch).toBe(10);
    record = (await agent.get(`/api/interns/${id}`)).body as InternRecord;
    expect(record.scansNeeded).toBe(false);
    expect(clearance(record).status).toBe('complete');
    const row = ((await agent.get('/api/interns')).body as InternSummary[]).find((intern) => intern.id === id)!;
    expect(row.requirements.find((cell) => cell.key === 'clearance')).toMatchObject({ status: 'complete', scan: null, physical: true });
    expect(row.requirementsComplete).toBe(1);
    expect(await scanFlagged()).toBe(false);

    // Batch 10 and later still need both copies.
    record = (await agent.patch(`/api/interns/${id}`).send({ batch: 10 })).body as InternRecord;
    expect(record.scansNeeded).toBe(true);
    expect(clearance(record).status).toBe('needs_scan');

    expect((await agent.put('/api/settings').send({ scansFromBatch: null })).body.settings.scansFromBatch).toBe(null);
    expect((await agent.delete(`/api/interns/${id}`)).status).toBe(204);
  });

  it('rejects files that are not what the item accepts', async () => {
    const res = await agent
      .put(`/api/interns/${intern.id}/requirements/mou/file`)
      .attach('file', Buffer.from('hello'), 'mou.pdf');
    expect(res.status).toBe(400);
  });

  it('keeps a replaced scan in the trash so Undo can swap it back, then deletes it for good', async () => {
    await agent.put(`/api/interns/${intern.id}/requirements/mou/file`).attach('file', PDF, 'mou-1.pdf');
    const before = uploads().length;
    const replaced = await agent.put(`/api/interns/${intern.id}/requirements/mou/file`).attach('file', PNG, 'mou-2.png');
    expect(replaced.body.undoId).toBeGreaterThan(0);
    expect(uploads().length).toBe(before + 1); // the first scan waits in the trash
    const mou = (record: InternRecord) => record.requirements.find((item) => item.key === 'mou')!.file;
    expect(mou(replaced.body as InternRecord)!.originalName).toBe('mou-2.png');

    // Undo puts the first scan back; the second one goes to the trash in turn.
    const undone = await agent.post(`/api/undo/${replaced.body.undoId}`);
    expect(undone.status).toBe(200);
    expect(mou(undone.body.record as InternRecord)!.originalName).toBe('mou-1.pdf');
    const actions = ((await agent.get(`/api/interns/${intern.id}/activity`)).body as { action: string }[]).map((entry) => entry.action);
    expect(actions).toEqual(expect.arrayContaining(['Replaced the file for Memorandum of Understanding (MOU): mou-2.png', 'Undid replacing the file for Memorandum of Understanding (MOU)']));

    // After the undo window, whatever waits in the trash is deleted from disk.
    purgeTrash(ctx, Date.now() + 31 * 60_000);
    expect(uploads().length).toBe(before);
  });

  it('puts a removed scan back with Undo, unless a new one came in since', async () => {
    const removed = await agent.delete(`/api/interns/${intern.id}/requirements/medical_certificate/file`);
    expect(removed.status).toBe(200);
    expect(removed.body.undoId).toBeGreaterThan(0);
    expect((removed.body as InternRecord).requirements.find((r) => r.key === 'medical_certificate')!.file).toBeNull();
    const undone = await agent.post(`/api/undo/${removed.body.undoId}`);
    expect(undone.status).toBe(200);
    expect((undone.body.record as InternRecord).requirements.find((r) => r.key === 'medical_certificate')!.file).not.toBeNull();

    const again = await agent.delete(`/api/interns/${intern.id}/requirements/medical_certificate/file`);
    await agent.put(`/api/interns/${intern.id}/requirements/medical_certificate/file`).attach('file', PDF, 'medical-2.pdf');
    expect((await agent.post(`/api/undo/${again.body.undoId}`)).status).toBe(409);
    const files = uploads().length;
    purgeTrash(ctx, Date.now() + 31 * 60_000);
    expect(uploads().length).toBe(files - 1); // the replaced scan is gone for good
  });

  it('asks for a printed CV for the paper file too', async () => {
    const res = await agent.put(`/api/interns/${intern.id}/requirements/resume/file`).attach('file', PDF, 'Peñaflor CV.pdf');
    const item = (res.body as InternRecord).requirements.find((r) => r.key === 'resume')!;
    expect(item.status).toBe('needs_original');
    expect(item.file!.originalName).toBe('Peñaflor CV.pdf');
    const done = await agent.patch(`/api/interns/${intern.id}/requirements/resume`).send({ originalReceived: true });
    expect((done.body as InternRecord).requirements.find((r) => r.key === 'resume')!.status).toBe('complete');
  });

  it('lists interns with their progress', async () => {
    const list = await agent.get('/api/interns');
    expect(list.body[0].requirementsComplete).toBe(2);
    expect(list.body[0].pendingRequirements).toEqual(['clearance', 'mou', 'endorsement_letter']);
  });

  describe('submission link', () => {
    let token: string;

    it('lets the intern fill in their own details and upload, nothing more', async () => {
      const made = await agent.post(`/api/interns/${intern.id}/link`).send({ days: 7 });
      token = (made.body as InternRecord).link!.token;
      const view = await request(app).get(`/api/submit/${token}`);
      expect(view.status).toBe(200);
      expect((view.body as SubmissionView).firstName).toBe('Ana');
      // The internship as the record has it: the intern answers these too.
      expect((view.body as SubmissionView).internship).toEqual({ requiredHours: 486, startDate: '2026-06-01', workDays: ['mon', 'tue', 'wed', 'thu', 'fri'], pending: [] });

      // Every detail is checked together; the answer names each field that needs fixing.
      const partial = await request(app).patch(`/api/submit/${token}/profile`).send({ phone: '12345', requiredHours: 'lots' });
      expect(partial.status).toBe(400);
      expect(Object.keys(partial.body.fields)).toEqual(
        expect.arrayContaining(['gender', 'phone', 'email', 'address', 'emergencyContactName', 'emergencyContactPhone', 'requiredHours']),
      );
      expect(partial.body.fields.phone).toMatch(/11-digit/);
      const details = {
        firstName: 'ana',
        middleName: 'Lopez',
        lastName: 'REYES',
        suffix: '',
        gender: 'female',
        phone: '+63 917 000 0000',
        email: 'Ana.Reyes@Example.test',
        address: '12 Mabini St., Brgy. San Antonio, Pasig City',
        emergencyContactName: 'maria reyes',
        emergencyContactPhone: '0917 000 0000',
        school: 'Sample State University',
        course: 'BS Information Technology',
      };
      const sameNumber = await request(app).patch(`/api/submit/${token}/profile`).send(details);
      expect(sameNumber.body).toMatchObject({ field: 'emergencyContactPhone', error: expect.stringMatching(/someone else/) });
      const saved = await request(app).patch(`/api/submit/${token}/profile`).send({ ...details, emergencyContactPhone: '(02) 8123 4567' });
      expect(saved.status).toBe(200);
      const record = (await agent.get(`/api/interns/${intern.id}`)).body as InternRecord;
      // Tidied: capitals, the mobile number's format and the email.
      expect(record.profile).toMatchObject({ firstName: 'Ana', lastName: 'Reyes', phone: '0917 000 0000', email: 'ana.reyes@example.test', emergencyContactName: 'Maria Reyes' });
      expect(record.profile.requiredHours).toBe(486);
      expect(record.submittedAt).toBeNull();

      const up = await request(app)
        .put(`/api/submit/${token}/requirements/clearance/file`)
        .field('variant', 'nbi')
        .attach('file', PDF, 'nbi.pdf');
      expect(up.status).toBe(200);
      const clearance = (up.body as SubmissionView).requirements.find((r) => r.key === 'clearance')!;
      expect(clearance).toMatchObject({ submitted: true, variant: 'nbi', fileName: 'nbi.pdf' });
    });

    it('fills internship details the record does not have; others wait for HR to use or keep', async () => {
      const send = (body: Record<string, unknown>) => request(app).patch(`/api/submit/${token}/profile`).send(body);
      const recordOf = async () => (await agent.get(`/api/interns/${intern.id}`)).body as InternRecord;
      const lastAction = async () => ((await agent.get(`/api/interns/${intern.id}/activity`)).body as { action: string }[])[0].action;

      // Checked like the other details.
      expect((await send({ requiredHours: '0' })).body.field).toBe('requiredHours');
      expect((await send({ requiredHours: '486.555' })).body.field).toBe('requiredHours');
      expect((await send({ startDate: '2019-12-31' })).body.field).toBe('startDate');
      expect((await send({ startDate: '' })).body.field).toBe('startDate');
      expect((await send({ workDays: ['mon', 'someday'] })).body.field).toBe('workDays');

      // HR already set 486 h, so 600 h waits; the start date is the same; work days were still the default, so they fill.
      const sent = await send({ requiredHours: '600', startDate: '2026-06-01', workDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'] });
      expect(sent.status).toBe(200);
      expect((sent.body as SubmissionView).internship).toEqual({ requiredHours: 600, startDate: '2026-06-01', workDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'], pending: ['requiredHours'] });
      let record = await recordOf();
      expect(record.profile.requiredHours).toBe(486);
      expect(record.profile.workDays).toEqual(['mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
      expect(record.proposals).toMatchObject([{ field: 'requiredHours', value: '600', current: '486', resolution: null }]);
      expect(await lastAction()).toBe('Says their school requires 600 h of OJT; the record has 486 h');

      // Their own answer they may correct themselves; sending again replaces the one waiting.
      await send({ workDays: ['mon', 'tue', 'wed', 'thu'] });
      await send({ requiredHours: '650' });
      record = await recordOf();
      expect(record.profile.workDays).toEqual(['mon', 'tue', 'wed', 'thu']);
      expect(record.proposals).toMatchObject([{ field: 'requiredHours', value: '650' }]);

      // The bell has Use and Keep on the newest line only.
      const bell = (await agent.get('/api/notifications')).body as NotificationsView;
      expect(bell.items[0]).toMatchObject({ action: 'Says their school requires 650 h of OJT; the record has 486 h', proposal: { id: record.proposals[0].id, value: '650' } });
      expect(bell.items.find((item) => item.action.includes('600 h'))!.proposal).toBeNull();

      // Keep: the record stays, the bell says so, and it cannot be answered twice.
      const kept = await agent.post(`/api/interns/${intern.id}/proposals/${record.proposals[0].id}`).send({ use: false });
      expect(kept.status).toBe(200);
      expect((kept.body as InternRecord).proposals).toEqual([]);
      expect((kept.body as InternRecord).profile.requiredHours).toBe(486);
      expect(await lastAction()).toBe('Kept the required OJT hours at 486 h (the intern sent 650 h)');
      expect(((await agent.get('/api/notifications')).body as NotificationsView).items[0].proposal).toMatchObject({ resolution: 'kept' });
      expect((await agent.post(`/api/interns/${intern.id}/proposals/${record.proposals[0].id}`).send({ use: true })).status).toBe(409);
      expect((await agent.post(`/api/interns/${intern.id}/proposals/${record.proposals[0].id}`).send({})).status).toBe(400);

      // Use: the record takes it.
      await send({ startDate: '2026-06-08' });
      record = await recordOf();
      const used = await agent.post(`/api/interns/${intern.id}/proposals/${record.proposals[0].id}`).send({ use: true });
      expect((used.body as InternRecord).profile.startDate).toBe('2026-06-08');
      expect(await lastAction()).toBe('Used the start date the intern sent: June 8, 2026 (was June 1, 2026)');

      // HR typing a value in the profile decides it too; sending the record's value withdraws it.
      await send({ requiredHours: '500' });
      expect((await agent.patch(`/api/interns/${intern.id}`).send({ requiredHours: 500 })).body.proposals).toEqual([]);
      await send({ requiredHours: '520' });
      expect((await send({ requiredHours: '500' })).body.internship.pending).toEqual([]);
      expect((await recordOf()).proposals).toEqual([]);

      // Back as it was for the tests that follow.
      await agent.patch(`/api/interns/${intern.id}`).send({ requiredHours: 486, startDate: '2026-06-01', workDays: ['mon', 'tue', 'wed', 'thu', 'fri'] });
    });

    it('takes the internship from a new intern, and needs it before submitting', async () => {
      const made = (await agent.post('/api/interns').send({ firstName: 'Noel', lastName: 'Santos' })).body as InternRecord;
      const link = (await agent.post(`/api/interns/${made.id}/link`).send({ days: 7 })).body as InternRecord;
      const own = (body: Record<string, unknown>) => request(app).patch(`/api/submit/${link.link!.token}/profile`).send(body);
      const details = {
        firstName: 'Noel',
        middleName: '',
        lastName: 'Santos',
        suffix: '',
        gender: 'male',
        phone: '0917 555 0101',
        email: 'noel.santos@example.test',
        address: '8 Rizal Ave., Brgy. Poblacion, Makati City',
        emergencyContactName: 'Rosa Santos',
        emergencyContactPhone: '0917 555 0202',
        school: 'Sample State University',
        course: 'BS Accountancy',
      };
      expect((await own(details)).status).toBe(200);
      const early = await request(app).post(`/api/submit/${link.link!.token}/submit`).send({ confirm: true });
      expect(early.status).toBe(400);
      expect(Object.keys(early.body.fields)).toEqual(['requiredHours', 'startDate']);

      const filled = await own({ requiredHours: '486', startDate: '2026-06-15', workDays: 'mon,tue,wed,thu,fri' });
      expect((filled.body as SubmissionView).internship.pending).toEqual([]);
      let record = (await agent.get(`/api/interns/${made.id}`)).body as InternRecord;
      expect(record.profile).toMatchObject({ requiredHours: 486, startDate: '2026-06-15' });
      expect(((await agent.get(`/api/interns/${made.id}/activity`)).body as { action: string }[])[0].action).toBe('Updated required OJT hours, start date');
      // A typo of their own they fix without HR.
      await own({ requiredHours: '468' });
      record = (await agent.get(`/api/interns/${made.id}`)).body as InternRecord;
      expect(record.profile.requiredHours).toBe(468);
      expect(record.proposals).toEqual([]);
      await agent.delete(`/api/interns/${made.id}`);
    });

    it('joins photos of a paper document into one PDF, one page per photo', async () => {
      const sent = await request(app)
        .put(`/api/submit/${token}/requirements/medical_certificate/photos`)
        .attach('photos', photo(30, 40), 'page1.png')
        .attach('photos', photo(40, 30), 'page2.png');
      expect(sent.status).toBe(200);
      const medical = (sent.body as SubmissionView).requirements.find((r) => r.key === 'medical_certificate')!;
      expect(medical.submitted).toBe(true);
      expect(medical.fileName).toMatch(/photos\)\.pdf$/);

      const record = (await agent.get(`/api/interns/${intern.id}`)).body as InternRecord;
      const file = record.requirements.find((r) => r.key === 'medical_certificate')!.file!;
      const pdf = await agent.get(`/api/files/${file.id}`).buffer(true).parse((res, done) => {
        const parts: Buffer[] = [];
        res.on('data', (part: Buffer) => parts.push(part));
        res.on('end', () => done(null, Buffer.concat(parts)));
      });
      const doc = await PDFDocument.load(pdf.body as Buffer);
      // Upright photo on an upright page, sideways photo on a sideways page.
      expect(doc.getPages().map((page) => (page.getWidth() < page.getHeight() ? 'upright' : 'sideways'))).toEqual(['upright', 'sideways']);

      // Only pictures, and not too many pages.
      const notPhoto = await request(app).put(`/api/submit/${token}/requirements/medical_certificate/photos`).attach('photos', PDF, 'scan.pdf');
      expect(notPhoto.status).toBe(400);
      let tooMany = request(app).put(`/api/submit/${token}/requirements/medical_certificate/photos`);
      for (let i = 0; i < 11; i += 1) tooMany = tooMany.attach('photos', photo(4, 4), `p${i}.png`);
      const refused = await tooMany;
      expect(refused.status).toBe(400);
      expect(refused.body.error).toMatch(/10 pages/);
    });

    it('submits to HR once the details are complete, and notices changes made after', async () => {
      expect((await request(app).post(`/api/submit/${token}/submit`).send({})).body.field).toBe('confirm');
      // Each requirement is sent or marked "I'll send this later" before submitting.
      const unanswered = await request(app).post(`/api/submit/${token}/submit`).send({ confirm: true });
      expect(unanswered.status).toBe(400);
      expect(unanswered.body).toMatchObject({ field: 'requirements', error: expect.stringContaining("I'll send this later") });
      const before = (await request(app).get(`/api/submit/${token}`)).body as SubmissionView;
      const open = before.requirements.filter((item) => !item.fileName).map((item) => item.key);
      for (const key of open) {
        const marked = await request(app).put(`/api/submit/${token}/requirements/${key}/later`).send({ later: true });
        expect(marked.body.requirements.find((item: { key: string }) => item.key === key).later).toBe(true);
      }
      const sentKey = before.requirements.find((item) => item.fileName)!.key;
      expect((await request(app).put(`/api/submit/${token}/requirements/${sentKey}/later`).send({ later: true })).status).toBe(400);
      // HR sees it on the record.
      const marked = (await agent.get(`/api/interns/${intern.id}`)).body as InternRecord;
      expect(marked.requirements.filter((item) => item.later).map((item) => item.key).sort()).toEqual([...open].sort());
      const submitted = await request(app).post(`/api/submit/${token}/submit`).send({ confirm: true });
      expect(submitted.status).toBe(200);
      expect(submitted.body.submittedAt).toBeTruthy();
      expect(submitted.body.changedSinceSubmit).toBe(false);
      const record = (await agent.get(`/api/interns/${intern.id}`)).body as InternRecord;
      expect(record.submittedAt).toBe(submitted.body.submittedAt);
      const history = (await agent.get(`/api/interns/${intern.id}/activity`)).body as { action: string }[];
      expect(history.some((entry) => /^Submitted their onboarding details \(\d of 5 requirements sent, \d to follow\)$/.test(entry.action))).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 5));
      // Sending one of the "later" files clears its mark.
      const later = await request(app).put(`/api/submit/${token}/requirements/mou/file`).attach('file', PDF, 'mou.pdf');
      expect(later.body.changedSinceSubmit).toBe(true);
      expect(later.body.requirements.find((item: { key: string }) => item.key === 'mou')).toMatchObject({ later: false, fileName: 'mou.pdf' });
    });

    it('rings the bell for what the intern did, new since each HR account last looked', async () => {
      const before = (await agent.get('/api/notifications')).body as NotificationsView;
      expect(before.unseen).toBeGreaterThan(0);
      expect(before.items[0]).toMatchObject({ internId: intern.id, unseen: true });
      expect(before.items.some((item) => item.action.startsWith('Submitted their onboarding details'))).toBe(true);
      // Opening the bell marks them as seen for this account only.
      expect((await agent.post('/api/notifications/seen').send({ upTo: before.items[0].id })).status).toBe(204);
      expect(((await agent.get('/api/notifications')).body as NotificationsView).unseen).toBe(0);
      // HR's own changes do not ring it; the intern's next one does.
      await agent.patch(`/api/interns/${intern.id}`).send({ remarks: 'Checked by HR' });
      expect(((await agent.get('/api/notifications')).body as NotificationsView).unseen).toBe(0);
      const open = ((await request(app).get(`/api/submit/${token}`)).body as SubmissionView).requirements.find((item) => !item.fileName)!;
      await request(app).put(`/api/submit/${token}/requirements/${open.key}/later`).send({ later: !open.later });
      const after = (await agent.get('/api/notifications')).body as NotificationsView;
      expect(after.unseen).toBe(1);
      expect(after.items[0].action).toMatch(/later/);
      expect((await agent.post('/api/notifications/seen').send({ upTo: 'x' })).status).toBe(400);
    });

    it('stops working once HR turns it off', async () => {
      await agent.delete(`/api/interns/${intern.id}/link`);
      expect((await request(app).get(`/api/submit/${token}`)).status).toBe(410);
      expect((await request(app).get('/api/submit/not-a-real-token-at-all')).status).toBe(410);
      // Says whom to ask once HR has filled in their contact (Settings, Company); without it, just "Ask APG HR".
      expect((await request(app).get(`/api/submit/${token}`)).body.error).toBe('This link has expired or was turned off. Ask APG HR for a new link.');
      expect((await agent.put('/api/settings').send({ hrContact: 'HR office, local 104' })).body.settings.hrContact).toBe('HR office, local 104');
      expect((await request(app).get(`/api/submit/${token}`)).body.error).toBe('This link has expired or was turned off. Ask APG HR for a new link: HR office, local 104.');
      await agent.put('/api/settings').send({ hrContact: '' });
    });
  });

  it('tidies the employee ID and keeps it to one intern', async () => {
    const tidy = await agent.patch(`/api/interns/${intern.id}`).send({ employeeId: 'apg 2026 108' });
    expect(tidy.body.profile.employeeId).toBe('APG-2026-108');
    expect((await agent.patch(`/api/interns/${intern.id}`).send({ employeeId: 'APG-26-1' })).body.field).toBe('employeeId');
    const duplicate = await agent.post('/api/interns').send({ firstName: 'Dup', lastName: 'Licate', employeeId: 'APG-2026-108' });
    expect(duplicate.status).toBe(400);
    expect(duplicate.body.error).toContain('already has the employee ID');
  });

  describe('the bridge for APG Certify', () => {
    const key = () => ctx.bridgeKey;

    it('answers only with the app key, never to an HR sign-in', async () => {
      expect(key().length).toBeGreaterThanOrEqual(32);
      expect(fs.readFileSync(path.join(dataDir, 'bridge.key'), 'utf8').trim()).toBe(key());
      expect((await request(app).get('/api/bridge/interns')).status).toBe(401);
      expect((await agent.get('/api/bridge/interns')).status).toBe(401);
      expect((await request(app).get('/api/bridge/interns').set('X-APG-Bridge-Key', 'not-the-key-0123456789')).status).toBe(401);
      expect((await request(app).get('/api/bridge/interns').set('X-APG-Bridge-Key', key())).status).toBe(200);
    });

    it('gives Certify what certificates need, without contact details', async () => {
      await agent.patch(`/api/interns/${intern.id}`).send({ email: 'ana@example.test', phone: '09171234567', address: 'Pasig' });
      const list = (await request(app).get('/api/bridge/interns').set('X-APG-Bridge-Key', key())).body as Record<string, unknown>[];
      const mine = list.find((item) => item.id === intern.id)!;
      expect(mine).toMatchObject({ fullName: 'Ana L. Reyes', coc: null });
      // Only what it takes to pick the person: no papers, hours or school in the list.
      for (const key of ['requirements', 'completedHours', 'school', 'internshipStatus']) expect(Object.keys(mine)).not.toContain(key);
      const detail = await request(app).get(`/api/bridge/interns/${intern.id}`).set('X-APG-Bridge-Key', key());
      expect(detail.body.profile).toMatchObject({ firstName: 'Ana', requiredHours: 486, email: '', phone: '', address: '' });
      expect((await request(app).get('/api/bridge/interns/99999').set('X-APG-Bridge-Key', key())).status).toBe(404);
    });

    it('files the Certificate of Completion Certify issues on the Documents tab', async () => {
      const missingActor = await request(app).put(`/api/bridge/interns/${intern.id}/coc`).set('X-APG-Bridge-Key', key()).attach('file', PDF, 'coc.pdf');
      expect(missingActor.status).toBe(400);
      const filed = await request(app)
        .put(`/api/bridge/interns/${intern.id}/coc`)
        .set('X-APG-Bridge-Key', key())
        .field('actor', 'Test HR')
        .attach('file', PDF, 'Certificate of Completion - Ana L. Reyes.pdf');
      expect(filed.status).toBe(200);
      expect(filed.body).toMatchObject({ source: 'generated', file: { originalName: 'Certificate of Completion - Ana L. Reyes.pdf', uploadedBy: 'Test HR (Certify)' } });
      const record = (await agent.get(`/api/interns/${intern.id}`)).body as InternRecord;
      expect(record.documents.find((doc) => doc.key === 'coc')!.source).toBe('generated');
      const pdf = await request(app).get(`/api/bridge/interns/${intern.id}/coc`).set('X-APG-Bridge-Key', key()).buffer(true);
      expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
      // The finished intern with a certificate no longer shows under "needs a certificate".
      expect(((await agent.get('/api/attention')).body as AttentionItem[]).find((item) => item.key === 'certificate')?.interns.some((i) => i.id === intern.id) ?? false).toBe(false);
    });
  });

  it('deletes the record and every file', async () => {
    const res = await agent.delete(`/api/interns/${intern.id}`);
    expect(res.status).toBe(204);
    purgeTrash(ctx, Date.now() + 31 * 60_000);
    expect(uploads()).toHaveLength(0);
    expect((await agent.get(`/api/interns/${intern.id}`)).status).toBe(404);
  });

  it('keeps the day new hours were counted up to', async () => {
    const made = (await agent.post('/api/interns').send({ firstName: 'Hours', lastName: 'Asof', startDate: '2026-11-02', requiredHours: '80' })).body as InternRecord;
    expect(made.hoursAsOf).toBeNull();
    // Given with the hours, and on the list too; a day in the future is refused.
    const yesterday = addDaysIso(todayIso(), -1);
    const saved = (await agent.patch(`/api/interns/${made.id}`).send({ completedHours: 40, hoursAsOf: yesterday })).body as InternRecord;
    expect(saved.hoursAsOf).toBe(yesterday);
    expect(((await agent.get('/api/interns')).body as InternSummary[]).find((intern) => intern.id === made.id)!.hoursAsOf).toBe(yesterday);
    expect((await agent.patch(`/api/interns/${made.id}`).send({ completedHours: 41, hoursAsOf: addDaysIso(todayIso(), 2) })).status).toBe(400);
    // Without one, today; other changes leave it alone.
    expect(((await agent.patch(`/api/interns/${made.id}`).send({ completedHours: 42 })).body as InternRecord).hoursAsOf).toBe(todayIso());
    expect(((await agent.patch(`/api/interns/${made.id}`).send({ remarks: 'Note' })).body as InternRecord).hoursAsOf).toBe(todayIso());
    await agent.delete(`/api/interns/${made.id}`);
  });

  it('never gives a deleted intern\'s number to someone new, so Certify cannot mix them up', async () => {
    const newest = (await agent.post('/api/interns').send({ firstName: 'Newest', lastName: 'Intern' })).body as InternRecord;
    const highest = Math.max(...((await agent.get('/api/interns')).body as InternSummary[]).map((one) => one.id));
    expect(newest.id).toBe(highest);
    expect((await agent.delete(`/api/interns/${newest.id}`)).status).toBe(204);
    const next = (await agent.post('/api/interns').send({ firstName: 'Next', lastName: 'Intern' })).body as InternRecord;
    expect(next.id).toBe(newest.id + 1);
    expect((await agent.delete(`/api/interns/${next.id}`)).status).toBe(204);
    // After a restore from an older backup: numbers APG Certify already knows are skipped too.
    expect(raiseInternIdFloor(ctx.db, next.id + 10)).toBe(true);
    expect(raiseInternIdFloor(ctx.db, next.id + 5)).toBe(false); // never lowers it
    const afterRestore = (await agent.post('/api/interns').send({ firstName: 'After', lastName: 'Restore' })).body as InternRecord;
    expect(afterRestore.id).toBe(next.id + 11);
    expect((await agent.delete(`/api/interns/${afterRestore.id}`)).status).toBe(204);
  });
});

describe('admins, staff, the activity log and backups', () => {
  let staff: ReturnType<typeof hr>;

  beforeAll(async () => {
    const made = await agent.post('/api/users').send({ name: 'Staff Member', email: 'staff@example.test', password: 'staff-pass-123' });
    expect(made.status).toBe(201);
    expect(made.body.role).toBe('staff'); // new accounts are staff unless chosen otherwise
    staff = hr();
    expect((await staff.post('/api/auth/login').send({ email: 'staff@example.test', password: 'staff-pass-123' })).status).toBe(200);
  });

  it('lets staff do the daily work but not admin tasks', async () => {
    const intern = await staff.post('/api/interns').send({ firstName: 'Lia', lastName: 'Cruz' });
    expect(intern.status).toBe(201);
    expect((await staff.patch(`/api/interns/${intern.body.id}`).send({ completedHours: 12.5 })).status).toBe(200);
    expect((await staff.delete(`/api/interns/${intern.body.id}`)).status).toBe(403);
    expect((await staff.put('/api/settings').send({ companyName: 'X' })).status).toBe(403);
    expect((await staff.post('/api/users').send({ name: 'A', email: 'a@example.test', password: 'whatever-123' })).status).toBe(403);
    expect((await staff.get('/api/backup/download')).status).toBe(403);
    expect((await agent.delete(`/api/interns/${intern.body.id}`)).status).toBe(204);
  });

  it('lists what needs attention, most urgent first', async () => {
    const shift = (days: number) => {
      const date = new Date(`${todayIso()}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() + days);
      return date.toISOString().slice(0, 10);
    };
    const finished = await agent
      .post('/api/interns')
      .send({ firstName: 'Fina', lastName: 'Lopez', startDate: shift(-120), endDate: shift(-2), requiredHours: '100', completedHours: '100' });
    // Past the end date with hours still short: not finished, so not due a certificate; the internship goes on.
    const overdue = await agent
      .post('/api/interns')
      .send({ firstName: 'Gino', lastName: 'Cruz', startDate: shift(-120), endDate: shift(-2), requiredHours: '100', completedHours: '40' });
    const behind = await agent
      .post('/api/interns')
      .send({ firstName: 'Paolo', lastName: 'Ramos', startDate: shift(-60), endDate: shift(20), requiredHours: '486' });

    const items = (await staff.get('/api/attention')).body as AttentionItem[];
    const names = (key: AttentionItem['key']) => items.find((item) => item.key === key)?.interns.map((intern) => intern.name) ?? [];
    expect(names('certificate')).toContain('Fina Lopez');
    expect(names('behind')).toContain('Paolo Ramos');
    expect(names('ending')).toContain('Paolo Ramos');
    expect(names('scan')).toEqual(expect.arrayContaining(['Fina Lopez', 'Paolo Ramos']));
    expect(names('ending')).not.toContain('Fina Lopez');
    expect(names('certificate')).not.toContain('Gino Cruz');
    expect(items.find((item) => item.key === 'ending')!.interns.find((intern) => intern.name === 'Gino Cruz')!.note).toMatch(/^End date passed /);
    const keys = items.map((item) => item.key);
    expect(keys.indexOf('certificate')).toBeLessThan(keys.indexOf('ending'));
    expect(items.every((item) => item.count === item.interns.length && item.count > 0)).toBe(true);

    await agent.delete(`/api/interns/${finished.body.id}`);
    await agent.delete(`/api/interns/${behind.body.id}`);
    await agent.delete(`/api/interns/${overdue.body.id}`);
  });

  it('keeps a school directory, linked to interns by the school name', async () => {
    const a = await agent.post('/api/interns').send({ firstName: 'Mara', lastName: 'Santos', school: 'Rizal  Technological University' });
    const b = await agent.post('/api/interns').send({ firstName: 'Jun', lastName: 'Dela Cruz', school: 'Unlisted College' });

    // Schools that interns list show up even before they are in the directory.
    const listed = (await staff.get('/api/schools')).body as SchoolEntry[];
    expect(listed.find((s) => s.name === 'Unlisted College')).toMatchObject({ id: null, interns: [{ name: 'Jun Dela Cruz', archived: false }] });

    const added = await staff
      .post('/api/schools')
      .send({ name: 'rizal technological university', coordinator: 'Prof. Lim', email: 'ojt@school.example.test', phone: '02 8000 0000' });
    expect(added.status).toBe(201);
    expect((await staff.post('/api/schools').send({ name: 'RIZAL TECHNOLOGICAL UNIVERSITY' })).status).toBe(400);
    expect((await staff.post('/api/schools').send({ name: 'Another', email: 'not-an-email' })).body.field).toBe('email');
    expect((await staff.post('/api/schools').send({ name: '  ' })).body.field).toBe('name');

    // Capital letters and extra spaces do not matter for the link.
    const school = (added.body as SchoolEntry[]).find((s) => s.coordinator === 'Prof. Lim')!;
    expect(school.interns.map((i) => i.name)).toEqual(['Mara Santos']);
    const record = (await agent.get(`/api/interns/${a.body.id}`)).body as InternRecord;
    expect(record.school).toMatchObject({ id: school.id, coordinator: 'Prof. Lim', email: 'ojt@school.example.test' });
    expect(((await agent.get(`/api/interns/${b.body.id}`)).body as InternRecord).school).toBeNull();

    // Renaming the school renames it on its interns' profiles, so they stay linked.
    const renamed = await staff.patch(`/api/schools/${school.id}`).send({ ...school, name: 'Rizal Tech University' });
    expect(renamed.status).toBe(200);
    const moved = (await agent.get(`/api/interns/${a.body.id}`)).body as InternRecord;
    expect(moved.profile.school).toBe('Rizal Tech University');
    expect(moved.school?.coordinator).toBe('Prof. Lim');

    // Only admins remove a school; its interns keep the school name.
    expect((await staff.delete(`/api/schools/${school.id}`)).status).toBe(403);
    expect((await agent.delete(`/api/schools/${school.id}`)).status).toBe(200);
    const after = (await agent.get(`/api/interns/${a.body.id}`)).body as InternRecord;
    expect(after.school).toBeNull();
    expect(after.profile.school).toBe('Rizal Tech University');

    // Adding details to a listed-only school under a new name takes its interns along.
    const added2 = await staff.post('/api/schools').send({ name: 'Pamantasan ng Lungsod ng Valenzuela', coordinator: 'Ms. Reyes', from: 'unlisted college' });
    expect(added2.status).toBe(201);
    expect(((await agent.get(`/api/interns/${b.body.id}`)).body as InternRecord).profile.school).toBe('Pamantasan ng Lungsod ng Valenzuela');
    expect((added2.body as SchoolEntry[]).find((s) => s.name === 'Unlisted College')).toBeUndefined();

    // ...and when that name is already in the directory, they join it; blank details keep what the school has.
    await agent.patch(`/api/interns/${a.body.id}`).send({ school: 'Valenzuela City Campus' });
    const joined = await staff.post('/api/schools').send({ name: 'pamantasan ng lungsod ng valenzuela', email: 'ojt@plv.example.test', from: 'Valenzuela City Campus' });
    expect(joined.status).toBe(201);
    const plv = (joined.body as SchoolEntry[]).find((s) => s.name === 'Pamantasan ng Lungsod ng Valenzuela')!;
    expect(plv).toMatchObject({ coordinator: 'Ms. Reyes', email: 'ojt@plv.example.test' });
    expect(plv.interns.map((i) => i.id).sort()).toEqual([a.body.id, b.body.id].sort());
    // A plain Add school with a name already in the directory is still refused.
    expect((await staff.post('/api/schools').send({ name: 'Pamantasan ng Lungsod ng Valenzuela' })).status).toBe(400);
    await agent.delete(`/api/schools/${plv.id}`);

    await agent.delete(`/api/interns/${a.body.id}`);
    await agent.delete(`/api/interns/${b.body.id}`);
  });

  it('imports interns, hours and ID pictures from an attendance system backup', async () => {
    // A small backup shaped like the attendance app's: a database (with a bank column that must never be read) and a picture.
    const sourceFile = path.join(dataDir, 'fake-attendance.db');
    const source = new DatabaseSync(sourceFile);
    source.exec(`
      CREATE TABLE users (user_id TEXT, full_name TEXT, department TEXT, gender TEXT, account_number TEXT);
      CREATE TABLE attendance (user_id TEXT, attendance_date TEXT, time_in TEXT, time_out TEXT, status TEXT, wfh_hours INTEGER);
      INSERT INTO users VALUES ('APG-2026-901', 'JUAN P. DELA CRUZ JR.', 'IT/ Marketing Associate', 'MALE', '000111');
      INSERT INTO users VALUES ('APG-2026-902', 'Ana Santos', 'HR ASSOCIATE', 'FEMALE', '000222');
      INSERT INTO users VALUES ('APG-2026-903', 'Rosa Lim', 'Admin Associate', NULL, '000333');
      INSERT INTO users VALUES ('ADMIN_CARD_1', 'Front Desk', 'Admin', NULL, NULL);
      INSERT INTO attendance VALUES ('APG-2026-901', '2026-11-02', '2026-11-02T07:45:00+08:00', '2026-11-02T17:30:00+08:00', 'COMPLETED', 0);
      INSERT INTO attendance VALUES ('APG-2026-901', '2026-11-03', '2026-11-03T09:00:00+08:00', '2026-11-03T17:00:00+08:00', 'COMPLETED', 0);
      INSERT INTO attendance VALUES ('APG-2026-901', '2026-11-04', '2026-11-04T08:00:00+08:00', NULL, 'WORKING', 0);
      INSERT INTO attendance VALUES ('APG-2026-902', '2026-11-05', '2026-11-05T08:00:00+08:00', '2026-11-05T12:00:00+08:00', 'COMPLETED', 0);
    `);
    source.close();
    const parts: Buffer[] = [];
    const out = new PassThrough();
    out.on('data', (part: Buffer) => parts.push(part));
    const zip = new ZipWriter(out);
    await zip.add('manifest.json', Buffer.from('{"format":"alpha-premier-application-backup","version":1}'));
    await zip.add('database/attendance.db', fs.readFileSync(sourceFile), { compress: true });
    await zip.add('data/photos/APG-2026-901.webp', Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8 '), Buffer.alloc(32)]));
    await zip.finish();
    const backup = Buffer.concat(parts);

    // Someone here already has APG-2026-903, under another name: that one must be left alone.
    const other = await agent.post('/api/interns').send({ firstName: 'Carla', lastName: 'Reyes', employeeId: 'APG-2026-903' });

    expect((await staff.post('/api/attendance/import').attach('backup', backup, 'office.apbackup')).status).toBe(403);
    const preview = await agent.post('/api/attendance/import').attach('backup', backup, 'office.apbackup');
    expect(preview.status).toBe(200);
    const report = preview.body as AttendanceImportReport;
    expect(report.applied).toBe(false);
    expect(report.skipped).toBe(1);
    expect(report.rows.map((row) => [row.employeeId, row.action, row.hours])).toEqual([
      ['APG-2026-901', 'create', 15],
      ['APG-2026-902', 'create', 4],
      ['APG-2026-903', 'clash', 0],
    ]);
    expect(report.rows[2].existingName).toBe('Carla Reyes');
    expect(JSON.stringify(report)).not.toContain('000111');

    const applied = (await agent.post('/api/attendance/import?apply=1').attach('backup', backup, 'office.apbackup')).body as AttendanceImportReport;
    expect(applied.applied).toBe(true);
    const juan = (await agent.get(`/api/interns/${applied.rows[0].internId}`)).body as InternRecord;
    expect(juan.profile).toMatchObject({
      firstName: 'Juan',
      middleName: 'P.',
      lastName: 'Dela Cruz',
      suffix: 'Jr.',
      employeeId: 'APG-2026-901',
      department: 'IT / Marketing Associate',
      gender: 'male',
      completedHours: 15,
      startDate: '2026-11-02',
    });
    expect(juan.idCard?.mimeType).toBe('image/webp');
    const ana = (await agent.get(`/api/interns/${applied.rows[1].internId}`)).body as InternRecord;
    expect(ana.profile.department).toBe('HR Associate');
    expect(ana.idCard).toBeNull();
    expect(((await agent.get(`/api/interns/${other.body.id}`)).body as InternRecord).profile.firstName).toBe('Carla');

    // Importing again updates the same records instead of adding them twice, and leaves their hours alone (the
    // INTERN DTR sheet keeps those).
    await agent.patch(`/api/interns/${juan.id}`).send({ completedHours: 300 });
    const again = (await agent.post('/api/attendance/import?apply=1').attach('backup', backup, 'office.apbackup')).body as AttendanceImportReport;
    expect(again.rows.map((row) => row.action)).toEqual(['update', 'update', 'clash']);
    expect(((await agent.get(`/api/interns/${juan.id}`)).body as InternRecord).profile.completedHours).toBe(300);

    // HR can change or remove the ID picture by hand.
    const changed = await staff.put(`/api/interns/${ana.id}/id-card`).attach('file', photo(6, 9), 'Ana ID.png');
    expect(changed.status).toBe(200);
    expect((changed.body as InternRecord).idCard?.mimeType).toBe('image/png');
    expect((await staff.put(`/api/interns/${ana.id}/id-card`).attach('file', PDF, 'id.pdf')).status).toBe(400);
    const removed = await staff.delete(`/api/interns/${ana.id}/id-card`);
    expect((removed.body as InternRecord).idCard).toBeNull();

    for (const id of [applied.rows[0].internId, applied.rows[1].internId, other.body.id]) await agent.delete(`/api/interns/${id}`);
  });

  it('always keeps one admin', async () => {
    const users = (await agent.get('/api/users')).body as { id: number; email: string; role: string; active: boolean }[];
    const admins = users.filter((user) => user.role === 'admin' && user.active);
    const myId = (await agent.get('/api/auth/state')).body.user.id as number;
    for (const admin of admins.filter((user) => user.id !== myId)) await agent.patch(`/api/users/${admin.id}`).send({ active: false });
    const me = admins.find((user) => user.id === myId)!;
    const res = await agent.patch(`/api/users/${me.id}`).send({ role: 'staff' });
    expect(res.status).toBe(400);
    const staffUser = users.find((user) => user.email === 'staff@example.test')!;
    expect((await agent.patch(`/api/users/${staffUser.id}`).send({ role: 'admin' })).body.role).toBe('admin');
    expect((await agent.patch(`/api/users/${staffUser.id}`).send({ role: 'staff' })).body.role).toBe('staff');
  });

  it('keeps one activity log for the whole system', async () => {
    const page = (await staff.get('/api/activity')).body;
    expect(page.entries.length).toBeGreaterThan(0);
    expect(page.entries.some((entry: { action: string }) => entry.action.startsWith('Added an HR account for Staff Member'))).toBe(true);
    const found = (await staff.get('/api/activity?q=staff member')).body;
    expect(found.entries[0].action).toContain('Staff Member');
    expect(found.entries[0].internName).toBeNull();
    expect(found.actors).toContain('Test HR');
  });

  it('splits the activity log into numbered pages', async () => {
    const first = (await staff.get('/api/activity?size=2')).body;
    expect(first.page).toBe(1);
    expect(first.size).toBe(2);
    expect(first.entries).toHaveLength(2);
    expect(first.total).toBeGreaterThan(3);
    const second = (await staff.get('/api/activity?size=2&page=2')).body;
    expect(second.page).toBe(2);
    expect(second.entries[0].id).toBeLessThan(first.entries[1].id);
    // A page past the end shows the last page; a size out of range falls back to 25.
    const last = Math.ceil(first.total / 2);
    expect((await staff.get('/api/activity?size=2&page=9999')).body.page).toBe(last);
    expect((await staff.get('/api/activity?size=5000')).body.size).toBe(25);
  });

  it('downloads a backup with the database and every file', async () => {
    const res = await agent.get('/api/backup/download').buffer(true).parse((response, done) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => done(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    const zip = res.body as Buffer;
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
    const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    const entries = zip.readUInt16LE(end + 10);
    expect(entries).toBe(2 + uploads().length); // READ ME, app.db, and the uploads
    expect(zip.includes(Buffer.from('app.db'))).toBe(true);

    // Restoring it as the READ ME says gives a working system with the same interns and files.
    const parts = readZip(zip);
    expect(parts.get('READ ME.txt')!().toString('utf8')).toContain('app.db-wal');
    const restored = fs.mkdtempSync(path.join(os.tmpdir(), 'apg-restored-'));
    try {
      fs.writeFileSync(path.join(restored, 'app.db'), parts.get('app.db')!());
      fs.mkdirSync(path.join(restored, 'uploads'));
      for (const [name, read] of parts) {
        if (name.startsWith('uploads/')) fs.writeFileSync(path.join(restored, name), read());
      }
      const copy = await createContext(loadConfig({ APG_DATA_DIR: restored }));
      try {
        const copyAgent = request.agent(createApp(copy));
        expect((await copyAgent.post('/api/auth/login').send({ email: 'hr@example.test', password: 'correct-horse-1' })).status).toBe(200);
        const before = (await agent.get('/api/interns')).body as InternSummary[];
        const after = (await copyAgent.get('/api/interns')).body as InternSummary[];
        expect(after.map((intern) => intern.id)).toEqual(before.map((intern) => intern.id));
        expect(fs.readdirSync(path.join(restored, 'uploads')).sort()).toEqual(uploads().sort());
      } finally {
        copy.db.close();
      }
    } finally {
      fs.rmSync(restored, { recursive: true, force: true });
    }
  });

  it('stops a cancelled backup download and removes its copy of the database', async () => {
    const copies = () => fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith(`apg-backup-${process.pid}-`));
    const before = copies();
    // Like a browser that stops reading, then closes the connection: the output never drains.
    const out = new Writable({ highWaterMark: 1, write: () => {} });
    const backup = writeBackup(ctx, out, 'Test');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(copies().length).toBe(before.length + 1); // the copy of the database, while it waits
    out.destroy();
    await expect(backup).rejects.toBeInstanceOf(OutputClosed);
    expect(copies()).toEqual(before);
  });

  it('saves daily copies to a folder and keeps only the newest ones', async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'apg-backups-'));
    try {
      expect((await agent.put('/api/backup/settings').send({ folder: 'relative/path', keep: 2 })).status).toBe(400);
      expect((await agent.put('/api/backup/settings').send({ folder, keep: 2 })).status).toBe(200);
      for (const name of ['APG-records-backup-2020-01-01-0000.zip', 'APG-records-backup-2020-01-02-0000.zip']) {
        fs.writeFileSync(path.join(folder, name), 'old');
      }
      const run = await agent.post('/api/backup/run');
      expect(run.status).toBe(200);
      expect(run.body.lastError).toBeNull();
      const left = fs.readdirSync(folder).sort();
      expect(left).toHaveLength(2);
      expect(left[0]).toBe('APG-records-backup-2020-01-02-0000.zip');
      expect(left[1]).toBe(run.body.lastFile);
    } finally {
      await agent.put('/api/backup/settings').send({ folder: '', keep: 14 });
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe('Google reviews before the Certificate of Completion', () => {
  let id: number;
  let token: string;
  let staff: ReturnType<typeof hr>;
  const key = () => ctx.bridgeKey;
  const record = async (intern = id) => (await agent.get(`/api/interns/${intern}`)).body as InternRecord;
  const page = async () => (await request(app).get(`/api/submit/${token}`)).body as SubmissionView;
  const send = (placeId: string, link: string, screenshot = true, to = token) => {
    const sending = request(app).put(`/api/submit/${to}/reviews/${placeId}`).field('link', link);
    return screenshot ? sending.attach('screenshot', photo(20, 30), 'review.png') : sending;
  };
  const answer = (who: ReturnType<typeof hr>, placeId: string, body: object) => who.post(`/api/interns/${id}/reviews/${placeId}`).send(body);
  const attention = async (line: string) =>
    (((await agent.get('/api/attention')).body as AttentionItem[]).find((item) => item.key === line)?.interns ?? []).find((item) => item.id === id);

  beforeAll(async () => {
    expect((await agent.put('/api/settings').send({ reviewsRequired: true })).status).toBe(200);
    const made = await agent.post('/api/interns').send({ firstName: 'Rico', lastName: 'Navarro', requiredHours: 100, completedHours: 50, startDate: '2026-09-01' });
    id = (made.body as InternRecord).id;
    token = ((await agent.post(`/api/interns/${id}/link`).send({ days: 7 })).body as InternRecord).link!.token;
    await agent.post('/api/users').send({ name: 'Reviews Staff', email: 'reviews.staff@example.test', password: 'staff-pass-123' });
    staff = hr();
    expect((await staff.post('/api/auth/login').send({ email: 'reviews.staff@example.test', password: 'staff-pass-123' })).status).toBe(200);
  });

  afterAll(async () => {
    await agent.put('/api/settings').send({ reviewsRequired: false });
  });

  it("starts with APG's two places, which Settings can change", async () => {
    const settings = (await agent.get('/api/settings')).body.settings;
    expect(settings.reviewsRequired).toBe(true);
    expect(settings.reviewPlaces.map((place: { name: string }) => place.name)).toEqual(['Alpha Premier Group of Companies', 'Virtual Office Alpha Premier Group']);
    const notMaps = await agent.put('/api/settings').send({ reviewPlaces: [{ name: 'Head office', url: 'https://example.com/place' }] });
    expect(notMaps.body).toMatchObject({ field: 'reviewPlaces', error: expect.stringContaining('Google Maps link of Head office') });
    const tooMany = await agent.put('/api/settings').send({ reviewPlaces: Array.from({ length: 6 }, (_, n) => ({ name: `Place ${n}`, url: 'https://maps.app.goo.gl/abc' })) });
    expect(tooMany.status).toBe(400);
    expect((await staff.put('/api/settings').send({ reviewsRequired: false })).status).toBe(403);
    // A renamed place keeps its id (reviews already sent stay with it); a new one gets its own.
    const changed = await agent
      .put('/api/settings')
      .send({ reviewPlaces: [{ ...settings.reviewPlaces[0], name: 'APG head office' }, settings.reviewPlaces[1], { name: 'Showroom', url: 'maps.app.goo.gl/Show123' }] });
    expect(changed.body.settings.reviewPlaces).toMatchObject([{ id: 'apg', name: 'APG head office' }, { id: 'virtual-office' }, { name: 'Showroom', url: 'https://maps.app.goo.gl/Show123' }]);
    expect(changed.body.settings.reviewPlaces[2].id).toMatch(/^showroom-/);
    expect((await agent.put('/api/settings').send({ reviewPlaces: settings.reviewPlaces })).body.settings.reviewPlaces).toEqual(settings.reviewPlaces);
  });

  it('shows the step greyed out until 90% of the hours, unless HR opens it', async () => {
    let view = await page();
    expect(view.reviews).toMatchObject({ open: false, opensAtPercent: 90, percent: 50 });
    expect(view.reviews!.places.map((place) => [place.id, place.status])).toEqual([['apg', 'none'], ['virtual-office', 'none']]);
    const early = await send('apg', 'https://maps.app.goo.gl/RicoApg1');
    expect(early.status).toBe(400);
    expect(early.body.error).toMatch(/opens once you have rendered 90% of your hours/);
    // HR opens it for this intern, and can take that back.
    const opened = (await agent.post(`/api/interns/${id}/reviews/open`).send({ open: true })).body as InternRecord;
    expect(opened.reviews).toMatchObject({ asked: true, open: true, openedEarly: true, cleared: false, done: 0, total: 2, toSend: 2 });
    expect((await page()).reviews!.open).toBe(true);
    expect(((await agent.post(`/api/interns/${id}/reviews/open`).send({ open: false })).body as InternRecord).reviews.open).toBe(false);
    expect((await agent.post(`/api/interns/${id}/reviews/open`).send({})).status).toBe(400);
    // And it opens by itself at 90%.
    await agent.patch(`/api/interns/${id}`).send({ completedHours: 90 });
    view = await page();
    expect(view.reviews).toMatchObject({ open: true, percent: 90 });
    expect((await record()).reviews.openedEarly).toBe(false);
  });

  it('takes the link and a screenshot together, and only Google Maps links', async () => {
    for (const link of ['https://example.com/review', 'https://docs.google.com/document/d/abc', 'https://www.google.com/search?q=apg', 'not a link']) {
      expect((await send('apg', link)).body.field).toBe('link');
    }
    expect((await send('apg', 'https://maps.app.goo.gl/RicoApg1', false)).body).toMatchObject({ field: 'screenshot' });
    expect((await request(app).put(`/api/submit/${token}/reviews/apg`).field('link', 'https://maps.app.goo.gl/RicoApg1').attach('screenshot', PDF, 'review.pdf')).body.field).toBe('screenshot');
    expect((await send('nowhere', 'https://maps.app.goo.gl/RicoApg1')).status).toBe(404);
    const files = uploads().length;
    const sent = await send('apg', 'maps.app.goo.gl/RicoApg1');
    expect(sent.status).toBe(200);
    expect((sent.body as SubmissionView).reviews!.places[0]).toMatchObject({ status: 'sent', link: 'https://maps.app.goo.gl/RicoApg1', screenshotName: 'review.png' });
    expect(uploads().length).toBe(files + 1);
    // Sending a review is not a change to what was submitted at the start.
    expect((sent.body as SubmissionView).changedSinceSubmit).toBe(false);
    // One review, one place.
    expect((await send('virtual-office', 'https://maps.app.goo.gl/RicoApg1')).body).toMatchObject({ field: 'link', error: expect.stringContaining('other place') });

    const mine = await record();
    expect(mine.reviews).toMatchObject({ toCheck: 1, toSend: 1, done: 0 });
    expect(mine.reviews.items[0]).toMatchObject({ status: 'sent', link: 'https://maps.app.goo.gl/RicoApg1', screenshot: { originalName: 'review.png', mimeType: 'image/png' } });
    // The screenshot is kept like a requirement scan: HR can open it, and nobody else.
    expect((await agent.get(`/api/files/${mine.reviews.items[0].screenshot!.id}`)).status).toBe(200);
    expect((await request(app).get(`/api/files/${mine.reviews.items[0].screenshot!.id}`)).status).toBe(401);
    // It rings the bell, and the line opens OJT details.
    const bell = (await agent.get('/api/notifications')).body as NotificationsView;
    expect(bell.items[0]).toMatchObject({ internId: id, action: 'Sent their Google review of Alpha Premier Group of Companies', opens: 'hours' });
    const listed = ((await agent.get('/api/interns')).body as InternSummary[]).find((intern) => intern.id === id)!;
    expect(listed.reviews).toMatchObject({ asked: true, open: true, cleared: false, toCheck: 1, toSend: 1 });
  });

  it('holds the certificate, a signed copy and Completed until every place is verified or waived', async () => {
    await agent.patch(`/api/interns/${id}`).send({ completedHours: 100 });
    // On the strip: under Google reviews, not yet under certificates.
    expect(await attention('reviews')).toMatchObject({ note: '1 to check, 1 not sent yet' });
    expect(await attention('certificate')).toBeUndefined();

    const completed = await agent.patch(`/api/interns/${id}`).send({ outcome: 'completed' });
    expect(completed.body).toMatchObject({ field: 'outcome', error: expect.stringMatching(/Rico's Google reviews are not verified yet \(0 of 2\)/) });
    expect((await agent.put(`/api/interns/${id}/documents/coc/file`).attach('file', PDF, 'signed.pdf')).status).toBe(400);
    const fromCertify = await request(app).put(`/api/bridge/interns/${id}/coc`).set('X-APG-Bridge-Key', key()).field('actor', 'Test HR').attach('file', PDF, 'coc.pdf');
    expect(fromCertify.status).toBe(409);
    expect(fromCertify.body.error).toMatch(/not verified yet \(0 of 2\)/);
    const picked = ((await request(app).get('/api/bridge/interns').set('X-APG-Bridge-Key', key())).body as CertifyIntern[]).find((intern) => intern.id === id)!;
    expect(picked.reviewsHold).toEqual({ done: 0, total: 2 });
    // Other papers and outcomes are not held.
    expect((await agent.put(`/api/interns/${id}/documents/work_plan/file`).attach('file', PDF, 'plan.pdf')).status).toBe(200);
    expect((await record()).documents.find((doc) => doc.key === 'coc')!.file).toBeNull();

    // Staff verify; only admins waive, and a waiver needs a reason.
    expect((await answer(staff, 'apg', { action: 'shrug' })).status).toBe(400);
    const verified = (await answer(staff, 'apg', { action: 'verify' })).body as InternRecord;
    expect(verified.reviews.items[0]).toMatchObject({ status: 'verified', checkedBy: 'Reviews Staff' });
    expect(verified.reviews).toMatchObject({ done: 1, toCheck: 0, cleared: false });
    expect((await send('apg', 'https://maps.app.goo.gl/RicoApg2')).body.error).toMatch(/already checked/);
    expect((await answer(staff, 'virtual-office', { action: 'verify' })).status).toBe(400); // nothing sent yet
    expect((await answer(staff, 'virtual-office', { action: 'waive', note: 'No Google account' })).status).toBe(403);
    expect((await answer(agent, 'virtual-office', { action: 'waive' })).body.field).toBe('note');

    // Not found: the intern is told, and sends again (a new link; the screenshot is kept unless they add another).
    await send('virtual-office', 'https://maps.app.goo.gl/RicoVo1');
    const missed = (await answer(staff, 'virtual-office', { action: 'not_found', note: "The link opens someone else's review" })).body as InternRecord;
    expect(missed.reviews.items[1]).toMatchObject({ status: 'not_found', note: "The link opens someone else's review" });
    expect((await page()).reviews!.places[1]).toMatchObject({ status: 'not_found', note: "The link opens someone else's review" });
    const again = await send('virtual-office', 'https://maps.app.goo.gl/RicoVo2', false);
    expect((again.body as SubmissionView).reviews!.places[1]).toMatchObject({ status: 'sent', link: 'https://maps.app.goo.gl/RicoVo2', screenshotName: 'review.png', note: '' });

    // An answer from a screen opened before the intern sent it again is refused: HR has not seen the new link.
    const stale = await answer(staff, 'virtual-office', { action: 'verify', sentAt: '2026-01-01T00:00:00.000Z' });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toMatch(/sent this review again/);
    expect((await record()).reviews.items[1].status).toBe('sent');
    // Something the intern sent keeps the step open: it cannot be closed again.
    expect((await agent.post(`/api/interns/${id}/reviews/open`).send({ open: false })).status).toBe(409);

    // The same link from another intern is pointed out to HR, with or without what a phone's Share adds to it.
    expect((await send('virtual-office', 'https://maps.app.goo.gl/RicoVo2?g_st=ic', false)).status).toBe(200);
    const other = (await agent.post('/api/interns').send({ firstName: 'Lara', lastName: 'Ocampo', requiredHours: 100, completedHours: 95 })).body as InternRecord;
    const otherToken = ((await agent.post(`/api/interns/${other.id}/link`).send({ days: 7 })).body as InternRecord).link!.token;
    expect((await send('virtual-office', 'https://maps.app.goo.gl/RicoVo2', true, otherToken)).status).toBe(200);
    expect((await record()).reviews.items[1].sameLinkAs).toEqual(['Lara Ocampo']);
    expect((await record(other.id)).reviews.items[1].sameLinkAs).toEqual(['Rico Navarro']);
    expect((await agent.delete(`/api/interns/${other.id}`)).status).toBe(204);
    expect((await record()).reviews.items[1].sameLinkAs).toEqual([]);

    // Waived by an admin: nothing holds the certificate now. Undo puts it back to be checked.
    const waived = (await answer(agent, 'virtual-office', { action: 'waive', note: 'The review does not show on Google yet' })).body as InternRecord;
    expect(waived.reviews).toMatchObject({ cleared: true, done: 2 });
    expect(waived.reviews.items[1]).toMatchObject({ status: 'waived', note: 'The review does not show on Google yet' });
    expect(await attention('certificate')).toMatchObject({ note: 'Hours done' });
    expect(await attention('reviews')).toBeUndefined();
    expect((await answer(staff, 'virtual-office', { action: 'undo' })).status).toBe(403);
    expect(((await answer(agent, 'virtual-office', { action: 'undo' })).body as InternRecord).reviews.items[1]).toMatchObject({ status: 'sent', note: '', checkedBy: null });
    expect(((await answer(staff, 'virtual-office', { action: 'verify' })).body as InternRecord).reviews.cleared).toBe(true);
    expect((await answer(staff, 'virtual-office', { action: 'verify' })).status).toBe(409);
    const history = ((await agent.get(`/api/interns/${id}/activity`)).body as { action: string }[]).map((entry) => entry.action);
    expect(history).toEqual(
      expect.arrayContaining([
        'Verified the Google review of Alpha Premier Group of Companies',
        "Could not find the Google review of Virtual Office Alpha Premier Group: The link opens someone else's review",
        'Waived the Google review of Virtual Office Alpha Premier Group: The review does not show on Google yet',
        'Took back the waiver for the Google review of Virtual Office Alpha Premier Group',
      ]),
    );

    // Now the certificate goes through, and so does Completed.
    const issued = await request(app).put(`/api/bridge/interns/${id}/coc`).set('X-APG-Bridge-Key', key()).field('actor', 'Test HR').attach('file', PDF, 'coc.pdf');
    expect(issued.status).toBe(200);
    expect((await agent.patch(`/api/interns/${id}`).send({ outcome: 'completed' })).status).toBe(200);
    // With the certificate on record the intern is no longer asked, and what was checked stays on the record.
    const after = await record();
    expect(after.reviews).toMatchObject({ asked: false, cleared: true });
    expect(after.reviews.items.map((item) => item.status)).toEqual(['verified', 'verified']);
    expect((await page()).reviews).toBeNull();
  });

  it('asks only current interns without a certificate, and nobody while the rule is off', async () => {
    const make = async (firstName: string, extra: object = {}) => ((await agent.post('/api/interns').send({ firstName, lastName: 'Salazar', requiredHours: 100, completedHours: 100, ...extra })).body as InternRecord).id;
    const [held, given, past] = [await make('Held'), await make('Given'), await make('Past')];
    expect((await record(held)).reviews).toMatchObject({ asked: true, open: true, cleared: false });
    // A certificate given before the system, and a record in Past interns, are not asked.
    expect((await agent.put(`/api/interns/${given}/documents/coc/outside`).send({})).status).toBe(200);
    expect((await record(given)).reviews).toMatchObject({ asked: false, cleared: true });
    expect((await agent.patch(`/api/interns/${given}`).send({ outcome: 'completed' })).status).toBe(200);
    // A past intern (archived before the rule began) is not asked. Archiving someone now does not lift the rule:
    // archive, mark Completed or upload the certificate, then restore, would get around HR's check.
    expect((await agent.patch(`/api/interns/${past}`).send({ archived: true })).status).toBe(200);
    expect((await record(past)).reviews).toMatchObject({ asked: true, cleared: false });
    expect((await agent.patch(`/api/interns/${past}`).send({ outcome: 'completed' })).status).toBe(400);
    expect((await agent.put(`/api/interns/${past}/documents/coc/file`).attach('file', PDF, 'signed.pdf')).status).toBe(400);
    expect((await request(app).put(`/api/bridge/interns/${past}/coc`).set('X-APG-Bridge-Key', key()).field('actor', 'Test HR').attach('file', PDF, 'coc.pdf')).status).toBe(409);
    ctx.db.prepare("UPDATE interns SET archived_at = '2026-01-15T00:00:00.000Z' WHERE id = ?").run(past);
    expect((await record(past)).reviews).toMatchObject({ asked: false, cleared: true });
    expect((await agent.patch(`/api/interns/${past}`).send({ outcome: 'completed' })).status).toBe(200);
    // Incomplete and Terminated are never held.
    expect((await agent.patch(`/api/interns/${held}`).send({ outcome: 'terminated' })).status).toBe(200);
    expect((await agent.patch(`/api/interns/${held}`).send({ outcome: '' })).status).toBe(200);
    expect((await agent.patch(`/api/interns/${held}`).send({ outcome: 'completed' })).status).toBe(400);
    // Switched off in Settings, nothing is held.
    expect((await agent.put('/api/settings').send({ reviewsRequired: false })).status).toBe(200);
    expect((await record(held)).reviews).toMatchObject({ asked: false, cleared: true });
    expect((await agent.patch(`/api/interns/${held}`).send({ outcome: 'completed' })).status).toBe(200);
    for (const intern of [held, given, past, id]) expect((await agent.delete(`/api/interns/${intern}`)).status).toBe(204);
  });
});
