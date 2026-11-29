import { describe, expect, it } from 'vitest';
import {
  type SheetTab,
  batchOfTab,
  joinRemarks,
  remarkParts,
  editDistance,
  excelSerialDate,
  looksLikeCourse,
  parseInternSheet,
  parseRequirementCell,
  parseSheetDate,
  parseSheetEmployeeId,
  parseSheetRemarks,
  schoolMatcher,
  splitSheetName,
} from './index.ts';

// Made-up interns only: the real sheet never goes into tests.

describe('reading dates from the HR sheet', () => {
  it('reads Excel date numbers', () => {
    expect(excelSerialDate(46204)).toBe('2026-07-01');
    expect(excelSerialDate(45658)).toBe('2025-01-01');
    expect(excelSerialDate(46204.75)).toBe('2026-07-01');
    expect(excelSerialDate(44742, true)).toBe('2026-07-01');
    expect(parseSheetDate(46204)).toEqual({ date: '2026-07-01', bad: false });
  });

  it('reads dates typed as text: month first, unless the first number is over 12', () => {
    expect(parseSheetDate('11/12/2025').date).toBe('2025-11-12');
    expect(parseSheetDate(' 11/12/2025 ').date).toBe('2025-11-12');
    expect(parseSheetDate('13/12/2025').date).toBe('2025-12-13');
    expect(parseSheetDate('05-12-2026').date).toBe('2026-05-12');
    expect(parseSheetDate('2026-09-09').date).toBe('2026-09-09');
  });

  it('reads month names, with or without the dot and the space', () => {
    expect(parseSheetDate('Sept. 9 2026').date).toBe('2026-09-09');
    expect(parseSheetDate('Sept 14 2026').date).toBe('2026-09-14');
    expect(parseSheetDate('Sept.10 2026 ').date).toBe('2026-09-10');
    expect(parseSheetDate('September 8, 2026').date).toBe('2026-09-08');
    expect(parseSheetDate('Oct 1st 2026').date).toBe('2026-10-01');
    expect(parseSheetDate('9 Sept 2026').date).toBe('2026-09-09');
  });

  it('flags what is not a real date, and leaves empty cells alone', () => {
    expect(parseSheetDate('70-03-2026')).toEqual({ date: null, bad: true });
    expect(parseSheetDate('111/12/2025')).toEqual({ date: null, bad: true });
    expect(parseSheetDate('02/30/2026')).toEqual({ date: null, bad: true });
    expect(parseSheetDate('Septober 9 2026')).toEqual({ date: null, bad: true });
    expect(parseSheetDate('soon')).toEqual({ date: null, bad: true });
    expect(parseSheetDate(240)).toEqual({ date: null, bad: true });
    expect(parseSheetDate('')).toEqual({ date: null, bad: false });
    expect(parseSheetDate('   ')).toEqual({ date: null, bad: false });
    expect(parseSheetDate(null)).toEqual({ date: null, bad: false });
  });
});

