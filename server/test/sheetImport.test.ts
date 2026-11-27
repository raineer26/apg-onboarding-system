import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { InternRecord, SheetImportReport } from '@apg/shared';
import { createApp, createContext } from '../src/app.ts';
import { hashPassword } from '../src/auth.ts';
import { loadConfig } from '../src/config.ts';
import type { AppContext } from '../src/context.ts';
import { DEMO_EMAIL, DEMO_NAME, DEMO_PASSWORD } from '../src/demo.ts';
import { ZipWriter } from '../src/zip.ts';

// Made-up interns only. The real HR sheet never goes into tests.

type Value = string | number | null | { inline: string } | { rich: string[] };
type Cell = Value | { value: Value; fill: string };

const escapeXml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const columnName = (index: number) => {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
};
/** A cell with a fill colour, as Google Sheets saves a coloured cell. */
const filled = (value: Value, fill: string): Cell => ({ value, fill });

/** A small .xlsx shaped like the one Google Sheets downloads: workbook, relationships, shared strings, styles and sheets. */
async function buildXlsx(tabs: { name: string; rows: Cell[][] }[]): Promise<Buffer> {
  const strings: string[] = [];
  const stringIndex = (xml: string) => {
    const found = strings.indexOf(xml);
    if (found >= 0) return found;
    strings.push(xml);
    return strings.length - 1;
  };
  const fills: string[] = [];
  const styleOf = (fill: string | null) => {
    if (!fill) return 0;
    if (!fills.includes(fill)) fills.push(fill);
    return fills.indexOf(fill) + 1;
  };
  const sheets = tabs.map((tab) => {
    const rows = tab.rows
      .map((cells, rowIndex) => {
        const number = rowIndex + 1;
        const body = cells
          .map((cell, columnIndex) => {
            const ref = `${columnName(columnIndex)}${number}`;
            const isFilled = cell !== null && typeof cell === 'object' && 'fill' in cell;
            const value: Value = isFilled ? cell.value : (cell as Value);
            const s = styleOf(isFilled ? cell.fill : null);
            if (value === null) return `<c r="${ref}" s="${s}"/>`;
            if (typeof value === 'number') return `<c r="${ref}" s="${s}"><v>${value}</v></c>`;
            if (typeof value === 'object' && 'inline' in value) return `<c r="${ref}" s="${s}" t="inlineStr"><is><t>${escapeXml(value.inline)}</t></is></c>`;
            const xml =
              typeof value === 'object'
                ? value.rich.map((run) => `<r><rPr><b/></rPr><t xml:space="preserve">${escapeXml(run)}</t></r>`).join('')
                : `<t xml:space="preserve">${escapeXml(value)}</t>`;
            return `<c r="${ref}" s="${s}" t="s"><v>${stringIndex(xml)}</v></c>`;
          })
          .join('');
        return `<row r="${number}" spans="1:${cells.length}">${body}</row>`;
      })
      .join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`;
  });
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fills count="${fills.length + 2}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="lightGray"/></fill>${fills
    .map((fill) => `<fill><patternFill patternType="solid"><fgColor rgb="${fill}"/><bgColor rgb="${fill}"/></patternFill></fill>`)
    .join('')}</fills><cellXfs count="${fills.length + 1}"><xf borderId="0" fillId="0" fontId="0" numFmtId="0" xfId="0" applyAlignment="1"><alignment readingOrder="0"/></xf>${fills
    .map((_fill, index) => `<xf borderId="0" fillId="${index + 2}" fontId="0" numFmtId="0" xfId="0" applyFill="1"/>`)
    .join('')}</cellXfs></styleSheet>`;
  const parts: Buffer[] = [];
  const out = new PassThrough();
  out.on('data', (part: Buffer) => parts.push(part));
  const zip = new ZipWriter(out);
  await zip.add('[Content_Types].xml', Buffer.from('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'));
  await zip.add(
    'xl/workbook.xml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr/><sheets>${tabs
        .map((tab, index) => `<sheet state="visible" name="${escapeXml(tab.name)}" sheetId="${index + 1}" r:id="rId${index + 3}"/>`)
        .join('')}</sheets></workbook>`,
    ),
    { compress: true },
  );
  await zip.add(
    'xl/_rels/workbook.xml.rels',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${tabs
        .map(
          (_tab, index) =>
            `<Relationship Id="rId${index + 3}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
        )
        .join('')}</Relationships>`,
    ),
  );
  await zip.add('xl/styles.xml', Buffer.from(styles), { compress: true });
  await zip.add(
    'xl/sharedStrings.xml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">${strings.map((xml) => `<si>${xml}</si>`).join('')}</sst>`,
    ),
    { compress: true },
  );
  for (const [index, sheet] of sheets.entries()) await zip.add(`xl/worksheets/sheet${index + 1}.xml`, Buffer.from(sheet), { compress: true });
  await zip.finish();
  return Buffer.concat(parts);
}

