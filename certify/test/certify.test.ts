import fs from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { PDFDocument } from 'pdf-lib';
import type { InternRecord } from '@apg/shared';
// APG Onboard, started for real: Certify reaches it over HTTP exactly as it does on the office computer.
import { createApp as createOnboardApp, createContext as createOnboardContext } from '../../server/src/app.ts';
import { loadConfig as loadOnboardConfig } from '../../server/src/config.ts';
import type { AppContext as OnboardContext } from '../../server/src/context.ts';
import { createApp, createContext } from '../src/app.ts';
import { purgeTrash } from '../src/certificates.ts';
import { loadConfig } from '../src/config.ts';
import type { CertifyContext } from '../src/context.ts';
import { openDatabase } from '../src/db/index.ts';
import { moveFromOnboard } from '../src/moveFromOnboard.ts';
import { FileStore } from '../src/storage.ts';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const KEY = 'test-bridge-key-0123456789abcdef';

let onboard: OnboardContext;
let onboardServer: Server;
let onboardUrl: string;
let ctx: CertifyContext;
let app: ReturnType<typeof createApp>;
let certifyServer: Server;
let dataDir: string;
/** An HR admin signed in to Onboard directly. */
let hrOnboard: ReturnType<typeof request.agent>;
/** The same HR admin signed in through Certify. */
let hr: ReturnType<typeof request.agent>;

beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apg-certify-test-'));
  onboard = await createOnboardContext(loadOnboardConfig({ APG_DATA_DIR: path.join(dataDir, 'onboard'), APG_BRIDGE_KEY: KEY }));
  onboardServer = createOnboardApp(onboard).listen(0, '127.0.0.1');
  await new Promise((resolve) => onboardServer.once('listening', resolve));
  onboardUrl = `http://127.0.0.1:${(onboardServer.address() as AddressInfo).port}`;
  ctx = await createContext(
    loadConfig({ APG_CERTIFY_DATA_DIR: path.join(dataDir, 'certify'), APG_ONBOARD_URL: onboardUrl, APG_BRIDGE_KEY: KEY }),
  );
  app = createApp(ctx);
  // Onboard asks Certify which certificates an intern received, so Certify listens too.
  certifyServer = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => certifyServer.once('listening', resolve));
  onboard.config.certifyUrl = `http://127.0.0.1:${(certifyServer.address() as AddressInfo).port}`;
  hrOnboard = request.agent(onboardServer);
  hr = request.agent(app);
});