describe('reading names from the HR sheet', () => {
  it('splits first, middle initial, last name and suffix, and tidies capitals', () => {
    expect(splitSheetName('JUAN A. DELA CRUZ JR.')).toEqual({ firstName: 'Juan', middleName: 'A.', lastName: 'Dela Cruz', suffix: 'Jr.', oneWord: false });
    expect(splitSheetName('John Paul Santos')).toEqual({ firstName: 'John Paul', middleName: '', lastName: 'Santos', suffix: '', oneWord: false });
    expect(splitSheetName('maria clara b reyes')).toEqual({ firstName: 'Maria Clara', middleName: 'B.', lastName: 'Reyes', suffix: '', oneWord: false });
    expect(splitSheetName('Pedro  Lim III')).toEqual({ firstName: 'Pedro', middleName: '', lastName: 'Lim', suffix: 'III', oneWord: false });
    expect(splitSheetName('Ana De Los Santos')).toMatchObject({ firstName: 'Ana', lastName: 'De Los Santos' });
    expect(splitSheetName('Ma. Beatriz B. Conde')).toMatchObject({ firstName: 'Ma. Beatriz', middleName: 'B.', lastName: 'Conde' });
    expect(splitSheetName('Carlo B. Ramos Sr')).toMatchObject({ firstName: 'Carlo', middleName: 'B.', lastName: 'Ramos', suffix: 'Sr.' });
  });

  it('reads "LAST, FIRST" names', () => {
    expect(splitSheetName('REYES, ANNA')).toEqual({ firstName: 'Anna', middleName: '', lastName: 'Reyes', suffix: '', oneWord: false });
    expect(splitSheetName('Dela Cruz, Juan A.')).toEqual({ firstName: 'Juan', middleName: 'A.', lastName: 'Dela Cruz', suffix: '', oneWord: false });
    expect(splitSheetName('Juan Dela Cruz, Jr.')).toMatchObject({ firstName: 'Juan', lastName: 'Dela Cruz', suffix: 'Jr.' });
  });

  it('flags a name with one word', () => {
    expect(splitSheetName('MARISOL').oneWord).toBe(true);
    expect(splitSheetName('Marisol').firstName).toBe('Marisol');
    expect(splitSheetName('').oneWord).toBe(true);
  });
});

describe('reading APG IDs from the HR sheet', () => {
  it('reads the ways HR writes them', () => {
    expect(parseSheetEmployeeId('APG-2025-012')).toEqual({ employeeId: 'APG-2025-012', bad: null });
    expect(parseSheetEmployeeId('APG - 2025 012')).toEqual({ employeeId: 'APG-2025-012', bad: null });
    expect(parseSheetEmployeeId('APG 2025 012 ')).toEqual({ employeeId: 'APG-2025-012', bad: null });
    expect(parseSheetEmployeeId('apg-2026-7')).toEqual({ employeeId: 'APG-2026-007', bad: null });
    expect(parseSheetEmployeeId('')).toEqual({ employeeId: '', bad: null });
  });

  it('flags one that is not complete', () => {
    expect(parseSheetEmployeeId('APG-2025-')).toEqual({ employeeId: '', bad: 'APG-2025-' });
    expect(parseSheetEmployeeId('2025012')).toEqual({ employeeId: '', bad: '2025012' });
  });
});

describe('matching schools from the HR sheet', () => {
  it('writes out abbreviations and fixes slips, using the spelling already here', () => {
    const match = schoolMatcher(['Arellano University', 'Bulacan State University']);
    expect(match('ICCT')).toEqual({ school: 'ICCT Colleges', course: '', how: 'alias' });
    expect(match('ICCT Colleges ').school).toBe('ICCT Colleges');
    expect(match('PUP')).toMatchObject({ school: 'Polytechnic University of the Philippines', how: 'alias' });
    expect(match('JRU ').school).toBe('Jose Rizal University');
    expect(match('UP Diliman ').school).toBe('University of the Philippines Diliman');
    expect(match('BULSU')).toMatchObject({ school: 'Bulacan State University', how: 'alias' });
    expect(match('Pamantasan Ng Lungsod ng Valenzuela ').school).toBe('Pamantasan ng Lungsod ng Valenzuela');
    expect(match('PLV').school).toBe('Pamantasan ng Lungsod ng Valenzuela');
    expect(match('Polytechnic Univeristy of the Philippines')).toMatchObject({ school: 'Polytechnic University of the Philippines', how: 'similar' });
    expect(match('arellano  university ')).toMatchObject({ school: 'Arellano University', how: 'known' });
    expect(match('Arelano University')).toMatchObject({ school: 'Arellano University', how: 'similar' });
  });

  it('keeps campus names and unknown schools as typed, and moves courses to the course', () => {
    const match = schoolMatcher(['University of Rizal System', 'Arellano University']);
    expect(match('University of Rizal System - Morong Campus')).toEqual({ school: 'University of Rizal System - Morong Campus', course: '', how: 'new' });
    expect(match('Arellano University - Andres Bonifacio Campus').how).toBe('new');
    expect(match('NU Fairview')).toEqual({ school: 'NU Fairview', course: '', how: 'new' });
    expect(match('NU Dasma').school).toBe('NU Dasma');
    expect(match('Psychology/HR')).toEqual({ school: '', course: 'Psychology/HR', how: 'course' });
    expect(match('')).toEqual({ school: '', course: '', how: null });
    expect(looksLikeCourse('BS Psychology')).toBe(true);
    expect(looksLikeCourse('BSIT')).toBe(true);
    expect(looksLikeCourse('Bulacan State University')).toBe(false);
    expect(editDistance('univeristy', 'university')).toBe(1);
  });
});

