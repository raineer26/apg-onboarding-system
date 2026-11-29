import type { Writable } from 'node:stream';
import {
  INTERNSHIP_STATUS_LABEL,
  type InternSummary,
  REQUIREMENTS,
  REQUIREMENT_STATUS_LABEL,
  formatWorkDays,
  hoursProgress,
} from '@apg/shared';
import { ZipWriter } from './zip.ts';

// The Interns list's Export: an Excel workbook (.xlsx), one tab per batch like HR's own sheet, or one tab with the
// interns shown on the list. Written by hand (a few XML files in a ZIP), so no spreadsheet library is needed.

type Cell = { text: string } | { number: number } | { date: string; estimate?: boolean } | null;

interface Column {
  header: string;
  /** Width in characters. */
  width: number;
  value: (intern: InternSummary) => Cell;
}

export interface ExportSheet {
  name: string;
  interns: InternSummary[];
  /** The Batch column, for a tab that mixes batches. */
  withBatch: boolean;
}

/** What the list summaries do not carry: the certificate (the HR sheet's "Documents Issued") and the remarks. */
export interface ExportExtras {
  /** "Issued" (its PDF is in Onboard) or "Given" (given before Onboard, as the HR sheet says), else empty. */
  certificate: string;
  remarks: string;
}

const text = (value: string): Cell => (value ? { text: value } : null);

/**
 * Whether a checklist item is unknown rather than missing: for a past (archived) intern, an item with nothing on
 * record was never tracked (the HR sheet had no column for it, or left it empty), so the file leaves it blank instead
 * of saying "Not submitted". For a current intern, nothing on record does mean not submitted.
 */
const unknownItem = (intern: InternSummary, status: string) => intern.archived && status === 'missing';

function columns(withBatch: boolean, extras: Map<number, ExportExtras>): Column[] {
  return [
    { header: 'Name', width: 30, value: (intern) => text(intern.fullName) },
    { header: 'Employee ID', width: 15, value: (intern) => text(intern.employeeId) },
    ...(withBatch ? [{ header: 'Batch', width: 8, value: (intern: InternSummary) => (intern.batch ? { number: intern.batch } : null) }] : []),
    { header: 'School', width: 34, value: (intern) => text(intern.school) },
    { header: 'Course', width: 30, value: (intern) => text(intern.course) },
    { header: 'Role', width: 24, value: (intern) => text(intern.department) },
    { header: 'Start date', width: 14, value: (intern) => (intern.startDate ? { date: intern.startDate } : null) },
    {
      header: 'End date',
      width: 20,
      value: (intern) => {
        const progress = hoursProgress(intern);
        return progress.shownEnd ? { date: progress.shownEnd, estimate: progress.endIsEstimate } : null;
      },
    },
    { header: 'Work days', width: 18, value: (intern) => text(formatWorkDays(intern.workDays)) },
    { header: 'Required hours', width: 15, value: (intern) => ({ number: intern.requiredHours }) },
    { header: 'Completed hours', width: 16, value: (intern) => ({ number: Math.round(intern.completedHours * 100) / 100 }) },
    { header: 'Internship', width: 14, value: (intern) => text(INTERNSHIP_STATUS_LABEL[intern.internshipStatus]) },
    {
      header: 'Requirements complete',
      width: 22,
      // Only when every item is known; a past intern with an item never tracked gets a blank.
      value: (intern) =>
        intern.requirements.some((cell) => unknownItem(intern, cell.status)) ? null : text(`${intern.requirementsComplete} of ${intern.requirementsTotal}`),
    },
    ...REQUIREMENTS.map((item) => ({
      header: item.label,
      width: Math.min(34, Math.max(16, item.label.length + 2)),
      value: (intern: InternSummary) => {
        const cell = intern.requirements.find((entry) => entry.key === item.key);
        return cell && !unknownItem(intern, cell.status) ? text(REQUIREMENT_STATUS_LABEL[cell.status]) : null;
      },
    })),
    { header: 'Certificate of Completion', width: 24, value: (intern) => text(extras.get(intern.id)?.certificate ?? '') },
    { header: 'Remarks', width: 50, value: (intern) => text(extras.get(intern.id)?.remarks ?? '') },
    { header: 'Archived', width: 10, value: (intern) => text(intern.archived ? 'Yes' : 'No') },
  ];
}