afterAll(async () => {
  await new Promise((resolve) => certifyServer.close(resolve));
  ctx.db.close();
  await new Promise((resolve) => onboardServer.close(resolve));
  onboard.db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function uploads(): string[] {
  return fs.readdirSync(path.join(dataDir, 'certify', 'uploads'));
}

describe('signing in through APG Onboard', () => {
  it('sends HR to Onboard for the first account, then signs in with the Onboard account', async () => {
    expect((await request(app).get('/api/auth/state')).body).toMatchObject({ setupRequired: true, user: null });
    const setup = await request(app).post('/api/auth/setup').send({ name: 'X', email: 'x@example.test', password: 'whatever-123' });
    expect(setup.status).toBe(400);
    expect(setup.body.error).toContain('APG Onboard');

    expect((await hrOnboard.post('/api/auth/setup').send({ name: 'Test HR', email: 'hr@example.test', password: 'correct-horse-1' })).status).toBe(201);
    expect((await request(app).get('/api/certificates')).status).toBe(401);
    expect((await hr.post('/api/auth/login').send({ email: 'hr@example.test', password: 'nope-nope' })).status).toBe(401);
    const signedIn = await hr.post('/api/auth/login').send({ email: 'hr@example.test', password: 'correct-horse-1' });
    expect(signedIn.status).toBe(200);
    expect(signedIn.headers['set-cookie']?.[0]).toMatch(/^apg_session=/);
    expect((await hr.get('/api/auth/state')).body.user.email).toBe('hr@example.test');
    expect((await hr.get('/api/certificates')).status).toBe(200);
  });

  it("counts wrong passwords per browser, so one person's mistakes do not lock everyone out", async () => {
    const wrong = { email: 'hr@example.test', password: 'not-the-password' };
    // Onboard says how many tries are left for the address it counts (the RateLimit header).
    const left = async () => {
      const res = await request(onboardServer).post('/api/auth/login').send(wrong);
      expect(res.status).toBe(401);
      return Number(/remaining=(\d+)/.exec(String(res.headers.ratelimit))?.[1]);
    };
    const before = await left();
    for (let i = 0; i < 3; i += 1) expect((await request(app).post('/api/auth/login').send(wrong)).status).toBe(401);
    // The three wrong passwords through Certify were counted for that browser, not for Certify's server address that
    // Onboard sees them come from, so only the one direct try came off.
    expect(await left()).toBe(before - 1);
  });

  it('can sign out and stay signed in, both kept by Onboard', async () => {
    const other = request.agent(app);
    await other.post('/api/auth/login').send({ email: 'hr@example.test', password: 'correct-horse-1' });
    expect((await other.post('/api/auth/extend')).status).toBe(200);
    expect((await other.post('/api/auth/logout')).status).toBe(204);
    expect((await other.get('/api/auth/state')).body.user).toBeNull();
  });

  it('refuses the bridge without the app key, and says so when the keys differ', async () => {
    expect((await request(onboardServer).get('/api/bridge/interns')).status).toBe(401);
    expect((await request(onboardServer).get('/api/bridge/interns').set('X-APG-Bridge-Key', 'wrong-key-0123456789')).status).toBe(401);
    // An HR sign-in does not open the bridge either.
    expect((await hrOnboard.get('/api/bridge/interns')).status).toBe(401);
    const wrongKey = await createContext(
      loadConfig({ APG_CERTIFY_DATA_DIR: path.join(dataDir, 'certify-wrong'), APG_ONBOARD_URL: onboardUrl, APG_BRIDGE_KEY: 'another-key-0123456789' }),
    );
    try {
      const res = await hr.get('/api/interns'); // the right key works
      expect(res.status).toBe(200);
      const failing = request.agent(createApp(wrongKey));
      await failing.post('/api/auth/login').send({ email: 'hr@example.test', password: 'correct-horse-1' });
      const refused = await failing.get('/api/interns');
      expect(refused.status).toBe(502);
      expect(refused.body.error).toContain('app key');
    } finally {
      wrongKey.db.close();
    }
  });
});

describe('certificates for interns kept in Onboard', () => {
  let intern: InternRecord;
  let completionId: number;

  beforeAll(async () => {
    // These tests are about certificates, not the Google reviews rule (on by default): it has its own test below.
    expect((await hrOnboard.put('/api/settings').send({ reviewsRequired: false })).status).toBe(200);
    const res = await hrOnboard.post('/api/interns').send({
      firstName: 'Ana',
      middleName: 'Lopez',
      lastName: 'Reyes',
      school: 'Sample State University',
      course: 'BS Information Technology',
      requiredHours: '486',
      startDate: '2026-06-01',
      endDate: '2026-09-30',
      email: 'ana@example.test',
      phone: '09171234567',
    });
    intern = res.body;
  });

  it('lists interns from Onboard without their contact details', async () => {
    const list = (await hr.get('/api/interns')).body as Record<string, unknown>[];
    expect(list.map((item) => item.fullName)).toContain('Ana L. Reyes');
    expect(Object.keys(list[0])).not.toContain('email');
    const bridge = await request(onboardServer).get(`/api/bridge/interns/${intern.id}`).set('X-APG-Bridge-Key', KEY);
    expect(bridge.body.profile).toMatchObject({ firstName: 'Ana', school: 'Sample State University', email: '', phone: '' });
  });

  it('keeps one Certificate of Completion per intern and fills it from the profile', async () => {
    const first = await hr.post('/api/certificates').send({ internId: intern.id, kind: 'completion' });
    expect(first.status).toBe(201);
    expect(first.body.internName).toBe('Ana L. Reyes');
    const again = await hr.post('/api/certificates').send({ internId: intern.id, kind: 'completion' });
    expect(again.body.id).toBe(first.body.id);
    completionId = first.body.id;
    expect((await hr.post('/api/certificates').send({ internId: 99999, kind: 'completion' })).status).toBe(400);

    const editor = await hr.get(`/api/certificates/${completionId}`);
    expect(editor.status).toBe(200);
    expect(editor.body.certificate.status).toBe('draft');
    expect(editor.body.template.kind).toBe('completion');
    expect(editor.body.profile.school).toBe('Sample State University');
    expect(editor.body.template.fields.some((field: { key: string }) => field.key === 'employeeId')).toBe(true);
    // The Completion template starts with three signatories ticked, in the Canva design's order.
    expect(editor.body.draft.signatories.filter((s: { include: boolean }) => s.include).map((s: { key: string }) => s.key)).toEqual([
      'hr_marketing_officer',
      'president',
      'hr_marketing_associate',
    ]);
    const templateKey = editor.body.template.key;
    const layout = await hr.post('/api/certificate-layout').send({
      templateKey,
      texts: { recipientName: 'Ana L. Reyes', body: 'word '.repeat(52) },
      signatories: [{ key: 'a', name: 'One', role: 'Role' }, { key: 'b', name: 'Two', role: 'Role' }],
    });
    const name = layout.body.fields.find((f: { key: string }) => f.key === 'recipientName');
    const body = layout.body.fields.find((f: { key: string }) => f.key === 'body');
    expect(name.lines[0].text).toBe('Ana L. Reyes');
    // Long text shrinks to stay within its lines, and text that cannot fit at all is flagged.
    expect(body.lines.length).toBeLessThanOrEqual(2);
    expect(body.overflow).toBe(false);
    expect(layout.body.rules).toHaveLength(2);
    const tooLong = await hr.post('/api/certificate-layout').send({ templateKey, texts: { body: 'word '.repeat(200) } });
    expect(tooLong.body.fields.find((f: { key: string }) => f.key === 'body').overflow).toBe(true);
  });

  it('issues the Certificate of Completion onto the intern\'s record in Onboard', async () => {
    const blocked = await hr.post(`/api/certificates/${completionId}/issue`).send({ issueDate: '2026-10-01', overrides: {} });
    expect(blocked.status).toBe(400);
    expect(blocked.body.error).toMatch(/he or she/i);

    // Details are fixed in Onboard; Certify sees them at once.
    await hrOnboard.patch(`/api/interns/${intern.id}`).send({ gender: 'female', department: 'Marketing', employeeId: 'APG-2026-108' });
    const prefilled = (await hr.get('/api/settings')).body.settings.signatories as { name: string; role: string }[];
    expect(prefilled.map((item) => item.role)).toEqual(['HR-Marketing Officer', 'PRESIDENT/CEO', 'HR-Marketing Associate', 'IT Administrator']);
    expect(prefilled.every((item) => item.name.length > 0)).toBe(true);
    const editor = await hr.get(`/api/certificates/${completionId}`);
    const four = editor.body.draft.signatories.map((s: { key: string }) => ({ ...s, include: true }));
    const issued = await hr
      .post(`/api/certificates/${completionId}/issue`)
      .send({ issueDate: '2026-10-01', overrides: { title: 'CERTIFICATE' }, signatories: four });
    expect(issued.status).toBe(200);
    expect(issued.body.certificate.status).toBe('saved');
    expect(issued.body.certificate.file.url).toBe(`/api/interns/${intern.id}/completion-file`);

    // On the intern's Documents tab in Onboard, with the issue in their history.
    const record = (await hrOnboard.get(`/api/interns/${intern.id}`)).body as InternRecord;
    const coc = record.documents.find((doc) => doc.key === 'coc')!;
    expect(coc.source).toBe('generated');
    expect(coc.file!.uploadedBy).toBe('Test HR (Certify)');
    const history = (await hrOnboard.get(`/api/interns/${intern.id}/activity`)).body as { action: string }[];
    expect(history.some((entry) => entry.action === 'Issued the Certificate of Completion')).toBe(true);
    const inOnboard = await hrOnboard.get(`/api/files/${coc.file!.id}`).buffer(true);
    expect(inOnboard.body.subarray(0, 5).toString()).toBe('%PDF-');
    // Certify shows the same file without keeping a copy.
    const shown = await hr.get(`/api/interns/${intern.id}/completion-file`).buffer(true);
    expect(shown.status).toBe(200);
    expect(shown.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(uploads()).toHaveLength(0);
  });

  it("holds a Certificate of Completion until the intern's Google reviews are checked in Onboard", async () => {
    expect((await hrOnboard.put('/api/settings').send({ reviewsRequired: true })).status).toBe(200);
    try {
      const rico = (
        await hrOnboard.post('/api/interns').send({
          firstName: 'Rico',
          lastName: 'Navarro',
          gender: 'male',
          school: 'Sample State University',
          course: 'BS Accountancy',
          department: 'Finance',
          employeeId: 'APG-2026-140',
          requiredHours: 100,
          completedHours: 100,
          startDate: '2026-06-01',
          endDate: '2026-09-30',
        })
      ).body as InternRecord;
      // Ana already has her certificate, so she is not held; Rico is.
      const picker = (await hr.get('/api/interns')).body as { id: number; reviewsHold: unknown }[];
      expect(picker.find((item) => item.id === rico.id)!.reviewsHold).toEqual({ done: 0, total: 2 });
      expect(picker.find((item) => item.id === intern.id)!.reviewsHold).toBeNull();

      // It can be prepared; the editor says why it cannot be issued yet.
      const made = await hr.post('/api/certificates').send({ internId: rico.id, kind: 'completion' });
      expect(made.status).toBe(201);
      const editor = await hr.get(`/api/certificates/${made.body.id}`);
      expect(editor.body.reviewsHold).toEqual({ done: 0, total: 2 });
      const draft = { issueDate: '2026-10-01', overrides: {}, signatories: editor.body.draft.signatories };
      const refused = await hr.post(`/api/certificates/${made.body.id}/issue`).send(draft);
      expect(refused.status).toBe(400);
      expect(refused.body.error).toMatch(/Rico's Google reviews are not verified yet \(0 of 2\)/);
      const several = await hr.post('/api/certificates/batch-save').send({ ids: [made.body.id] });
      expect(several.body.results).toMatchObject([{ ok: false, error: expect.stringContaining('Google reviews are not verified yet') }]);
      expect(((await hrOnboard.get(`/api/interns/${rico.id}`)).body as InternRecord).documents.find((doc) => doc.key === 'coc')!.file).toBeNull();
      // An award is not held.
      const award = await hr.post('/api/certificates').send({ internId: rico.id, kind: 'best_listing' });
      expect((await hr.post(`/api/certificates/${award.body.id}/issue`).send({ issueDate: '2026-11-01', awardPeriod: 'October 2026', overrides: {} })).status).toBe(200);

      // Checked in Onboard (here: waived by an admin), and it goes through.
      for (const place of ['apg', 'virtual-office']) {
        expect((await hrOnboard.post(`/api/interns/${rico.id}/reviews/${place}`).send({ action: 'waive', note: 'No Google account' })).status).toBe(200);
      }
      expect((await hr.get(`/api/certificates/${made.body.id}`)).body.reviewsHold).toBeNull();
      const issued = await hr.post(`/api/certificates/${made.body.id}/issue`).send(draft);
      expect(issued.status).toBe(200);
      expect(issued.body.certificate.status).toBe('saved');
      // Issued, it can be changed and issued again without asking anything more.
      expect((await hr.post(`/api/certificates/${made.body.id}/issue`).send({ ...draft, overrides: { title: 'CERTIFICATE' } })).status).toBe(200);
      for (const id of [made.body.id, award.body.id]) await hr.delete(`/api/certificates/${id}`);
      purgeTrash(ctx, Date.now() + 31 * 60_000); // nothing of this test stays behind for the ones that count files
      await hrOnboard.delete(`/api/interns/${rico.id}`);
    } finally {
      await hrOnboard.put('/api/settings').send({ reviewsRequired: false });
    }
  });

  it('shows a signed copy uploaded in Onboard as the issued certificate', async () => {
    await hrOnboard.put(`/api/interns/${intern.id}/documents/coc/file`).attach('file', PDF, 'signed.pdf');
    const listed = (await hr.get('/api/certificates?kind=completion')).body;
    expect(listed[0]).toMatchObject({ status: 'uploaded', internName: 'Ana L. Reyes' });
    expect(listed[0].file.originalName).toBe('signed.pdf');
  });

  it('makes awards per period and deletes an award with its PDF', async () => {
    const made = await hr.post('/api/certificates').send({ internId: intern.id, kind: 'best_listing', awardPeriod: 'October 2026' });
    expect(made.status).toBe(201);
    expect(made.body.awardPeriod).toBe('October 2026');
    const second = await hr.post('/api/certificates').send({ internId: intern.id, kind: 'best_inquiries' });
    expect(second.body.id).not.toBe(made.body.id);

    const editor = await hr.get(`/api/certificates/${made.body.id}`);
    const citation = editor.body.template.fields.find((f: { key: string }) => f.key === 'citation');
    expect(citation.source).toContain('**creating high-quality property listings**');
    expect(editor.body.draft.signatories.filter((s: { include: boolean }) => s.include)).toEqual([
      { key: 'hr_marketing_officer', include: true, name: '', role: 'HR Officer' },
    ]);

    const before = uploads().length;
    const saved = await hr.post(`/api/certificates/${made.body.id}/issue`).send({ issueDate: '2026-11-01', awardPeriod: 'October 2026', overrides: {} });
    expect(saved.status).toBe(200);
    expect(uploads().length).toBe(before + 1);
    const listing = (await hr.get('/api/certificates?kind=best_listing')).body;
    expect(listing).toHaveLength(1);
    expect(listing[0]).toMatchObject({ status: 'saved', awardPeriod: 'October 2026', internName: 'Ana L. Reyes' });

    const removed = await hr.delete(`/api/certificates/${made.body.id}`);
    expect(removed.status).toBe(200);
    expect((await hr.get('/api/certificates?kind=best_listing')).body).toHaveLength(0);
    // Undo brings it back with its PDF; after the undo window the trash is emptied for good.
    const undone = await hr.post(`/api/undo/${removed.body.undoId}`);
    expect(undone.status).toBe(200);
    expect((await hr.get('/api/certificates?kind=best_listing')).body).toHaveLength(1);
    expect((await hr.post(`/api/undo/${removed.body.undoId}`)).status).toBe(404);
    await hr.delete(`/api/certificates/${made.body.id}`);
    await hr.delete(`/api/certificates/${second.body.id}`);
    purgeTrash(ctx, Date.now() + 31 * 60_000);
    expect(uploads().length).toBe(before);
  });

  it('flags a certificate edited after it was issued, and will not issue text that runs off the page', async () => {
    const made = await hr.post('/api/certificates').send({ internId: intern.id, kind: 'best_listing', awardPeriod: 'September 2026' });
    const id = made.body.id as number;
    const find = async () => ((await hr.get('/api/certificates?kind=best_listing')).body as { id: number; changedSinceIssued: boolean }[]).find((item) => item.id === id)!;
    const asIssued = { issueDate: '2026-10-01', awardPeriod: 'September 2026', overrides: {} };
    expect((await hr.post(`/api/certificates/${id}/issue`).send(asIssued)).status).toBe(200);
    expect((await find()).changedSinceIssued).toBe(false);

    const changed = await hr.put(`/api/certificates/${id}`).send({ ...asIssued, awardPeriod: 'August 2026' });
    expect(changed.body.changedSinceIssued).toBe(true);
    expect((await find()).changedSinceIssued).toBe(true);
    // Changed back to what was issued: the PDF matches again.
    expect((await hr.put(`/api/certificates/${id}`).send(asIssued)).body.changedSinceIssued).toBe(false);

    // Far too much text for the citation: refused when issued from the list, as the editor refuses it.
    await hr.put(`/api/certificates/${id}`).send({ ...asIssued, overrides: { citation: 'For outstanding work on listings. '.repeat(25) } });
    const result = (await hr.post('/api/certificates/batch-save').send({ ids: [id] })).body.results[0];
    expect(result.ok).toBe(false);
    expect(result.error).toContain('too long');
    await hr.delete(`/api/certificates/${id}`);
    purgeTrash(ctx, Date.now() + 31 * 60_000);
  }, 30_000); // two PDFs are drawn

  it('keeps the printed name of an issued certificate after the intern is deleted in Onboard', async () => {
    const gone = (await hrOnboard.post('/api/interns').send({ firstName: 'Leaving', lastName: 'Soon', gender: 'male', employeeId: 'APG-2026-950' })).body as InternRecord;
    const made = await hr.post('/api/certificates').send({ internId: gone.id, kind: 'best_listing', awardPeriod: 'August 2026' });
    const issued = await hr.post(`/api/certificates/${made.body.id}/issue`).send({ issueDate: '2026-09-01', awardPeriod: 'August 2026', overrides: {} });
    expect(issued.status).toBe(200);
    expect((await hrOnboard.delete(`/api/interns/${gone.id}`)).status).toBe(204);
    const listed = ((await hr.get('/api/certificates?kind=best_listing')).body as { id: number; internName: string }[]).find((item) => item.id === made.body.id)!;
    expect(listed.internName).toBe('Leaving Soon');
    // Onboard asks for the highest intern number certificates here name, so it never gives that number out again.
    expect((await request(app).get('/api/bridge/highest-intern-id')).status).toBe(401);
    const highest = (await request(app).get('/api/bridge/highest-intern-id').set('X-APG-Bridge-Key', KEY)).body.highest as number;
    expect(highest).toBeGreaterThanOrEqual(gone.id);
    await hr.delete(`/api/certificates/${made.body.id}`);
    purgeTrash(ctx, Date.now() + 31 * 60_000);
  });

  it('makes a free-hand certificate for someone outside the intern list', async () => {
    expect((await hr.post('/api/certificates').send({ kind: 'custom', recipientName: 'Sample Person' })).status).toBe(400);
    const layouts = (await hr.get('/api/certificate-templates?kind=custom')).body as { key: string; default: boolean }[];
    expect(layouts.length).toBeGreaterThanOrEqual(2);
    const group = layouts.find((item) => !item.default)!;
    const made = await hr.post('/api/certificates').send({ kind: 'custom', templateKey: group.key, awardTitle: 'Mr. and Ms. APG', recipientName: 'Team Sample' });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ internId: null, internName: 'Team Sample', awardTitle: 'Mr. and Ms. APG', templateKey: group.key });
    const saved = await hr.post(`/api/certificates/${made.body.id}/issue`).send({ issueDate: '2026-02-14' });
    expect(saved.status).toBe(200);
    expect(saved.body.certificate.status).toBe('saved');
    const pdf = await hr.get(`/api/files/${saved.body.certificate.file.id}`).buffer(true);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await hr.delete(`/api/certificates/${made.body.id}`)).status).toBe(200);
  });

  it('draws every design with sample words for the gallery', async () => {
    const designs = (await hr.get('/api/certificate-templates')).body as { key: string; kind: string }[];
    expect(designs.map((item) => item.kind).sort()).toEqual(['best_inquiries', 'best_listing', 'completion', 'custom', 'custom']);
    for (const design of designs) {
      const sample = await hr.get(`/api/certificate-templates/${design.key}/sample`);
      expect(sample.status).toBe(200);
      expect(sample.body.template.backgroundUrl).toContain(design.key);
      const texts = (sample.body.layout.fields as { lines: { segments: { text: string }[] }[] }[]).flatMap((field) => field.lines.flatMap((line) => line.segments.map((segment) => segment.text))).join(' ');
      expect(texts).toMatch(/Juan|JUAN/);
      expect(texts).not.toContain('['); // no gaps marked as missing
    }
    expect((await hr.get('/api/certificate-templates/nope/sample')).status).toBe(404);
  });

  it('counts drafts for the section menu', async () => {
    const res = await hr.get('/api/overview');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ certificateDrafts: 0 });
  });
});