describe('reading remarks and requirement cells from the HR sheet', () => {
  it('reads the outcome and keeps what else the remark says', () => {
    expect(parseSheetRemarks('completed')).toEqual({ outcome: 'completed', remarks: '' });
    expect(parseSheetRemarks(' Completed')).toEqual({ outcome: 'completed', remarks: '' });
    expect(parseSheetRemarks('Complete/Volunteer')).toEqual({ outcome: 'completed', remarks: 'Volunteer' });
    expect(parseSheetRemarks('inc')).toEqual({ outcome: 'incomplete', remarks: '' });
    expect(parseSheetRemarks('Inc')).toEqual({ outcome: 'incomplete', remarks: '' });
    expect(parseSheetRemarks('incomplete')).toEqual({ outcome: 'incomplete', remarks: '' });
    expect(parseSheetRemarks('terminated')).toEqual({ outcome: 'terminated', remarks: '' });
    expect(parseSheetRemarks('Terminated - absences')).toEqual({ outcome: 'terminated', remarks: 'Absences' });
    expect(parseSheetRemarks('Extended to May')).toEqual({ outcome: '', remarks: 'Extended to May' });
    expect(parseSheetRemarks(null)).toEqual({ outcome: '', remarks: '' });
  });

  it('reads a requirement cell as the day the physical copy came in, N/A, or something to flag', () => {
    const today = '2026-11-27';
    expect(parseRequirementCell(46204, today)).toEqual({ kind: 'date', date: '2026-07-01' });
    expect(parseRequirementCell('Sept. 9 2026', today)).toEqual({ kind: 'date', date: '2026-09-09' });
    expect(parseRequirementCell('N/A', today)).toEqual({ kind: 'not_needed' });
    expect(parseRequirementCell('n/a ', today)).toEqual({ kind: 'not_needed' });
    expect(parseRequirementCell('NA', today)).toEqual({ kind: 'not_needed' });
    expect(parseRequirementCell(' ', today)).toEqual({ kind: 'empty' });
    expect(parseRequirementCell('given', today)).toEqual({ kind: 'bad', text: 'given', future: null });
    expect(parseRequirementCell('Sept. 14 2027', today)).toEqual({ kind: 'bad', text: 'Sept. 14 2027', future: '2027-09-14' });
  });

  it('reads the batch number from the tab name', () => {
    expect(batchOfTab('BATCH  7')).toBe(7);
    expect(batchOfTab('BATCH 5  ')).toBe(5);
    expect(batchOfTab('Batch 10')).toBe(10);
    expect(batchOfTab('CLeaners')).toBeNull();
  });
});

