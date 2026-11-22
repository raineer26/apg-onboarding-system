import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { InternRecord, SubmissionView } from '@apg/shared';
import { createApp, createContext } from '../src/app.ts';
import { hashPassword } from '../src/auth.ts';
import { DEMO_EMAIL, DEMO_NAME, DEMO_PASSWORD } from '../src/demo.ts';
import { loadConfig } from '../src/config.ts';
import type { AppContext } from '../src/context.ts';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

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
    expect((await request(app).get('/api/auth/state')).body).toEqual({ setupRequired: true, user: null, demoAccount: null });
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

  it('does not ask for an original for the CV', async () => {
    const res = await agent.put(`/api/interns/${intern.id}/requirements/resume/file`).attach('file', PDF, 'Peñaflor CV.pdf');
    const item = (res.body as InternRecord).requirements.find((r) => r.key === 'resume')!;
    expect(item.status).toBe('complete');
    expect(item.file!.originalName).toBe('Peñaflor CV.pdf');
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
      expect(editor.body.certificate.certificateNo).toMatch(/^APG - \d{4} - \d{3}$/);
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
      const noNames = await agent.post(`/api/certificates/${completionId}/issue`).send({ issueDate: '2026-10-01' });
      expect(noNames.status).toBe(400);
      expect(noNames.body.error).toMatch(/signatory/i);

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

      expect((await agent.delete(`/api/certificates/${made.body.id}`)).status).toBe(204);
      expect(uploads().length).toBe(before);
      expect((await agent.get('/api/certificates?kind=best_listing')).body).toHaveLength(0);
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
      expect((await agent.delete(`/api/certificates/${made.body.id}`)).status).toBe(204);
    });
  });

  it('deletes the record and every file', async () => {
    const res = await agent.delete(`/api/interns/${intern.id}`);
    expect(res.status).toBe(204);
    expect(uploads()).toHaveLength(0);
    expect((await agent.get(`/api/interns/${intern.id}`)).status).toBe(404);
  });
});