describe('signatories, copies and several at once', () => {
  let staff: ReturnType<typeof request.agent>;

  beforeAll(async () => {
    expect((await hrOnboard.post('/api/users').send({ name: 'Staff Member', email: 'staff@example.test', password: 'staff-pass-123' })).status).toBe(201);
    staff = request.agent(app);
    expect((await staff.post('/api/auth/login').send({ email: 'staff@example.test', password: 'staff-pass-123' })).status).toBe(200);
  });

  it('lets admins add signatories beyond the four standard roles, and remove them', async () => {
    const before = (await hr.get('/api/settings')).body.settings.signatories as { key: string; name: string; role: string }[];
    expect((await staff.put('/api/settings').send({ companyName: 'X' })).status).toBe(403);
    const added = await hr.put('/api/settings').send({ signatories: [...before, { key: 'custom_abcd1234', name: 'MS. SAMPLE GUEST', role: 'Guest Speaker' }] });
    expect(added.status).toBe(200);
    expect(added.body.settings.signatories.at(-1)).toEqual({ key: 'custom_abcd1234', name: 'MS. SAMPLE GUEST', role: 'Guest Speaker', signatureId: null });
    expect((await hr.put('/api/settings').send({ signatories: [...before, { key: 'custom_efgh5678', name: '', role: 'X' }] })).status).toBe(400);
    const tooMany = Array.from({ length: 7 }, (_, i) => ({ key: `custom_many${i}aaa`, name: `Person ${i}`, role: '' }));
    expect((await hr.put('/api/settings').send({ signatories: [...before, ...tooMany] })).status).toBe(400);
    const removed = await hr.put('/api/settings').send({ signatories: before.slice(0, 2) });
    expect(removed.body.settings.signatories.map((item: { key: string }) => item.key)).toEqual(before.slice(0, 4).map((item) => item.key));
  });

  it('adds signatories from the editor: to Settings for admins, or for one certificate', async () => {
    const saved = await hr.post('/api/signatories').send({ name: 'MS. EDITOR ADDED', role: 'Judge' });
    expect(saved.status).toBe(201);
    expect(saved.body.signatory.key).toMatch(/^custom_/);
    expect((await staff.post('/api/signatories').send({ name: 'X' })).status).toBe(403);
    expect((await hr.post('/api/signatories').send({ name: '' })).status).toBe(400);

    const made = await staff.post('/api/certificates').send({ kind: 'custom', internId: null, recipientName: 'Guest Team', awardTitle: 'Test Award' });
    expect(made.status).toBe(201);
    const draft = (await staff.get(`/api/certificates/${made.body.id}`)).body.draft;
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
    expect(after.some((item) => item.key === 'once_efgh5678')).toBe(false);
    expect((await staff.get(`/api/certificates/${made.body.id}/pdf`).buffer(true)).status).toBe(200);
    await hr.delete(`/api/certificates/${made.body.id}`);
  });

  it('makes a copy for someone else, keeping the text edits and signatories', async () => {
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
    expect(copied.draft.overrides).toEqual({ citation: 'For being the **kindest** colleague.' });
    expect(copied.draft.employeeId).toBe('');
    expect(copied.draft.signatories.filter((item: { include: boolean }) => item.include)).toHaveLength(2);
    await hr.delete(`/api/certificates/${source.body.id}`);
    await hr.delete(`/api/certificates/${copy.body.id}`);
  });

  it('starts, issues and downloads certificates for several interns at once', async () => {
    const a = await hrOnboard.post('/api/interns').send({ firstName: 'Batch', lastName: 'One', gender: 'female', employeeId: 'APG-2026-901', department: 'IT' });
    const b = await hrOnboard.post('/api/interns').send({ firstName: 'Batch', lastName: 'Two' });
    const ids = [a.body.id, b.body.id];
    const made = await staff.post('/api/certificates/batch').send({ kind: 'best_listing', internIds: ids, awardPeriod: 'December 2026' });
    expect(made.status).toBe(201);
    expect(made.body.created).toBe(2);
    expect(made.body.certificates.map((item: { awardPeriod: string }) => item.awardPeriod)).toEqual(['December 2026', 'December 2026']);
    const completion = await staff.post('/api/certificates/batch').send({ kind: 'completion', internIds: ids });
    expect((await staff.post('/api/certificates/batch').send({ kind: 'completion', internIds: ids })).body.created).toBe(0);
    expect((await staff.post('/api/certificates/batch').send({ kind: 'custom', internIds: ids })).status).toBe(400);

    const certIds = made.body.certificates.map((item: { id: number }) => item.id);
    // One date given for all of them: drafts take it, a date that is not a date is refused.
    expect((await staff.post('/api/certificates/batch-date').send({ ids: certIds, issueDate: 'soon' })).status).toBe(400);
    const dated = await staff.post('/api/certificates/batch-date').send({ ids: certIds, issueDate: '2026-12-18' });
    expect(dated.body).toEqual({ updated: 2, skipped: 0 });
    expect((await staff.get(`/api/certificates/${certIds[0]}`)).body.draft.issueDate).toBe('2026-12-18');
    const saved = await staff.post('/api/certificates/batch-save').send({ ids: certIds });
    const [first, second] = saved.body.results;
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(false); // no employee ID on the second intern's profile
    expect(second.error).toMatch(/employee id/i);
    // Once issued, a certificate keeps its date until it is opened and issued again.
    expect((await staff.post('/api/certificates/batch-date').send({ ids: certIds, issueDate: '2026-12-19' })).body).toEqual({ updated: 1, skipped: 1 });

    const zip = await staff.get(`/api/certificates/zip?ids=${certIds.join(',')}`).buffer(true).parse((response, done) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => done(null, Buffer.concat(chunks)));
    });
    expect(zip.status).toBe(200);
    const body = zip.body as Buffer;
    expect(body.readUInt32LE(0)).toBe(0x04034b50);
    expect(body.includes(Buffer.from('Best in Listing - Batch One (December 2026).pdf'))).toBe(true);
    expect(body.includes(Buffer.from('- draft.pdf'))).toBe(true);
    // Named after what they are: both are Best in Listing for December 2026.
    expect(zip.headers['content-disposition']).toContain('Best in Listing (December 2026) - 2 PDFs - ');

    // All of them in one PDF for printing: one page per certificate, in the order chosen.
    const getBinary = (url: string) =>
      staff
        .get(url)
        .buffer(true)
        .parse((response, done) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () => done(null, Buffer.concat(chunks)));
        });
    const print = await getBinary(`/api/certificates/print?ids=${certIds.join(',')}`);
    expect(print.status).toBe(200);
    expect(print.headers['content-type']).toContain('application/pdf');
    expect(print.headers['content-disposition']).toContain('Best in Listing (December 2026) - 2 for printing - ');
    const printed = await PDFDocument.load(print.body as Buffer);
    expect(printed.getPageCount()).toBe(2);
    // Mixed kinds are "APG certificates".
    const mixed = await getBinary(`/api/certificates/print?ids=${[certIds[0], completion.body.certificates[0].id].join(',')}`);
    expect(mixed.headers['content-disposition']).toContain('APG certificates - 2 for printing - ');
    expect((await staff.get('/api/certificates/print?ids=')).status).toBe(400);

    // One certificate as it is downloaded with others: the issued PDF, under its own name.
    const one = await getBinary(`/api/certificates/${certIds[0]}/file`);
    expect(one.status).toBe(200);
    expect(one.headers['content-disposition']).toContain('Best in Listing - Batch One (December 2026).pdf');
    expect((one.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    for (const item of [...made.body.certificates, ...completion.body.certificates]) await hr.delete(`/api/certificates/${item.id}`);
  });

  it('prints signature pictures only when a certificate asks for them', async () => {
    expect((await staff.put('/api/signatories/hr_marketing_officer/signature').attach('file', TINY_PNG, 'sig.png')).status).toBe(403);
    expect((await hr.put('/api/signatories/hr_marketing_officer/signature').attach('file', PDF, 'sig.pdf')).status).toBe(400);
    const uploaded = await hr.put('/api/signatories/hr_marketing_officer/signature').attach('file', TINY_PNG, 'sig.png');
    expect(uploaded.status).toBe(200);
    const officer = uploaded.body.settings.signatories.find((item: { key: string }) => item.key === 'hr_marketing_officer');
    expect(officer.signatureId).toBeGreaterThan(0);
    const picture = await staff.get('/api/signatories/hr_marketing_officer/signature');
    expect(picture.headers['content-type']).toContain('image/png');
    const resaved = await hr.put('/api/settings').send({ signatories: uploaded.body.settings.signatories.map((item: object) => ({ ...item, signatureId: 999 })) });
    expect(resaved.body.settings.signatories.find((item: { key: string }) => item.key === 'hr_marketing_officer').signatureId).toBe(officer.signatureId);

    const made = await staff.post('/api/certificates').send({ kind: 'custom', internId: null, recipientName: 'Signed Team', awardTitle: 'Signature Test' });
    const draft = (await staff.get(`/api/certificates/${made.body.id}`)).body.draft;
    expect(draft.printSignatures).toBe(false);
    const images = (pdf: Buffer) => pdf.toString('latin1').split('/Subtype /Image').length - 1;
    const plain = await staff.get(`/api/certificates/${made.body.id}/pdf`).buffer(true);
    await staff.put(`/api/certificates/${made.body.id}`).send({ ...draft, printSignatures: true });
    const signed = await staff.get(`/api/certificates/${made.body.id}/pdf`).buffer(true);
    expect(images(signed.body)).toBeGreaterThan(images(plain.body));
    expect((await hr.delete('/api/signatories/hr_marketing_officer/signature')).status).toBe(200);
    expect((await staff.get('/api/signatories/hr_marketing_officer/signature')).status).toBe(404);
    await hr.delete(`/api/certificates/${made.body.id}`);
  });

  it("backs up Certify's own data, for admins only", async () => {
    expect((await staff.get('/api/backup/download')).status).toBe(403);
    const zip = await hr.get('/api/backup/download').buffer(true).parse((response, done) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => done(null, Buffer.concat(chunks)));
    });
    expect(zip.status).toBe(200);
    expect(zip.headers['content-disposition']).toContain('APG-certify-backup-');
    const body = zip.body as Buffer;
    expect(body.includes(Buffer.from('certify.db'))).toBe(true);
    expect(body.includes(Buffer.from('READ ME.txt'))).toBe(true);
  });
});