const OLD_HEADERS = ['NAME', 'SCHOOL', 'Start date', 'End date', 'Total Hours Rendered ', 'Documents Issued (Proof of Completion)', 'Notes/Remarks'];
const NEW_HEADERS = [
  'NAME', 'SCHOOL', 'Start date', 'End date', 'Schedule', 'Total Hours Rendered', 'Endoresement Letter', 'Med Cert ', 'Police Clearance ', 'Moa',
  'Documents Issued (Proof of Completion)', 'Serial Number ', 'Notes/Remarks',
];
const RED = 'FFFF0000';
const YELLOW = 'FFFFFF00';
const ORANGE = 'FFF6B26B';
const WHITE = 'FFFFFFFF';
/** A whole row filled with one colour, its NAME cell white (some rows in the HR sheet are coloured this way). */
const rowIn = (fill: string, cells: Value[]): Cell[] => cells.map((value, index) => filled(value, index === 0 ? WHITE : fill));
const day = (entries: Record<number, string>): Cell[] => Array.from({ length: 20 }, (_value, index) => entries[index] ?? null);

// 45500 is 2024-07-27, 45560 is 2024-09-25, 45890 is 2025-08-21, 45900 is 2025-08-31.
const SHEET_TABS: { name: string; rows: Cell[][] }[] = [
  {
    name: 'BATCH 2 ',
    rows: [
      OLD_HEADERS,
      ['LUIS M. ARANETA', 'PUP', 45500, 45560, 300, 'certificate ', 'Completed'],
      ['Rhea Mendoza', { inline: 'Psychology/HR' }, '11/12/2024', '70-03-2025', 486, null, null],
    ],
  },
  {
    name: 'BATCH  5',
    rows: [
      NEW_HEADERS,
      ['Tess Villanueva', 'ICCT', 45900, null, 'Sat-Wednesday', 600, 45890, 'N/A', 'Sept. 9 2025', 'junk', null, 'APG - 2025 031', null],
      ['carla santoss', { rich: ['Jose ', 'Rizal University'] }, 45900, null, 'Mon-Fri', 486, 'Sept.10 2025', 'Sept 11 2025', 'N/A', null, 'Certificate', 'APG 2025 040', 'inc'],
      ['Ben Ortega', 'BULSU', 45900, null, 'Mon-Fri', 300, null, null, null, null, null, 'APG-2025-050', 'completed'],
      [null, ' ', null],
      ['Mark Dizon', 'NU Fairview', 45900, null, 'Mon-Fri', 300, null, null, null, null, null, 'APG-2025-031', null],
      ['JOY NAVARRO', 'University of Rizal System - Morong Campus', 45900, null, 'Tues-Saturday', 240, null, null, null, null, null, 'APG-2025-060', null],
      ['COMPLETED'],
    ],
  },
  {
    name: 'BATCH  7',
    rows: [
      NEW_HEADERS,
      [filled('Pia Gomez', RED), 'PUP', 45900, null, 'Mon-Fri', 300, null, null, null, null, null, 'APG-2025-071', null],
      [filled('Ivan Cruz', YELLOW), 'PUP', 45900, null, 'Mon-Fri', 300, null, null, null, null, 'Certificate', 'APG-2025-072', 'completed'],
      rowIn(RED, ['Lara Diaz', 'PUP', 45900, null, 'Mon-Fri', 300, null, null, null, null, null, 'APG-2025-073', null]),
      ['LUIS M. ARANETA', 'Ateneo de Manila University', 45900, null, 'Mon-Fri', 300, null, null, null, null, 'Certificate', 'APG-2025-074', 'completed'],
      [filled('Owen Lim', YELLOW), 'PUP', 45900, null, 'Mon-Fri', 300, null, null, null, null, null, 'APG-2025-075', 'inc'],
      [],
      [filled('COMPLETED', ORANGE)],
      [filled('INCOMPLETE REQUIREMENTS', YELLOW)],
      [filled('TERMINATED', RED)],
    ],
  },
  {
    name: 'CLeaners',
    rows: [
      day({ 8: 'WEEKLY CLEANING SCHEDULE ' }),
      [],
      [],
      day({ 1: 'MONDAY', 4: 'TUESDAY', 7: 'WEDNESDAY', 10: 'THURSDAY', 13: 'FRIDAY', 16: 'SATURDAY', 19: 'SUNDAY' }),
      [],
      day({ 1: 'Tess Villanueva', 4: 'Joy Navaro', 7: 'Diana Flores', 10: 'Nobody Known', 13: 'carla santos' }),
      [],
      day({ 1: 'Joy Navarro' }),
    ],
  },
];