describe('reading a whole HR sheet', () => {
  const tabs: SheetTab[] = [
    {
      name: 'BATCH 2',
      rows: [
        { row: 1, cells: ['NAME', 'SCHOOL', 'Start date', 'End date', 'Total Hours Rendered ', 'Documents Issued (Proof of Completion)', 'Notes/Remarks'] },
        { row: 2, cells: ['LUIS M. ARANETA', 'PUP', 45500, 45560, 300, 'certificate ', 'Completed'] },
        { row: 3, cells: ['Rhea Mendoza', 'Psychology/HR', '70-03-2026', 45560, '486', ' ', 'inc'] },
      ],
    },
    {
      name: 'BATCH  5 ',
      rows: [
        {
          row: 1,
          cells: [
            'NAME', 'SCHOOL', 'Start date', 'End date', 'Schedule', 'Total Hours Rendered', 'Endoresement Letter', 'Med Cert ', 'Police Clearance ', 'Moa',
            'Documents Issued (Proof of Completion)', 'Serial Number ', 'Notes/Remarks',
          ],
        },
        { row: 2, cells: ['Tess Villanueva', 'ICCT ', 45900, null, 'Sat-Wednesday', 600, 45890, 'N/A', 'Sept. 9 2025', 'junk', null, 'APG - 2025 031', null] },
        { row: 5, cells: ['Noel Bautista Jr.', 'University of Rizal System - Morong Campus', 'Sept 14 2025', null, 'Mon- Friday', 240, null, null, 'N/A', '111/12/2025', null, 'APG-2025-', 'complete/volunteer'] },
        { row: 7, cells: ['MARISOL'] },
        { row: 8, cells: ['COMPLETED'] },
      ],
    },
    { name: 'CLeaners', rows: [{ row: 1, cells: [null, null, 'WEEKLY CLEANING SCHEDULE'] }] },
  ];
  const sheet = parseInternSheet(tabs, { today: '2026-11-27', knownSchools: [] });

  it('reads each batch tab, skips other tabs, and counts empty rows', () => {
    expect(sheet.tabs).toEqual([
      { batch: 2, tab: 'BATCH 2' },
      { batch: 5, tab: 'BATCH 5' },
    ]);
    expect(sheet.skippedTabs).toEqual([{ name: 'CLeaners', reason: 'Not a batch tab' }]);
    expect(sheet.rows.map((row) => [row.batch, row.row, row.kind])).toEqual([
      [2, 2, 'intern'],
      [2, 3, 'intern'],
      [5, 2, 'intern'],
      [5, 3, 'blank'],
      [5, 4, 'blank'],
      [5, 5, 'intern'],
      [5, 6, 'blank'],
      [5, 7, 'intern'],
      [5, 8, 'legend'],
    ]);
  });

  it('reads every field, and keeps what could not be read for the remarks', () => {
    const [luis, rhea, tess, , , noel, , marisol] = sheet.rows;
    expect(luis).toMatchObject({
      person: { firstName: 'Luis', middleName: 'M.', lastName: 'Araneta', suffix: '' },
      school: 'Polytechnic University of the Philippines',
      startDate: excelSerialDate(45500),
      endDate: excelSerialDate(45560),
      requiredHours: 300,
      certificate: true,
      outcome: 'completed',
      workDays: null,
      problems: [],
    });
    expect(rhea).toMatchObject({ school: '', course: 'Psychology/HR', startDate: null, requiredHours: 486, outcome: 'incomplete', certificate: false });
    expect(rhea.problems).toEqual([
      'School “Psychology/HR” looks like a course, so it was saved as the course.',
      'Start date “70-03-2026” is not a real date, so it is kept in the remarks.',
    ]);
    expect(rhea.leftOut).toEqual(['Start date "70-03-2026"']);
    expect(tess).toMatchObject({ employeeId: 'APG-2025-031', school: 'ICCT Colleges', workDays: ['mon', 'tue', 'wed', 'sat', 'sun'], requiredHours: 600 });
    expect(tess.requirements).toEqual([
      { key: 'endorsement_letter', label: 'Endorsement letter', variant: null, received: true, receivedOn: excelSerialDate(45890), notNeeded: false },
      { key: 'medical_certificate', label: 'Med Cert', variant: null, received: false, receivedOn: null, notNeeded: true },
      { key: 'clearance', label: 'Police Clearance', variant: 'police', received: true, receivedOn: '2025-09-09', notNeeded: false },
    ]);
    expect(tess.problems).toEqual(['MOA: “junk” is not a date or N/A, so it is kept in the remarks.']);
    expect(tess.leftOut).toEqual(['MOA "junk"']);
    expect(noel).toMatchObject({
      person: { firstName: 'Noel', lastName: 'Bautista', suffix: 'Jr.' },
      employeeId: '',
      school: 'University of Rizal System - Morong Campus',
      workDays: ['mon', 'tue', 'wed', 'thu', 'fri'],
      outcome: 'completed',
      notes: ['Volunteer'],
      startDate: '2025-09-14',
    });
    expect(noel.problems).toEqual([
      'The APG ID “APG-2025-” is not written like APG-2026-108, so it is kept in the remarks.',
      'MOA: “111/12/2025” is not a readable date, so it is marked as in without a day and the text is kept in the remarks.',
    ]);
    expect(noel.leftOut).toEqual(['APG ID "APG-2025-"', 'MOA "111/12/2025"']);
    expect(joinRemarks(remarkParts(noel.notes, noel.leftOut))).toBe('Volunteer. From the HR sheet: APG ID "APG-2025-"; MOA "111/12/2025"');
    expect(marisol.blockers).toEqual(['The name “MARISOL” has one word only. Write the first and last name in the sheet.']);
  });

  it('lists the school matches with counts', () => {
    expect(sheet.schools).toEqual(
      expect.arrayContaining([
        { typed: 'PUP', used: 'Polytechnic University of the Philippines', how: 'alias', count: 1 },
        { typed: 'Psychology/HR', used: '', how: 'course', count: 1 },
        { typed: 'ICCT', used: 'ICCT Colleges', how: 'alias', count: 1 },
        { typed: 'University of Rizal System - Morong Campus', used: 'University of Rizal System - Morong Campus', how: 'new', count: 1 },
      ]),
    );
  });
});