describe('group certificates and saved templates', () => {
  let member: { id: number };

  beforeAll(async () => {
    member = (await hrOnboard.post('/api/interns').send({ firstName: 'Lea', lastName: 'Gomez', employeeId: 'APG-2026-950' })).body;
  });

  it('makes a group certificate with interns and typed names as members, tidying what was typed', async () => {
    const group = (await hr.get('/api/certificate-templates?kind=custom')).body.find((item: { members: boolean }) => item.members);
    expect(group).toBeTruthy();
    expect((await hr.post('/api/certificates').send({ kind: 'custom', templateKey: group.key, awardTitle: 'Best Team' })).status).toBe(400); // no group name
    const made = await hr.post('/api/certificates').send({
      kind: 'custom',
      templateKey: group.key,
      awardTitle: 'best team of the year',
      recipientName: '  team   alpha ',
      members: [{ internId: member.id, name: 'ignored' }, { internId: null, name: 'maria  SANTOS' }, { internId: null, name: 'JOSE REYES' }, { internId: member.id }],
    });
    expect(made.status).toBe(201);
    // Typed names are tidied: spaces, and capitals typed all small or all big.
    expect(made.body).toMatchObject({ internName: 'Team Alpha', awardTitle: 'Best Team of the Year', members: ['Lea Gomez', 'Maria Santos', 'Jose Reyes'] });

    const editor = (await hr.get(`/api/certificates/${made.body.id}`)).body;
    expect(editor.draft.members).toEqual([
      { internId: member.id, name: 'Lea Gomez' },
      { internId: null, name: 'Maria Santos' },
      { internId: null, name: 'Jose Reyes' },
    ]);
    // The members line can't be typed over; it follows the list. Reordering and removing are saved.
    const put = await hr.put(`/api/certificates/${made.body.id}`).send({
      ...editor.draft,
      overrides: { members: 'typed by hand' },
      members: [{ internId: null, name: 'Jose Reyes' }, { internId: member.id, name: 'Lea Gomez' }],
    });
    expect(put.body.members.map((item: { name: string }) => item.name)).toEqual(['Jose Reyes', 'Lea Gomez']);
    expect(put.body.overrides.members).toBeUndefined();
    expect((await hr.get(`/api/certificates/${made.body.id}/pdf`).buffer(true)).status).toBe(200);
    const tooMany = Array.from({ length: 41 }, (_, i) => ({ internId: null, name: `Person ${i}` }));
    expect((await hr.put(`/api/certificates/${made.body.id}`).send({ ...editor.draft, members: tooMany })).status).toBe(400);

    // A name change in Onboard shows on the certificate; the intern's Documents tab lists it.
    await hrOnboard.patch(`/api/interns/${member.id}`).send({ firstName: 'Leah' });
    const listed = (await hr.get('/api/certificates?kind=custom')).body.find((item: { id: number }) => item.id === made.body.id);
    expect(listed.members).toEqual(['Jose Reyes', 'Leah Gomez']);
    const onRecord = (await hrOnboard.get(`/api/interns/${member.id}/certificates`)).body;
    expect(onRecord).toEqual([expect.objectContaining({ id: made.body.id, title: 'Best Team of the Year', group: 'Team Alpha', status: 'draft' })]);

    // Undo after deleting brings the members back too.
    const removed = await hr.delete(`/api/certificates/${made.body.id}`);
    expect((await hrOnboard.get(`/api/interns/${member.id}/certificates`)).body).toEqual([]);
    const undone = await hr.post(`/api/undo/${removed.body.undoId}`);
    const back = (await hr.get(`/api/certificates/${undone.body.certificateId}`)).body;
    expect(back.draft.members.map((item: { name: string }) => item.name)).toEqual(['Jose Reyes', 'Leah Gomez']);
  });

  it("says when Certify can't be reached from an intern's record", async () => {
    const saved = onboard.config.certifyUrl;
    onboard.config.certifyUrl = 'http://127.0.0.1:9';
    try {
      const res = await hrOnboard.get(`/api/interns/${member.id}/certificates`);
      expect(res.status).toBe(502);
      expect(res.body.error).toContain('APG Certify');
    } finally {
      onboard.config.certifyUrl = saved;
    }
  });

  it('saves a certificate as a template and starts new ones from it, without the person', async () => {
    const source = await hr.post('/api/certificates').send({ kind: 'custom', internId: null, recipientName: 'First Winner', awardTitle: 'Mr. Valentine' });
    const draft = (await hr.get(`/api/certificates/${source.body.id}`)).body.draft;
    await hr.put(`/api/certificates/${source.body.id}`).send({
      ...draft,
      employeeId: 'APG-2026-001',
      overrides: { citation: 'For the **kindest** smile.', recipientName: 'Someone Typed' },
      signatories: draft.signatories.map((item: { key: string }, i: number) => ({ ...item, include: i < 2 })),
    });
    expect((await hr.post('/api/saved-templates').send({ certificateId: source.body.id, name: '  ' })).status).toBe(400);
    const saved = await hr.post('/api/saved-templates').send({ certificateId: source.body.id, name: 'valentine award' });
    expect(saved.status).toBe(201);
    expect(saved.body).toMatchObject({ name: 'Valentine Award', kind: 'custom', awardTitle: 'Mr. Valentine', createdBy: 'Test HR' });
    const again = await hr.post('/api/saved-templates').send({ certificateId: source.body.id, name: 'Valentine Award' });
    expect(again.status).toBe(409);
    expect((await hr.post('/api/saved-templates').send({ certificateId: source.body.id, name: 'VALENTINE AWARD', replace: true })).status).toBe(201);
    expect((await hr.get('/api/saved-templates')).body).toHaveLength(1);
    const sample = await hr.get(`/api/saved-templates/${saved.body.id}/sample`);
    expect(JSON.stringify(sample.body.layout.fields)).toContain('kindest');

    const fromSaved = await hr.post('/api/certificates').send({ savedTemplateId: saved.body.id, internId: member.id });
    expect(fromSaved.status).toBe(201);
    expect(fromSaved.body).toMatchObject({ kind: 'custom', awardTitle: 'Mr. Valentine', internName: 'Leah Gomez' });
    const started = (await hr.get(`/api/certificates/${fromSaved.body.id}`)).body.draft;
    expect(started.overrides).toEqual({ citation: 'For the **kindest** smile.' }); // not the other person's name
    expect(started.employeeId).toBe('');
    expect(started.signatories.filter((item: { include: boolean }) => item.include)).toHaveLength(2);

    expect((await hr.delete(`/api/saved-templates/${saved.body.id}`)).status).toBe(200);
    expect((await hr.get('/api/saved-templates')).body).toHaveLength(0);
    expect((await hr.post('/api/certificates').send({ savedTemplateId: saved.body.id, internId: member.id })).status).toBe(404);
    await hr.delete(`/api/certificates/${source.body.id}`);
    await hr.delete(`/api/certificates/${fromSaved.body.id}`);
  });
});