let ctx: AppContext;
let app: ReturnType<typeof createApp>;
let dataDir: string;
let admin: ReturnType<typeof request.agent>;
let staff: ReturnType<typeof request.agent>;
let sheet: Buffer;
const ids: Record<string, number> = {};

const internCount = () => (ctx.db.prepare('SELECT COUNT(*) AS n FROM interns').get() as { n: number }).n;
const activityCount = () => (ctx.db.prepare('SELECT COUNT(*) AS n FROM activity').get() as { n: number }).n;
const snapshot = () =>
  JSON.stringify([
    ctx.db.prepare('SELECT * FROM interns ORDER BY id').all(),
    ctx.db.prepare('SELECT * FROM intern_requirements ORDER BY intern_id, requirement_key').all(),
    ctx.db.prepare('SELECT * FROM batches ORDER BY number').all(),
  ]);
const record = async (id: number) => (await admin.get(`/api/interns/${id}`)).body as InternRecord;
const requirement = (intern: InternRecord, key: string) => intern.requirements.find((item) => item.key === key)!;
const findRow = (report: SheetImportReport, batch: number, row: number) => report.rows.find((item) => item.batch === batch && item.row === row)!;

beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apg-sheet-test-'));
  ctx = await createContext(loadConfig({ APG_DATA_DIR: dataDir }));
  app = createApp(ctx);
  ctx.db
    .prepare('INSERT INTO users (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)')
    .run(DEMO_NAME, DEMO_EMAIL, await hashPassword(DEMO_PASSWORD), new Date().toISOString());
  admin = request.agent(app);
  expect((await admin.post('/api/auth/login').send({ email: DEMO_EMAIL, password: DEMO_PASSWORD })).status).toBe(200);
  expect((await admin.post('/api/users').send({ name: 'Staff Member', email: 'staff@example.test', password: 'staff-pass-123' })).status).toBe(201);
  staff = request.agent(app);
  expect((await staff.post('/api/auth/login').send({ email: 'staff@example.test', password: 'staff-pass-123' })).status).toBe(200);

  // Interns already here: one with an APG ID from the sheet, one whose ID the sheet gives to someone else, one without an ID.
  const carla = await admin.post('/api/interns').send({ firstName: 'Carla', lastName: 'Santos', employeeId: 'APG-2025-040', startDate: '2025-09-01' });
  ids.carla = carla.body.id;
  await admin.patch(`/api/interns/${ids.carla}/requirements/medical_certificate`).send({ originalReceived: true, receivedOn: '2025-09-05' });
  ids.diana = (await admin.post('/api/interns').send({ firstName: 'Diana', lastName: 'Flores', employeeId: 'APG-2025-050' })).body.id;
  ids.joy = (await admin.post('/api/interns').send({ firstName: 'Joy', lastName: 'Navarro', school: 'University of Rizal System', requiredHours: 300 })).body.id;
  sheet = await buildXlsx(SHEET_TABS);
});