describe('outcomes from row colours (the legend under a tab)', () => {
  const RED = 'FFFF0000';
  const YELLOW = 'FFFFFF00';
  const ORANGE = 'FFF6B26B';
  const LIGHT_ORANGE = 'FFF9CB9C';
  const PINK = 'FFEA9999';
  const header = ['NAME', 'SCHOOL', 'Start date', 'End date', 'Notes/Remarks'];
  const row = (number: number, cells: (string | null)[], fill: string | null, wholeRow = false) => ({
    row: number,
    cells,
    fills: cells.map((_cell, index) => (wholeRow ? (index === 0 ? 'FFFFFFFF' : fill) : index === 0 ? fill : null)),
  });
  const sheet = parseInternSheet(
    [
      {
        name: 'BATCH 7',
        rows: [
          { row: 1, cells: header },
          row(2, ['Pia Gomez', 'PUP', null, null, null], RED),
          row(3, ['Ivan Cruz', 'PUP', null, null, 'completed'], YELLOW),
          row(4, ['Owen Lim', 'PUP', null, null, 'inc'], YELLOW),
          row(5, ['Lara Diaz', 'PUP', '1/5/2026', '3/5/2026', null], RED, true),
          row(6, ['Ana Uy', 'PUP', null, null, 'completed'], LIGHT_ORANGE),
          row(7, ['Ben Uy', 'PUP', null, null, 'completed'], LIGHT_ORANGE),
          row(8, ['Cy Uy', 'PUP', null, null, 'completed'], LIGHT_ORANGE),
          row(9, ['Dee Uy', 'PUP', null, null, 'inc'], LIGHT_ORANGE),
          row(10, ['Eli Uy', 'PUP', null, null, null], PINK),
          row(12, ['COMPLETED', null, null, null, null], ORANGE),
          row(13, ['INCOMPLETE REQUIREMENTS', null, null, null, null], YELLOW),
          row(14, ['TERMINATED', null, null, null, null], RED),
        ],
      },
      { name: 'BATCH 3', rows: [{ row: 1, cells: header }, row(2, ['Fe Uy', 'PUP', null, null, null], RED)] },
    ],
    { today: '2026-11-27', knownSchools: [] },
  );
  const byName = (name: string) => sheet.rows.find((item) => item.name === name)!;

  it('reads the legend, and uses the colour when the remarks are empty', () => {
    expect(sheet.rows.filter((item) => item.kind === 'legend').map((item) => item.name)).toEqual([
      'Legend: COMPLETED',
      'Legend: INCOMPLETE REQUIREMENTS',
      'Legend: TERMINATED',
    ]);
    expect(byName('Pia Gomez')).toMatchObject({ outcome: 'terminated', outcomeFrom: 'colour', notes: [] });
    expect(byName('Lara Diaz')).toMatchObject({ outcome: 'terminated', outcomeFrom: 'colour' });
  });

  it('lets the remarks win, and notes a colour that says otherwise', () => {
    expect(byName('Ivan Cruz')).toMatchObject({
      outcome: 'completed',
      outcomeFrom: 'remarks',
      colourDisagrees: true,
      notes: ['Marked Incomplete by colour in the HR sheet'],
    });
    expect(byName('Owen Lim')).toMatchObject({ outcome: 'incomplete', colourDisagrees: false, notes: ['Incomplete requirements'] });
  });

  it('counts a close colour only when the remarks of its rows mostly agree', () => {
    expect(byName('Dee Uy')).toMatchObject({
      outcome: 'incomplete',
      colourDisagrees: true,
      notes: ['Incomplete requirements', 'Marked Completed by colour in the HR sheet'],
    });
    expect(byName('Eli Uy')).toMatchObject({ outcome: '', outcomeFrom: null });
  });

  it('ignores colours in tabs without a legend', () => {
    expect(byName('Fe Uy')).toMatchObject({ outcome: '', outcomeFrom: null });
  });
});