/** Text safe inside XML: the five special characters escaped, and characters XML cannot hold dropped. */
function xml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 0 → A, 25 → Z, 26 → AA. */
function columnLetter(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** "A1:S9" → "$A$1:$S$9", as Excel writes the range a filter covers. */
function absolute(range: string): string {
  return range
    .split(':')
    .map((ref) => ref.replace(/^([A-Z]+)(\d+)$/, (_match, col: string, row: string) => `$${col}$${row}`))
    .join(':');
}

/** Excel's day number for a date (days since 1899-12-30). */
function excelDay(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000);
}

// Styles: 0 plain, 1 header (bold on a light gold fill, line under it), 2 date, 3 estimated date ("… (est.)").
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="mmm d, yyyy"/><numFmt numFmtId="165" formatCode="mmm d, yyyy &quot;(est.)&quot;"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF3E7C8"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFC6A254"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function cellXml(ref: string, cell: Cell): string {
  if (!cell) return '';
  if ('text' in cell) return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(cell.text)}</t></is></c>`;
  if ('number' in cell) return `<c r="${ref}"><v>${cell.number}</v></c>`;
  return `<c r="${ref}" s="${cell.estimate ? 3 : 2}"><v>${excelDay(cell.date)}</v></c>`;
}

function sheetXml(sheet: ExportSheet, extras: Map<number, ExportExtras>): { xml: string; range: string } {
  const cols = columns(sheet.withBatch, extras);
  const last = columnLetter(cols.length - 1);
  const header = `<row r="1">${cols.map((col, index) => `<c r="${columnLetter(index)}1" t="inlineStr" s="1"><is><t>${xml(col.header)}</t></is></c>`).join('')}</row>`;
  const rows = sheet.interns.map(
    (intern, rowIndex) => `<row r="${rowIndex + 2}">${cols.map((col, index) => cellXml(`${columnLetter(index)}${rowIndex + 2}`, col.value(intern))).join('')}</row>`,
  );
  const range = `A1:${last}${sheet.interns.length + 1}`;
  return {
    range,
    xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<dimension ref="${range}"/>
<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${cols.map((col, index) => `<col min="${index + 1}" max="${index + 1}" width="${col.width}" customWidth="1"/>`).join('')}</cols>
<sheetData>${header}${rows.join('')}</sheetData>
<autoFilter ref="${range}"/>
</worksheet>`,
  };
}

/** A tab name Excel accepts: at most 31 characters, none of []:*?/\, not empty, and not used twice. */
function tabNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const base = (name.replace(/[[\]:*?/\\]/g, ' ').trim() || 'Interns').slice(0, 31);
    let candidate = base;
    for (let n = 2; used.has(candidate.toLowerCase()); n += 1) candidate = `${base.slice(0, 27)} (${n})`;
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

/** Writes the workbook to `out` (the HTTP response). */
export async function writeInternWorkbook(out: Writable, sheets: ExportSheet[], extras: Map<number, ExportExtras>): Promise<void> {
  const names = tabNames(sheets.map((sheet) => sheet.name));
  const built = sheets.map((sheet) => sheetXml(sheet, extras));
  const zip = new ZipWriter(out);
  const file = (name: string, content: string) => zip.add(name, Buffer.from(content, 'utf8'), { compress: true });
  await file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n')}
</Types>`,
  );
  await file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  );
  await file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<bookViews><workbookView/></bookViews>
<sheets>${names.map((name, index) => `<sheet name="${xml(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets>
<definedNames>${names
      .map((name, index) => `<definedName name="_xlnm._FilterDatabase" localSheetId="${index}" hidden="1">'${xml(name.replace(/'/g, "''"))}'!${absolute(built[index].range)}</definedName>`)
      .join('')}</definedNames>
</workbook>`,
  );
  await file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
      .map(
        (_, index) =>
          `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
      )
      .join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
  );
  await file('xl/styles.xml', STYLES);
  for (const [index, sheet] of built.entries()) await file(`xl/worksheets/sheet${index + 1}.xml`, sheet.xml);
  await zip.finish();
}