afterAll(() => {
  ctx.db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('importing the HR intern sheet', () => {
  it('is for admins only, and needs an .xlsx file', async () => {
    expect((await staff.post('/api/import/sheet/preview').attach('sheet', sheet, 'INTERNS.xlsx')).status).toBe(403);
    expect((await staff.post('/api/import/sheet').attach('sheet', sheet, 'INTERNS.xlsx')).status).toBe(403);
    expect((await admin.post('/api/import/sheet/preview')).status).toBe(400);
    const wrong = await admin.post('/api/import/sheet/preview').attach('sheet', Buffer.from('NAME,SCHOOL\n'), 'interns.csv');
    expect(wrong.status).toBe(400);
    expect(wrong.body.error).toContain('Microsoft Excel');
  });

  it('previews without saving anything', async () => {
    const before = snapshot();
    const activity = activityCount();
    const response = await admin.post('/api/import/sheet/preview').attach('sheet', sheet, 'INTERNS.xlsx');
    expect(response.status).toBe(200);
    const report = response.body as SheetImportReport;
    expect(report.applied).toBe(false);
    expect(report.backup).toBeNull();
    expect(snapshot()).toBe(before);
    expect(activityCount()).toBe(activity);
    expect(fs.existsSync(path.join(dataDir, 'backups'))).toBe(false);

    // The cleaners' roster is not kept in Onboard: it is listed with the tabs that are not batches.
    expect(report.skippedTabs).toEqual([{ name: 'CLeaners', reason: 'Not a batch tab' }]);
    expect(report.batches).toEqual([
      { batch: 2, tab: 'BATCH 2', new: 2, match: 0, review: 0, skipped: 0 },
      { batch: 5, tab: 'BATCH 5', new: 1, match: 2, review: 2, skipped: 2 },
      { batch: 7, tab: 'BATCH 7', new: 5, match: 0, review: 0, skipped: 4 },
    ]);
    expect(report.totals).toEqual({ new: 8, match: 2, fill: 2, review: 2, skipped: 6, archive: 6 });
    expect(report.colour).toEqual({ completed: 0, incomplete: 0, terminated: 2, disagree: 1 });

    expect(findRow(report, 2, 2)).toMatchObject({ status: 'new', name: 'Luis M. Araneta', outcome: 'completed', archive: true, problems: [], remarks: '' });
    // Values that cannot be used are kept word for word in the remarks.
    expect(findRow(report, 2, 3)).toMatchObject({
      problems: [
        'School “Psychology/HR” looks like a course, so it was saved as the course.',
        'End date “70-03-2025” is not a real date, so it is kept in the remarks.',
      ],
      remarks: 'From the HR sheet: End date "70-03-2025"',
    });
    expect(findRow(report, 5, 2)).toMatchObject({ status: 'new', employeeId: 'APG-2025-031', remarks: 'From the HR sheet: MOA "junk"' });

    const carla = findRow(report, 5, 3);
    expect(carla).toMatchObject({ status: 'match', matchedBy: 'id', internId: ids.carla, existingName: 'Carla Santos' });
    expect(carla.fills).toEqual([
      'Batch 5',
      'School: Jose Rizal University',
      'Required hours: 486',
      'Outcome: Incomplete',
      'Certificate of Completion: given outside Onboard',
      'Endorsement letter: physical copy in Sep 10, 2025',
      'Police Clearance: not needed',
      'Remarks: From the HR sheet: start date Aug 31, 2025; Med Cert received Sep 11, 2025',
    ]);
    // Every difference is kept in the remarks (the sheet is retired); the record's own values stay.
    expect(carla.differences).toEqual([
      'Name: Carla Santoss in the sheet, Carla Santos here.',
      'Start date: Aug 31, 2025 in the sheet, Sep 1, 2025 here.',
      'Med Cert: received Sep 11, 2025 in the sheet, received Sep 5, 2025 here.',
    ]);
    expect(carla.remarks).toBe('From the HR sheet: start date Aug 31, 2025; Med Cert received Sep 11, 2025');

    expect(findRow(report, 5, 4)).toMatchObject({ status: 'review', internId: ids.diana, problems: ['APG-2025-050 belongs to Diana Flores here.'] });
    expect(findRow(report, 5, 5)).toMatchObject({ status: 'skipped', name: 'Empty row' });
    expect(findRow(report, 5, 6)).toMatchObject({ status: 'review', problems: ['The same APG ID as Batch 5, row 2.'] });
    const joy = findRow(report, 5, 7);
    expect(joy).toMatchObject({ status: 'match', matchedBy: 'name', internId: ids.joy });
    expect(joy.fills).toEqual([
      'Batch 5',
      'APG ID APG-2025-060',
      'Work days: Tue–Sat',
      'Start date: Aug 31, 2025',
      'Remarks: From the HR sheet: school "University of Rizal System - Morong Campus"; required hours 240',
    ]);
    expect(joy.differences).toEqual([
      'School: University of Rizal System - Morong Campus in the sheet, University of Rizal System here.',
      'Required hours: 240 in the sheet, 300 here.',
    ]);
    expect(findRow(report, 5, 8)).toMatchObject({ status: 'skipped', name: 'Legend: COMPLETED' });

    // Batch 7's legend gives the colours; the remarks win where both are there.
    expect(findRow(report, 7, 2)).toMatchObject({ status: 'new', outcome: 'terminated', outcomeFrom: 'colour', archive: true });
    expect(findRow(report, 7, 3)).toMatchObject({ outcome: 'completed', outcomeFrom: 'remarks', remarks: 'Marked Incomplete by colour in the HR sheet' });
    expect(findRow(report, 7, 4)).toMatchObject({ outcome: 'terminated', outcomeFrom: 'colour' });
    // The same name in two batches is imported as two interns, with a remark.
    expect(findRow(report, 7, 5)).toMatchObject({
      status: 'new',
      remarks: 'Same name as an intern in Batch 2; check whether this is the same person.',
    });
    expect(findRow(report, 7, 6)).toMatchObject({ outcome: 'incomplete', remarks: 'Incomplete requirements' });
    expect(report.rows.filter((row) => row.batch === 7 && row.status === 'skipped').map((row) => row.name)).toEqual([
      'Empty row',
      'Legend: COMPLETED',
      'Legend: INCOMPLETE REQUIREMENTS',
      'Legend: TERMINATED',
    ]);

    expect(report.schools).toEqual(
      expect.arrayContaining([
        { typed: 'PUP', used: 'Polytechnic University of the Philippines', how: 'alias', count: 5 },
        { typed: 'ICCT', used: 'ICCT Colleges', how: 'alias', count: 1 },
        { typed: 'Psychology/HR', used: '', how: 'course', count: 1 },
        { typed: 'Jose Rizal University', used: 'Jose Rizal University', how: 'alias', count: 1 },
        { typed: 'University of Rizal System - Morong Campus', used: 'University of Rizal System - Morong Campus', how: 'new', count: 1 },
      ]),
    );
  });

  it('imports after a backup: new interns with everything read, finished ones archived, matches filled in', async () => {
    const before = internCount();
    const response = await admin.post('/api/import/sheet').attach('sheet', sheet, 'INTERNS.xlsx');
    expect(response.status).toBe(200);
    const report = response.body as SheetImportReport;
    expect(report.applied).toBe(true);
    expect(report.backup).toBeTruthy();
    expect(fs.existsSync(report.backup!)).toBe(true);
    expect(internCount()).toBe(before + 8);

    // A finished intern from before Onboard: archived (still found by search), certificate given outside, hours done.
    const luis = await record(findRow(report, 2, 2).internId!);
    expect(luis.archived).toBe(true);
    expect(luis.profile).toMatchObject({
      firstName: 'Luis',
      middleName: 'M.',
      lastName: 'Araneta',
      school: 'Polytechnic University of the Philippines',
      batch: 2,
      startDate: '2024-07-27',
      endDate: '2024-09-25',
      requiredHours: 300,
      completedHours: 300,
      outcome: 'completed',
    });
    expect(luis.documents.find((doc) => doc.key === 'coc')?.source).toBe('outside');
    const found = (await admin.get('/api/interns')).body as { id: number; archived: boolean }[];
    expect(found.find((row) => row.id === luis.id)?.archived).toBe(true);

    const rhea = await record(findRow(report, 2, 3).internId!);
    expect(rhea.archived).toBe(false);
    expect(rhea.profile).toMatchObject({
      school: '',
      course: 'Psychology/HR',
      startDate: '2024-11-12',
      endDate: null,
      requiredHours: 486,
      completedHours: 0,
      outcome: '',
      remarks: 'From the HR sheet: End date "70-03-2025"',
    });

    // Dates in the requirement columns mean the physical copy came in that day; N/A means not needed. No scanned copy is assumed.
    const tess = await record(findRow(report, 5, 2).internId!);
    expect(tess.profile).toMatchObject({
      employeeId: 'APG-2025-031',
      school: 'ICCT Colleges',
      batch: 5,
      workDays: ['mon', 'tue', 'wed', 'sat', 'sun'],
      remarks: 'From the HR sheet: MOA "junk"',
    });
    expect(requirement(tess, 'endorsement_letter')).toMatchObject({ originalReceived: true, receivedOn: '2025-08-21', submitted: false, notNeeded: false });
    expect(requirement(tess, 'medical_certificate')).toMatchObject({ notNeeded: true, originalReceived: false, status: 'not_needed' });
    expect(requirement(tess, 'clearance')).toMatchObject({ originalReceived: true, receivedOn: '2025-09-09', variant: 'police', submitted: false });
    expect(requirement(tess, 'mou')).toMatchObject({ originalReceived: false, notNeeded: false });

    // Matched by APG ID: filled in, never duplicated, never archived; a physical copy already ticked keeps its date; the
    // certificate the sheet mentions is recorded as given outside Onboard.
    expect((ctx.db.prepare("SELECT COUNT(*) AS n FROM interns WHERE employee_id = 'APG-2025-040'").get() as { n: number }).n).toBe(1);
    const carla = await record(ids.carla);
    expect(carla.archived).toBe(false);
    expect(carla.profile).toMatchObject({
      batch: 5,
      school: 'Jose Rizal University',
      requiredHours: 486,
      outcome: 'incomplete',
      startDate: '2025-09-01',
      firstName: 'Carla',
      lastName: 'Santos',
      remarks: 'From the HR sheet: start date Aug 31, 2025; Med Cert received Sep 11, 2025',
    });
    expect(carla.documents.find((doc) => doc.key === 'coc')).toMatchObject({ source: 'outside', file: null });
    expect(requirement(carla, 'medical_certificate')).toMatchObject({ originalReceived: true, receivedOn: '2025-09-05' });
    expect(requirement(carla, 'endorsement_letter')).toMatchObject({ originalReceived: true, receivedOn: '2025-09-10' });
    expect(requirement(carla, 'clearance')).toMatchObject({ notNeeded: true });

    // Matched by name: the APG ID goes on; the school here stays.
    const joy = await record(ids.joy);
    expect(joy.profile).toMatchObject({
      employeeId: 'APG-2025-060',
      school: 'University of Rizal System',
      workDays: ['tue', 'wed', 'thu', 'fri', 'sat'],
      requiredHours: 300,
      remarks: 'From the HR sheet: school "University of Rizal System - Morong Campus"; required hours 240',
    });

    // An APG ID that belongs to someone else here is never given away.
    const diana = await record(ids.diana);
    expect(diana.profile).toMatchObject({ firstName: 'Diana', lastName: 'Flores', batch: null, outcome: '', employeeId: 'APG-2025-050' });
    expect((ctx.db.prepare("SELECT COUNT(*) AS n FROM interns WHERE first_name = 'Ben' OR first_name = 'Mark'").get() as { n: number }).n).toBe(0);

    // Outcomes from colours, a disagreeing colour noted, and the same name imported twice.
    const pia = await record(findRow(report, 7, 2).internId!);
    expect(pia.archived).toBe(true);
    expect(pia.profile).toMatchObject({ outcome: 'terminated', completedHours: 0, batch: 7 });
    expect((await record(findRow(report, 7, 3).internId!)).profile.remarks).toBe('Marked Incomplete by colour in the HR sheet');
    expect((await record(findRow(report, 7, 4).internId!)).profile.outcome).toBe('terminated');
    expect((ctx.db.prepare("SELECT COUNT(*) AS n FROM interns WHERE first_name = 'Luis' AND last_name = 'Araneta'").get() as { n: number }).n).toBe(2);
    expect((await record(findRow(report, 7, 5).internId!)).profile).toMatchObject({
      employeeId: 'APG-2025-074',
      remarks: 'Same name as an intern in Batch 2; check whether this is the same person.',
    });

    const log = ctx.db.prepare('SELECT intern_id, action FROM activity ORDER BY id').all() as { intern_id: number | null; action: string }[];
    expect(log).toContainEqual({ intern_id: luis.id, action: 'Imported from the HR sheet (Batch 2), archived as Completed' });
    expect(log).toContainEqual({ intern_id: tess.id, action: 'Imported from the HR sheet (Batch 5)' });
    expect(log.some((entry) => entry.intern_id === ids.carla && entry.action.startsWith('Filled in from the HR sheet (Batch 5): Batch 5;'))).toBe(true);
    expect(log).toContainEqual({ intern_id: null, action: 'Imported the HR sheet: 8 added (6 archived), 2 filled in, 2 left for a look' });
    // Nothing is taken from the cleaners' roster.
    expect(log.some((entry) => /clean/i.test(entry.action))).toBe(false);
  });

  it('changes nothing when the same sheet is imported again', async () => {
    const before = snapshot();
    const count = internCount();
    const report = (await admin.post('/api/import/sheet').attach('sheet', sheet, 'INTERNS.xlsx')).body as SheetImportReport;
    expect(report.applied).toBe(true);
    expect(report.totals).toMatchObject({ new: 0, match: 10, fill: 0, review: 2 });
    expect(report.rows.filter((row) => row.status === 'match').every((row) => row.fills.length === 0)).toBe(true);
    expect(internCount()).toBe(count);
    expect(snapshot()).toBe(before);
  });
});