describe('moving certificates made before the split', () => {
  it('copies certificates, award PDFs, signatories and signature pictures out of Onboard, once', async () => {
    // Certificates made before the split sit in Onboard's old table, with their files in Onboard's uploads.
    const odb = onboard.db;
    const award = onboard.files.prepare(PDF, 'Best in Listing - Ana.pdf', 'scan');
    const awardId = onboard.files.insert(odb, null, { ...award, size: PDF.length }, 'Old HR');
    const signature = onboard.files.prepare(TINY_PNG, 'sig.png', 'scan');
    const signatureId = onboard.files.insert(odb, null, { ...signature, size: TINY_PNG.length }, 'Old HR');
    const now = new Date().toISOString();
    const insert = odb.prepare(
      `INSERT INTO certificate_docs (intern_id, kind, template_key, issue_date, award_period, award_title, recipient_name, file_id, issued_at, created_at, updated_at)
       VALUES (?, ?, '', '2026-10-01', ?, ?, ?, ?, ?, ?, ?)`,
    );
    insert.run(null, 'best_listing', 'October 2026', '', '', awardId, now, now, now);
    insert.run(null, 'custom', '', 'Mr. Valentine', 'Guest Person', null, null, now, now);
    odb.prepare("INSERT INTO settings (key, value) VALUES ('companyName', 'APG Test Co.'), ('signatories', ?)").run(
      JSON.stringify([{ key: 'president', name: 'MR. OLD PRESIDENT', role: 'PRESIDENT/CEO', signatureId }]),
    );

    const target = path.join(dataDir, 'moved');
    const db = openDatabase(path.join(target, 'certify.db'));
    const files = new FileStore(target);
    try {
      const report = moveFromOnboard({ db, files }, path.join(dataDir, 'onboard'));
      expect(report).toEqual({ certificates: 2, files: 1, signatures: 1, skipped: null });
      const rows = db.prepare('SELECT kind, file_id, recipient_name FROM certificates ORDER BY id').all() as { kind: string; file_id: number | null }[];
      expect(rows.map((row) => row.kind)).toEqual(['best_listing', 'custom']);
      expect(fs.readdirSync(path.join(target, 'uploads'))).toHaveLength(2);
      const settings = Object.fromEntries((db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]).map((row) => [row.key, row.value]));
      expect(settings.companyName).toBe('APG Test Co.');
      expect(JSON.parse(settings.signatories)[0]).toMatchObject({ name: 'MR. OLD PRESIDENT', signatureId: expect.any(Number) });
      expect(moveFromOnboard({ db, files }, path.join(dataDir, 'onboard')).skipped).toContain('already has certificates');
    } finally {
      db.close();
    }
  });
});