describe('remarks', () => {
  it('puts remarks together', () => {
    expect(joinRemarks(['Volunteer', '', 'Marked Terminated by colour in the HR sheet'])).toBe('Volunteer. Marked Terminated by colour in the HR sheet');
    expect(joinRemarks(['Left early.', 'Same name as an intern in Batch 3; check whether this is the same person.'])).toBe(
      'Left early. Same name as an intern in Batch 3; check whether this is the same person.',
    );
    expect(remarkParts(['Volunteer'], ['End date "310"', 'APG ID "APG-2026-"'])).toEqual(['Volunteer', 'From the HR sheet: End date "310"; APG ID "APG-2026-"']);
  });
});

describe('requirement cells with a typo', () => {
  it('marks the paper as in without a day when the date has a typo or is in the future; other text is only kept', () => {
    const sheet = parseInternSheet(
      [
        {
          name: 'BATCH 5',
          rows: [
            { row: 1, cells: ['NAME', 'SCHOOL', 'Med Cert', 'Police Clearance', 'Moa'] },
            { row: 2, cells: ['Ana Cruz', 'Polytechnic University of the Philippines', '002/19/2026', 'pending', 'Sept. 14 2027'] },
          ],
        },
      ],
      { today: '2026-11-29', knownSchools: [] },
    );
    const [ana] = sheet.rows;
    expect(ana.requirements).toEqual([
      { key: 'medical_certificate', label: 'Med Cert', variant: null, received: true, receivedOn: null, notNeeded: false },
      { key: 'mou', label: 'MOA', variant: null, received: true, receivedOn: null, notNeeded: false },
    ]);
    expect(ana.leftOut).toEqual(['Med Cert "002/19/2026"', 'Police Clearance "pending"', 'MOA "Sept. 14 2027"']);
  });
});
