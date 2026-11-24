import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PassThrough } from 'node:stream';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { PDFDocument } from 'pdf-lib';
import {
  type AttendanceImportReport,
  type AttentionItem,
  type InternRecord,
  type SchoolEntry,
  type SubmissionView,
  todayIso,
} from '@apg/shared';
import { createApp, createContext } from '../src/app.ts';
import { ZipWriter } from '../src/zip.ts';
import { hashPassword } from '../src/auth.ts';
import { DEMO_EMAIL, DEMO_NAME, DEMO_PASSWORD } from '../src/demo.ts';
import { loadConfig } from '../src/config.ts';
import type { AppContext } from '../src/context.ts';
import { purgeTrash } from '../src/trash.ts';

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

  it('counts drafts for the section menu', async () => {
    const res = await agent.get('/api/overview');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ certificateDrafts: 0 });
  });

  it('blocks writes sent from another site', async () => {
    const res = await agent.post('/api/interns').set('Origin', 'http://evil.example').send({ firstName: 'A', lastName: 'B' });
    expect(res.status).toBe(403);
  });
});

describe('intern records and the checklist', () => {
  let intern: InternRecord;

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

  it('rejects files that are not what the item accepts', async () => {
    const res = await agent
      .put(`/api/interns/${intern.id}/requirements/mou/file`)
      .attach('file', Buffer.from('hello'), 'mou.pdf');
    expect(res.status).toBe(400);
  });

  it('deletes the old scan from disk when a new one replaces it', async () => {
    await agent.put(`/api/interns/${intern.id}/requirements/mou/file`).attach('file', PDF, 'mou-1.pdf');
    const before = uploads().length;
    await agent.put(`/api/interns/${intern.id}/requirements/mou/file`).attach('file', PNG, 'mou-2.png');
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
      expect(JSON.stringify(view.body)).not.toContain('requiredHours');

      await request(app).patch(`/api/submit/${token}/profile`).send({ phone: '0917 000 0000', requiredHours: 1 });
      const record = (await agent.get(`/api/interns/${intern.id}`)).body as InternRecord;
      expect(record.profile.phone).toBe('0917 000 0000');
      expect(record.profile.requiredHours).toBe(486);

      const up = await request(app)
        .put(`/api/submit/${token}/requirements/clearance/file`)
        .field('variant', 'nbi')
        .attach('file', PDF, 'nbi.pdf');
      expect(up.status).toBe(200);
      const clearance = (up.body as SubmissionView).requirements.find((r) => r.key === 'clearance')!;
      expect(clearance).toMatchObject({ submitted: true, variant: 'nbi', fileName: 'nbi.pdf' });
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

    it('stops working once HR turns it off', async () => {
      await agent.delete(`/api/interns/${intern.id}/link`);
      expect((await request(app).get(`/api/submit/${token}`)).status).toBe(410);
      expect((await request(app).get('/api/submit/not-a-real-token-at-all')).status).toBe(410);
    });
  });

  describe('certificates', () => {
    let completionId: number;

    it('keeps one Certificate of Completion per intern and fills it from the profile', async () => {
      const first = await agent.post('/api/certificates').send({ internId: intern.id, kind: 'completion' });
      expect(first.status).toBe(201);
      const again = await agent.post('/api/certificates').send({ internId: intern.id, kind: 'completion' });
      expect(again.body.id).toBe(first.body.id);
      completionId = first.body.id;
      const editor = await agent.get(`/api/certificates/${completionId}`);
      expect(editor.status).toBe(200);
      expect(editor.body.certificate.status).toBe('draft');
      expect(editor.body.template.kind).toBe('completion');
      expect(editor.body.template.fields.length).toBeGreaterThan(5);
      expect(editor.body.template.fields.some((field: { key: string }) => field.key === 'employeeId')).toBe(true);
      // The top-left ID is the intern's employee ID from the profile: tidied, checked, and one per intern.
      const tidy = await agent.patch(`/api/interns/${intern.id}`).send({ employeeId: 'apg 2026 108' });
      expect(tidy.body.profile.employeeId).toBe('APG-2026-108');
      expect((await agent.patch(`/api/interns/${intern.id}`).send({ employeeId: 'APG-26-1' })).body.field).toBe('employeeId');
      const duplicate = await agent.post('/api/interns').send({ firstName: 'Dup', lastName: 'Licate', employeeId: 'APG-2026-108' });
      expect(duplicate.status).toBe(400);
      expect(duplicate.body.error).toContain('already has the employee ID');
      // The Completion template starts with three signatories ticked, in the Canva design's order.
      expect(editor.body.draft.signatories.filter((s: { include: boolean }) => s.include).map((s: { key: string }) => s.key)).toEqual([
        'hr_marketing_officer',
        'president',
        'hr_marketing_associate',
      ]);
      const templateKey = editor.body.template.key;
      const layout = await agent.post('/api/certificate-layout').send({
        templateKey,
        texts: { recipientName: 'Ana L. Reyes', body: 'word '.repeat(52) },
        signatories: [{ key: 'a', name: 'One', role: 'Role' }, { key: 'b', name: 'Two', role: 'Role' }],
      });
      const name = layout.body.fields.find((f: { key: string }) => f.key === 'recipientName');
      const body = layout.body.fields.find((f: { key: string }) => f.key === 'body');
      expect(name.lines[0].text).toBe('Ana L. Reyes');
      // Long text shrinks to stay within its lines...
      expect(body.lines.length).toBeLessThanOrEqual(2);
      expect(body.size).toBeLessThan(11.29);
      expect(body.overflow).toBe(false);
      expect(layout.body.rules).toHaveLength(2);
      // ...and text that cannot fit even at the smallest size is flagged so the editor can warn.
      const tooLong = await agent.post('/api/certificate-layout').send({ templateKey, texts: { body: 'word '.repeat(200) } });
      expect(tooLong.body.fields.find((f: { key: string }) => f.key === 'body').overflow).toBe(true);
    });

    it('refuses to save while details are missing, then saves the PDF to the record', async () => {
      const blocked = await agent
        .post(`/api/certificates/${completionId}/issue`)
        .send({ issueDate: '2026-10-01', overrides: {} });
      expect(blocked.status).toBe(400);
      expect(blocked.body.error).toMatch(/he or she/i);

      await agent.patch(`/api/interns/${intern.id}`).send({ gender: 'female', department: 'Marketing' });
      // Signatories come pre-filled, so nothing blocks on missing names.
      const prefilled = (await agent.get('/api/settings')).body.settings.signatories as { name: string; role: string }[];
      expect(prefilled.map((item) => item.role)).toEqual(['HR-Marketing Officer', 'PRESIDENT/CEO', 'HR-Marketing Associate', 'IT Administrator']);
      expect(prefilled.every((item) => item.name.length > 0)).toBe(true);

      const settings = await agent.put('/api/settings').send({
        signatories: [
          { key: 'hr_marketing_officer', name: 'Test Officer', role: 'HR-Marketing Officer' },
          { key: 'president', name: 'Test President', role: 'PRESIDENT/CEO' },
          { key: 'hr_marketing_associate', name: 'Test Associate', role: 'HR-Marketing Associate' },
          { key: 'it_admin', name: 'Test Admin', role: 'IT Admin' },
        ],
      });
      expect(settings.body.settings.signatories[3]).toMatchObject({ key: 'it_admin', name: 'Test Admin' });
      // Tick the IT Admin too: four signatories.
      const editor = await agent.get(`/api/certificates/${completionId}`);
      const four = editor.body.draft.signatories.map((s: { key: string }) => ({ ...s, include: true }));
      const issued = await agent
        .post(`/api/certificates/${completionId}/issue`)
        .send({ issueDate: '2026-10-01', overrides: { title: 'CERTIFICATE' }, signatories: four });
      expect(issued.status).toBe(200);
      expect(issued.body.certificate.status).toBe('saved');
      const record = (await agent.get(`/api/interns/${intern.id}`)).body as InternRecord;
      const coc = record.documents.find((doc) => doc.key === 'coc')!;
      expect(coc.source).toBe('generated');
      expect(record.certificates.find((c) => c.kind === 'completion')!.status).toBe('saved');
      const pdf = await agent.get(`/api/files/${coc.file!.id}`).buffer(true);
      expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    });

    it('makes awards per period and deletes an award with its PDF', async () => {
      const made = await agent
        .post('/api/certificates')
        .send({ internId: intern.id, kind: 'best_listing', awardPeriod: 'October 2026' });
      expect(made.status).toBe(201);
      expect(made.body.awardPeriod).toBe('October 2026');
      const second = await agent.post('/api/certificates').send({ internId: intern.id, kind: 'best_inquiries' });
      expect(second.body.id).not.toBe(made.body.id);

      const editor = await agent.get(`/api/certificates/${made.body.id}`);
      const citation = editor.body.template.fields.find((f: { key: string }) => f.key === 'citation');
      expect(citation.source).toContain('**creating high-quality property listings**');
      // Awards start with the HR officer only, worded as on the Canva design.
      expect(editor.body.draft.signatories.filter((s: { include: boolean }) => s.include)).toEqual([
        { key: 'hr_marketing_officer', include: true, name: '', role: 'HR Officer' },
      ]);

      const before = uploads().length;
      const saved = await agent
        .post(`/api/certificates/${made.body.id}/issue`)
        .send({ issueDate: '2026-11-01', awardPeriod: 'October 2026', overrides: {} });
      expect(saved.status).toBe(200);
      expect(uploads().length).toBe(before + 1);

      const listing = (await agent.get('/api/certificates?kind=best_listing')).body;
      expect(listing).toHaveLength(1);
      expect(listing[0]).toMatchObject({ status: 'saved', awardPeriod: 'October 2026', internName: 'Ana L. Reyes' });

      const removed = await agent.delete(`/api/certificates/${made.body.id}`);
      expect(removed.status).toBe(200);
      expect((await agent.get('/api/certificates?kind=best_listing')).body).toHaveLength(0);
      // Undo brings it back with its PDF; after the undo window the trash is emptied for good.
      const undone = await agent.post(`/api/undo/${removed.body.undoId}`);
      expect(undone.status).toBe(200);
      expect((await agent.get('/api/certificates?kind=best_listing')).body).toHaveLength(1);
      expect((await agent.post(`/api/undo/${removed.body.undoId}`)).status).toBe(404);
      await agent.delete(`/api/certificates/${made.body.id}`);
      purgeTrash(ctx, Date.now() + 31 * 60_000);
      expect(uploads().length).toBe(before);
    });

    it('makes a free-hand certificate for someone outside the system', async () => {
      const missingTitle = await agent.post('/api/certificates').send({ kind: 'custom', recipientName: 'Sample Person' });
      expect(missingTitle.status).toBe(400);
      const layouts = (await agent.get('/api/certificate-templates?kind=custom')).body as { key: string; default: boolean }[];
      expect(layouts.length).toBeGreaterThanOrEqual(2);
      const group = layouts.find((item) => !item.default)!;
      const made = await agent
        .post('/api/certificates')
        .send({ kind: 'custom', templateKey: group.key, awardTitle: 'Mr. and Ms. APG', recipientName: 'Team Sample' });
      expect(made.status).toBe(201);
      expect(made.body).toMatchObject({ internId: null, internName: 'Team Sample', awardTitle: 'Mr. and Ms. APG', templateKey: group.key });
      const editor = await agent.get(`/api/certificates/${made.body.id}`);
      expect(editor.body.template.key).toBe(group.key);
      expect(editor.body.template.fields.some((f: { source: string }) => /lorem/i.test(f.source))).toBe(true);

      const saved = await agent.post(`/api/certificates/${made.body.id}/issue`).send({ issueDate: '2026-02-14' });
      expect(saved.status).toBe(200);
      expect(saved.body.certificate.status).toBe('saved');
      const pdf = await agent.get(`/api/files/${saved.body.certificate.file.id}`).buffer(true);
      expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
      expect((await agent.delete(`/api/certificates/${made.body.id}`)).status).toBe(200);
    });
  });

  it('deletes the record and every file', async () => {
    const res = await agent.delete(`/api/interns/${intern.id}`);
    expect(res.status).toBe(204);
    purgeTrash(ctx, Date.now() + 31 * 60_000);
    expect(uploads()).toHaveLength(0);
    expect((await agent.get(`/api/interns/${intern.id}`)).status).toBe(404);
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

  it('lets admins add signatories beyond the four standard roles, and remove them', async () => {
    const before = (await agent.get('/api/settings')).body.settings.signatories as { key: string; name: string; role: string }[];
    const added = await agent.put('/api/settings').send({
      signatories: [...before, { key: 'custom_abcd1234', name: 'MS. SAMPLE GUEST', role: 'Guest Speaker' }],
    });
    expect(added.status).toBe(200);
    expect(added.body.settings.signatories).toHaveLength(before.length + 1);
    expect(added.body.settings.signatories.at(-1)).toEqual({ key: 'custom_abcd1234', name: 'MS. SAMPLE GUEST', role: 'Guest Speaker', signatureId: null });
    const empty = await agent.put('/api/settings').send({ signatories: [...before, { key: 'custom_efgh5678', name: '', role: 'X' }] });
    expect(empty.status).toBe(400);
    const tooMany = Array.from({ length: 7 }, (_, i) => ({ key: `custom_many${i}aaa`, name: `Person ${i}`, role: '' }));
    expect((await agent.put('/api/settings').send({ signatories: [...before, ...tooMany] })).status).toBe(400);
    // Removing a person: send the list without them. The four standard roles always stay.
    const removed = await agent.put('/api/settings').send({ signatories: before.slice(0, 2) });
    expect(removed.body.settings.signatories.map((item: { key: string }) => item.key)).toEqual(before.slice(0, 4).map((item) => item.key));
  });

  it('adds signatories from the certificate editor: to Settings for admins, or for one certificate', async () => {
    const saved = await agent.post('/api/signatories').send({ name: 'MS. EDITOR ADDED', role: 'Judge' });
    expect(saved.status).toBe(201);
    expect(saved.body.signatory.key).toMatch(/^custom_/);
    expect(saved.body.settings.signatories.some((item: { name: string }) => item.name === 'MS. EDITOR ADDED')).toBe(true);
    expect((await staff.post('/api/signatories').send({ name: 'X' })).status).toBe(403);
    expect((await agent.post('/api/signatories').send({ name: '' })).status).toBe(400);

    const made = await staff.post('/api/certificates').send({ kind: 'custom', internId: null, recipientName: 'Guest Team', awardTitle: 'Test Award' });
    expect(made.status).toBe(201);
    const draft = (await staff.get(`/api/certificates/${made.body.id}`)).body.draft;
    // The person saved to Settings shows up on new certificates, unticked.
    expect(draft.signatories.some((item: { key: string; include: boolean }) => item.key === saved.body.signatory.key && !item.include)).toBe(true);
    const put = await staff.put(`/api/certificates/${made.body.id}`).send({
      ...draft,
      signatories: [
        ...draft.signatories,
        { key: 'once_abcd1234', include: true, name: 'MR. ONE OFF', role: 'Guest Judge' },
        { key: 'once_efgh5678', include: true, name: '', role: 'No name' },
      ],
    });
    expect(put.status).toBe(200);
    const after = (await staff.get(`/api/certificates/${made.body.id}`)).body.draft.signatories as { key: string; name: string }[];
    expect(after.find((item) => item.key === 'once_abcd1234')?.name).toBe('MR. ONE OFF');
    expect(after.some((item) => item.key === 'once_efgh5678')).toBe(false); // nameless one-offs are dropped
    const pdf = await staff.get(`/api/certificates/${made.body.id}/pdf`).buffer(true);
    expect(pdf.status).toBe(200);
    await agent.delete(`/api/certificates/${made.body.id}`);
  });

  it('makes a copy of a certificate for someone else, keeping the text edits and signatories', async () => {
    const source = await staff.post('/api/certificates').send({ kind: 'custom', internId: null, recipientName: 'First Winner', awardTitle: 'Mr. Valentine 2026' });
    const draft = (await staff.get(`/api/certificates/${source.body.id}`)).body.draft;
    await staff.put(`/api/certificates/${source.body.id}`).send({
      ...draft,
      employeeId: 'APG-2026-001',
      overrides: { citation: 'For being the **kindest** colleague.', recipientName: 'Someone Typed' },
      signatories: draft.signatories.map((item: { key: string }, i: number) => ({ ...item, include: i < 2 })),
    });
    const copy = await staff.post(`/api/certificates/${source.body.id}/copy`).send({ internId: null, recipientName: 'Next Winner', awardTitle: 'Mr. Valentine 2027' });
    expect(copy.status).toBe(201);
    expect(copy.body).toMatchObject({ kind: 'custom', internName: 'Next Winner', awardTitle: 'Mr. Valentine 2027', status: 'draft' });
    const copied = (await staff.get(`/api/certificates/${copy.body.id}`)).body;
    expect(copied.template.key).toBe(draft.templateKey);
    expect(copied.draft.overrides).toEqual({ citation: 'For being the **kindest** colleague.' }); // the person's own name is not copied
    expect(copied.draft.employeeId).toBe('');
    expect(copied.draft.signatories.filter((item: { include: boolean }) => item.include)).toHaveLength(2);
    await agent.delete(`/api/certificates/${source.body.id}`);
    await agent.delete(`/api/certificates/${copy.body.id}`);
  });

  it('starts, saves and downloads certificates for several interns at once', async () => {
    const a = await staff.post('/api/interns').send({ firstName: 'Batch', lastName: 'One', gender: 'female', employeeId: 'APG-2026-901', department: 'IT' });
    const b = await staff.post('/api/interns').send({ firstName: 'Batch', lastName: 'Two' });
    const ids = [a.body.id, b.body.id];
    const made = await staff.post('/api/certificates/batch').send({ kind: 'best_listing', internIds: ids, awardPeriod: 'December 2026' });
    expect(made.status).toBe(201);
    expect(made.body.created).toBe(2);
    expect(made.body.certificates.map((item: { awardPeriod: string }) => item.awardPeriod)).toEqual(['December 2026', 'December 2026']);
    const completion = await staff.post('/api/certificates/batch').send({ kind: 'completion', internIds: ids });
    expect((await staff.post('/api/certificates/batch').send({ kind: 'completion', internIds: ids })).body.created).toBe(0); // one each
    expect((await staff.post('/api/certificates/batch').send({ kind: 'custom', internIds: ids })).status).toBe(400);

    const certIds = made.body.certificates.map((item: { id: number }) => item.id);
    const saved = await staff.post('/api/certificates/batch-save').send({ ids: certIds });
    expect(saved.status).toBe(200);
    const [first, second] = saved.body.results;
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(false); // no employee ID on the second intern's profile
    expect(second.error).toMatch(/employee id/i);

    const zip = await staff.get(`/api/certificates/zip?ids=${certIds.join(',')}`).buffer(true).parse((response, done) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => done(null, Buffer.concat(chunks)));
    });
    expect(zip.status).toBe(200);
    const body = zip.body as Buffer;
    expect(body.readUInt32LE(0)).toBe(0x04034b50);
    expect(body.readUInt16LE(body.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) + 10)).toBe(2);
    expect(body.includes(Buffer.from('Best in Listing - Batch One (December 2026).pdf'))).toBe(true);
    expect(body.includes(Buffer.from('- draft.pdf'))).toBe(true); // the unsaved one comes as a draft
    for (const item of completion.body.certificates) await agent.delete(`/api/certificates/${item.id}`);
    for (const id of ids) await agent.delete(`/api/interns/${id}`);
  });

  it('prints signature pictures only when a certificate asks for them', async () => {
    const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    expect((await staff.put('/api/signatories/hr_marketing_officer/signature').attach('file', tinyPng, 'sig.png')).status).toBe(403);
    expect((await agent.put('/api/signatories/hr_marketing_officer/signature').attach('file', PDF, 'sig.pdf')).status).toBe(400);
    const uploaded = await agent.put('/api/signatories/hr_marketing_officer/signature').attach('file', tinyPng, 'sig.png');
    expect(uploaded.status).toBe(200);
    const officer = uploaded.body.settings.signatories.find((item: { key: string }) => item.key === 'hr_marketing_officer');
    expect(officer.signatureId).toBeGreaterThan(0);
    const picture = await staff.get('/api/signatories/hr_marketing_officer/signature');
    expect(picture.status).toBe(200);
    expect(picture.headers['content-type']).toContain('image/png');
    // Saving Settings keeps the picture.
    const resaved = await agent.put('/api/settings').send({ signatories: uploaded.body.settings.signatories.map((item: object) => ({ ...item, signatureId: 999 })) });
    expect(resaved.body.settings.signatories.find((item: { key: string }) => item.key === 'hr_marketing_officer').signatureId).toBe(officer.signatureId);

    const made = await staff.post('/api/certificates').send({ kind: 'custom', internId: null, recipientName: 'Signed Team', awardTitle: 'Signature Test' });
    const draft = (await staff.get(`/api/certificates/${made.body.id}`)).body.draft;
    expect(draft.printSignatures).toBe(false);
    const images = (pdf: Buffer) => pdf.toString('latin1').split('/Subtype /Image').length - 1;
    const plain = await staff.get(`/api/certificates/${made.body.id}/pdf`).buffer(true);
    await staff.put(`/api/certificates/${made.body.id}`).send({ ...draft, printSignatures: true });
    const signed = await staff.get(`/api/certificates/${made.body.id}/pdf`).buffer(true);
    expect(images(signed.body)).toBeGreaterThan(images(plain.body)); // the picture (and its transparency mask)
    const layout = await staff.post('/api/certificate-layout').send({
      templateKey: draft.templateKey,
      texts: {},
      signatories: [{ key: 'hr_marketing_officer', name: 'A', role: 'B', image: true }],
    });
    expect(layout.body.images).toHaveLength(1);

    expect((await agent.delete('/api/signatories/hr_marketing_officer/signature')).status).toBe(200);
    expect((await staff.get('/api/signatories/hr_marketing_officer/signature')).status).toBe(404);
    await agent.delete(`/api/certificates/${made.body.id}`);
  });

  it('lists what needs attention, most urgent first', async () => {
    const shift = (days: number) => {
      const date = new Date(`${todayIso()}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() + days);
      return date.toISOString().slice(0, 10);
    };
    const finished = await agent
      .post('/api/interns')
      .send({ firstName: 'Fina', lastName: 'Lopez', startDate: shift(-120), endDate: shift(-2), requiredHours: '100' });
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
    const keys = items.map((item) => item.key);
    expect(keys.indexOf('certificate')).toBeLessThan(keys.indexOf('ending'));
    expect(items.every((item) => item.count === item.interns.length && item.count > 0)).toBe(true);

    await agent.delete(`/api/interns/${finished.body.id}`);
    await agent.delete(`/api/interns/${behind.body.id}`);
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