import type {
  AppSettings,
  CertificateKind,
  CertificateSummary,
  InternProfile,
  SignatoryPreset,
} from './types.ts';
import { certificateKindInfo, isOneOffSignatoryKey } from './types.ts';
import { formatDateLong, formatFullName, formatHours, joinNames, monthName, ordinal } from './format.ts';

// ---------------------------------------------------------------------------------------------------------------
// Templates
//
// A certificate template is a background image (the designed artwork with the changing text left out) plus the
// text fields drawn on top, and a signature row. Positions are in PDF points measured from the top-left corner
// (US Letter landscape is 792 x 612). A field's `y` is the baseline of its first line, so the preview and the PDF
// line up exactly.
// ---------------------------------------------------------------------------------------------------------------

export interface CertificateFont {
  key: string;
  /** TTF/OTF file name inside the templates' fonts folder. */
  file: string;
}

export type FieldAlign = 'left' | 'center' | 'right';

/** Where a field is listed in the editor: the few things usually changed first, then the rest. */
export type FieldGroup = 'main' | 'more';

export interface CertificateField {
  key: string;
  label: string;
  /**
   * Default text. {tokens} fill in from the profile, the certificate and Settings. Words between **double
   * asterisks** print in bold, and a line break starts a new line.
   */
  source: string;
  x: number;
  y: number;
  width: number;
  align: FieldAlign;
  font: string;
  /** Font for **bold** words. Without one, bold words are drawn heavier in the same font (like Canva does). */
  boldFont?: string;
  size: number;
  /** Long text shrinks down to this size before it overflows. Defaults to 70% of `size`. */
  minSize?: number;
  color: string;
  /** Line spacing as a multiple of the font size. */
  lineHeight?: number;
  /** 1 = a single line that shrinks to fit; more = wraps up to this many lines. */
  maxLines?: number;
  letterSpacing?: number;
  uppercase?: boolean;
  group?: FieldGroup;
}

/** The row of signatures at the bottom: blocks are spread evenly and resized for one to four signatories. */
export interface SignatureStyle {
  /** Baseline of the signatory names. */
  y: number;
  /** Centre of the row. */
  centerX: number;
  /** Distance between block centres for 1, 2, 3 and 4 signatories. */
  spacing: [number, number, number, number];
  /** Width of the line above each role (and the room for the name) for 1 to 4 signatories. */
  lineLength: [number, number, number, number];
  /** Text size factor for 1 to 4 signatories. */
  scale: [number, number, number, number];
  name: { font: string; size: number; color: string; uppercase?: boolean; letterSpacing?: number };
  role: { font: string; size: number; color: string; letterSpacing?: number; offset: number };
  line: { color: string; width: number; offset: number };
}

/** A signatory a template includes by default, optionally with its own role wording. */
export interface TemplateSignatory {
  key: string;
  role?: string;
}

export interface CertificateTemplate {
  key: string;
  name: string;
  /** Which certificate this template is for. */
  kind: CertificateKind;
  /** When several templates share a kind, the one marked default is used for new certificates. */
  default?: boolean;
  /** One line shown when choosing a layout (free-hand certificates). */
  description?: string;
  width: number;
  height: number;
  /** Background image (PNG or JPG), relative to the template's folder. */
  background: string;
  fonts: CertificateFont[];
  fields: CertificateField[];
  signatures?: SignatureStyle;
  defaultSignatories?: TemplateSignatory[];
}

/** What the server sends the editor: the template plus where its background and fonts are. */
export interface CertificateTemplateInfo extends CertificateTemplate {
  backgroundUrl: string;
  fontUrls: Record<string, string>;
}

export interface TemplateChoice {
  key: string;
  name: string;
  kind: CertificateKind;
  description: string;
  default: boolean;
  /** A group design: it lists its members. */
  members: boolean;
}

/** A certificate's wording and signatories saved under a name, to start new certificates from. */
export interface SavedTemplate {
  id: number;
  name: string;
  kind: CertificateKind;
  /** The design it is drawn on. */
  templateKey: string;
  /** Custom certificates: the award or event it was saved with (changeable when it is used). */
  awardTitle: string;
  members: boolean;
  createdBy: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------------------------------------------
// Values: the details that fill the {tokens}
// ---------------------------------------------------------------------------------------------------------------

export const CERTIFICATE_TOKENS: Record<string, string> = {
  fullName: 'Name',
  firstName: 'First name',
  lastName: 'Last name',
  school: 'School',
  course: 'Course or program',
  department: 'Department',
  requiredHours: 'Required hours',
  completedHours: 'Completed hours',
  hours: 'Hours rendered',
  startDate: 'Start date',
  endDate: 'End date',
  He: 'He or She',
  he: 'he or she',
  His: 'His or Her',
  his: 'his or her',
  him: 'him or her',
  issueDate: 'Issue date',
  issueDay: 'Issue day',
  issueMonth: 'Issue month',
  issueYear: 'Issue year',
  awardPeriod: 'Award period',
  awardTitle: 'Award title',
  members: 'Members',
  employeeId: 'Employee ID',
  companyName: 'Company name',
  companyAddress: 'Office address',
};

export type CertificateSettings = Pick<AppSettings, 'companyName' | 'companyAddress'>;

export interface CertificateExtras {
  issueDate: string;
  awardPeriod?: string;
  awardTitle?: string;
  /** For certificates not tied to an intern (free-hand): the name printed, and an employee ID if they have one. */
  recipientName?: string;
  employeeId?: string;
  /** For a group certificate: the members' names, printed as "A, B, and C". */
  members?: string[];
}

/** Tokens listed under this key may stay empty without being flagged (e.g. no employee ID for a guest). */
export const OPTIONAL_TOKENS_KEY = '_optional';

function optional(values: Record<string, string>, token: string): boolean {
  return (values[OPTIONAL_TOKENS_KEY] ?? '').split(',').includes(token);
}

const PRONOUNS = {
  male: { He: 'He', he: 'he', His: 'His', his: 'his', him: 'him' },
  female: { He: 'She', he: 'she', His: 'Her', his: 'her', him: 'her' },
};

/** Every token's value, or '' when the profile or settings do not have it yet. */
export function certificateValues(
  profile: InternProfile | null,
  settings: CertificateSettings,
  extras: CertificateExtras,
): Record<string, string> {
  const p = profile;
  const hours = p ? (p.completedHours > 0 ? p.completedHours : p.requiredHours) : 0;
  const { issueDate } = extras;
  const issueDay = Number(issueDate.slice(8, 10));
  const pronouns = p && (p.gender === 'male' || p.gender === 'female') ? PRONOUNS[p.gender] : null;
  return {
    fullName: p ? formatFullName(p) : (extras.recipientName ?? '').trim(),
    firstName: p?.firstName.trim() ?? '',
    lastName: p?.lastName.trim() ?? '',
    school: p?.school.trim() ?? '',
    course: p?.course.trim() ?? '',
    department: p?.department.trim() ?? '',
    requiredHours: p && p.requiredHours > 0 ? formatHours(p.requiredHours) : '',
    completedHours: p && p.completedHours > 0 ? formatHours(p.completedHours) : '',
    hours: hours > 0 ? formatHours(hours) : '',
    startDate: formatDateLong(p?.startDate),
    endDate: formatDateLong(p?.endDate),
    He: pronouns?.He ?? '',
    he: pronouns?.he ?? '',
    His: pronouns?.His ?? '',
    his: pronouns?.his ?? '',
    him: pronouns?.him ?? '',
    issueDate: formatDateLong(issueDate),
    issueDay: Number.isFinite(issueDay) && issueDay > 0 ? ordinal(issueDay) : '',
    issueMonth: monthName(issueDate),
    issueYear: issueDate.slice(0, 4),
    awardPeriod: (extras.awardPeriod ?? '').trim(),
    awardTitle: (extras.awardTitle ?? '').trim(),
    members: joinNames((extras.members ?? []).map((name) => name.trim()).filter(Boolean), true),
    employeeId: p ? p.employeeId.trim() : (extras.employeeId ?? '').trim(),
    companyName: settings.companyName.trim(),
    companyAddress: settings.companyAddress.trim(),
    // Someone outside the intern list may have no employee ID: print nothing rather than a gap marker.
    [OPTIONAL_TOKENS_KEY]: p ? '' : 'employeeId',
  };
}

const TOKEN_PATTERN = /\{(\w+)\}/g;

/** Fills in {tokens}. A token with no value shows as [Label] so the gap is easy to spot. */
export function resolveTemplateText(source: string, values: Record<string, string>): string {
  return source.replace(TOKEN_PATTERN, (match, token: string) => {
    if (!(token in CERTIFICATE_TOKENS)) return match;
    const value = values[token];
    return value ? value : optional(values, token) ? '' : `[${CERTIFICATE_TOKENS[token]}]`;
  });
}

/** Tokens a field uses that have no value yet. */
export function missingTokens(source: string, values: Record<string, string>): string[] {
  const missing: string[] = [];
  for (const [, token] of source.matchAll(TOKEN_PATTERN)) {
    if (token in CERTIFICATE_TOKENS && !values[token] && !optional(values, token) && !missing.includes(token)) missing.push(token);
  }
  return missing;
}

/** A group design: one of its lines lists the members ({members}), which come from the members list, not typing. */
export function isMembersField(field: Pick<CertificateField, 'source'>): boolean {
  return field.source.includes('{members}');
}

export function hasMembersField(template: Pick<CertificateTemplate, 'fields'>): boolean {
  return template.fields.some(isMembersField);
}

/**
 * The text each field will print: the HR edit when there is one, otherwise the filled-in default. The members line
 * always follows the members list, and is left off when there are no members.
 */
export function certificateTexts(
  template: Pick<CertificateTemplate, 'fields'>,
  values: Record<string, string>,
  overrides: Record<string, string>,
): Record<string, string> {
  const texts: Record<string, string> = {};
  for (const field of template.fields) {
    if (isMembersField(field)) texts[field.key] = values.members ? resolveTemplateText(field.source, values) : '';
    else texts[field.key] = field.key in overrides ? overrides[field.key] : resolveTemplateText(field.source, values);
  }
  return texts;
}

/** Placeholders like "[End date]" still in the text, i.e. details missing from the profile or settings. */
export function unresolvedPlaceholders(texts: Record<string, string>): string[] {
  const labels = Object.values(CERTIFICATE_TOKENS);
  const found: string[] = [];
  for (const text of Object.values(texts)) {
    for (const label of labels) {
      if (text.includes(`[${label}]`) && !found.includes(label)) found.push(label);
    }
  }
  return found;
}

/** The text without its **bold** markers, e.g. for search or file names. */
export function plainText(text: string): string {
  return text.replace(/\*\*/g, '');
}

// ---------------------------------------------------------------------------------------------------------------
// Signatories
// ---------------------------------------------------------------------------------------------------------------

/** One signatory on one certificate. Empty name or role means "use the one in Settings". */
export interface CertificateSignatory {
  key: string;
  include: boolean;
  name: string;
  role: string;
}

/**
 * The certificate's signatory list: every signatory in Settings, in the certificate's saved order, ticked as saved
 * (or as the template suggests for a new certificate).
 */
export function resolveSignatories(
  presets: SignatoryPreset[],
  saved: CertificateSignatory[] | null,
  defaults: TemplateSignatory[] = [],
): CertificateSignatory[] {
  if (saved && saved.length) {
    // Keep people from Settings, plus anyone added for this certificate only.
    const known = saved.filter((item) => presets.some((preset) => preset.key === item.key) || isOneOffSignatoryKey(item.key));
    const missing = presets
      .filter((preset) => !known.some((item) => item.key === preset.key))
      .map((preset) => ({ key: preset.key, include: false, name: '', role: '' }));
    return [...known, ...missing];
  }
  const byDefault = defaults
    .filter((item) => presets.some((preset) => preset.key === item.key))
    .map((item) => ({ key: item.key, include: true, name: '', role: item.role ?? '' }));
  const rest = presets
    .filter((preset) => !defaults.some((item) => item.key === preset.key))
    .map((preset) => ({ key: preset.key, include: false, name: '', role: '' }));
  return [...byDefault, ...rest];
}

/** The names and roles that will print, in order. */
export function printedSignatories(
  presets: SignatoryPreset[],
  list: CertificateSignatory[],
): { key: string; name: string; role: string; signatureId: number | null }[] {
  return list
    .filter((item) => item.include)
    .map((item) => {
      const preset = presets.find((entry) => entry.key === item.key);
      return {
        key: item.key,
        name: (item.name || preset?.name || '').trim(),
        role: (item.role || preset?.role || '').trim(),
        signatureId: preset?.signatureId ?? null,
      };
    })
    .slice(0, 4);
}

// ---------------------------------------------------------------------------------------------------------------
// Layout: shared by the editor preview (SVG) and the PDF, measured with the same font files on the server
// ---------------------------------------------------------------------------------------------------------------

/** Width of `text` in points at `size`, without letter spacing. */
export type MeasureText = (text: string, fontKey: string, size: number) => number;

export interface LaidOutSegment {
  text: string;
  x: number;
  width: number;
  bold: boolean;
}

export interface LaidOutLine {
  /** The whole line without bold markers. */
  text: string;
  /** Left edge where drawing starts. */
  x: number;
  /** Baseline, from the top of the page. */
  y: number;
  width: number;
  segments: LaidOutSegment[];
}

export interface LaidOutField {
  key: string;
  font: string;
  /** Font for bold words; when absent, bold words are drawn with `boldStroke` around the regular font. */
  boldFont?: string;
  boldStroke: number;
  size: number;
  color: string;
  letterSpacing: number;
  lines: LaidOutLine[];
  /** The field's area on the page, for the editor's selection outline. */
  box: { x: number; y: number; width: number; height: number };
  overflow: boolean;
}

export interface LaidOutRule {
  x1: number;
  x2: number;
  y: number;
  color: string;
  width: number;
}

/** Where a signatory's signature picture goes (bottom-centred in the box, keeping its shape). */
export interface LaidOutImage {
  key: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CertificateLayout {
  fields: LaidOutField[];
  rules: LaidOutRule[];
  images: LaidOutImage[];
}

/** A signatory as printed; image asks for room for their signature picture above the name. */
export interface PrintedSignatory {
  key: string;
  name: string;
  role: string;
  image?: boolean;
}

interface Word {
  text: string;
  bold: boolean;
  /** A space comes before this word on the same line. */
  space: boolean;
}

/** "a **b c** d\ne" → paragraphs of words, each word knowing whether it is bold. */
export function parseParagraphs(text: string): Word[][] {
  const paragraphs: Word[][] = [[]];
  let bold = false;
  // Whether whitespace came last, so the next word (perhaps in the next bold part) starts after a space.
  let spaceBefore = false;
  const parts = text.split('**');
  parts.forEach((part, index) => {
    if (index > 0) bold = !bold;
    const lines = part.split(/\r?\n/);
    lines.forEach((line, lineIndex) => {
      if (lineIndex > 0) {
        paragraphs.push([]);
        spaceBefore = false;
      }
      const current = paragraphs[paragraphs.length - 1];
      if (/^\s/.test(line)) spaceBefore = true;
      line
        .split(/\s+/)
        .filter(Boolean)
        .forEach((word, wordIndex) => {
          // A word glued to the previous part ("**bold**," → "bold" + ",") gets no space before it.
          const space = current.length > 0 && (wordIndex > 0 || spaceBefore);
          current.push({ text: word, bold, space });
        });
      if (line.trim()) spaceBefore = /\s$/.test(line);
    });
  });
  return paragraphs;
}

/** Kept for simple callers: wraps plain words to a width. */
export function wrapLines(text: string, maxWidth: number, width: (line: string) => number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let line = words[0];
    for (const word of words.slice(1)) {
      const candidate = `${line} ${word}`;
      if (width(candidate) <= maxWidth) line = candidate;
      else {
        lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }
  return lines;
}

export function layoutField(field: CertificateField, rawText: string, measure: MeasureText): LaidOutField {
  const maxLines = Math.max(1, field.maxLines ?? 1);
  const letterSpacing = field.letterSpacing ?? 0;
  const lineHeight = field.lineHeight ?? 1.25;
  const minSize = field.minSize ?? Math.round(field.size * 0.7 * 2) / 2;
  let text = field.uppercase ? rawText.toUpperCase() : rawText;
  if (maxLines === 1) text = text.replace(/\s*\r?\n\s*/g, ' ');
  text = text.trim();
  const paragraphs = parseParagraphs(text);

  const wordWidth = (word: Word, size: number) => {
    const font = word.bold && field.boldFont ? field.boldFont : field.font;
    const chars = Array.from(word.text).length;
    return measure(word.text, font, size) + letterSpacing * chars;
  };
  const spaceWidth = (size: number) => measure(' ', field.font, size) + letterSpacing;

  let size = field.size;
  let lines: Word[][] = [];
  let overflow = false;
  for (;;) {
    lines = [];
    for (const paragraph of paragraphs) {
      if (paragraph.length === 0) {
        lines.push([]);
        continue;
      }
      let line: Word[] = [];
      let width = 0;
      for (const word of paragraph) {
        const add = (line.length && word.space ? spaceWidth(size) : 0) + wordWidth(word, size);
        if (line.length && maxLines > 1 && width + add > field.width) {
          lines.push(line);
          line = [{ ...word, space: false }];
          width = wordWidth(word, size);
        } else {
          line.push(line.length ? word : { ...word, space: false });
          width += line.length === 1 ? wordWidth(word, size) : add;
        }
      }
      lines.push(line);
    }
    const widths = lines.map((line) => lineWidth(line, size));
    const fits = lines.length <= maxLines && widths.every((width) => width <= field.width + 0.01);
    if (fits) break;
    if (size <= minSize) {
      overflow = true;
      break;
    }
    size = Math.max(minSize, Math.round((size - 0.25) * 4) / 4);
  }

  function lineWidth(line: Word[], atSize: number): number {
    return line.reduce((sum, word, index) => sum + (index && word.space ? spaceWidth(atSize) : 0) + wordWidth(word, atSize), 0) -
      (line.length ? letterSpacing : 0);
  }

  const laidOut: LaidOutLine[] = lines.map((line, index) => {
    const width = Math.max(0, lineWidth(line, size));
    const startX =
      field.align === 'center' ? field.x + (field.width - width) / 2 : field.align === 'right' ? field.x + field.width - width : field.x;
    const segments: LaidOutSegment[] = [];
    let x = startX;
    line.forEach((word, wordIndex) => {
      const gap = wordIndex && word.space ? spaceWidth(size) : 0;
      const last = segments[segments.length - 1];
      if (last && last.bold === word.bold) {
        // Same style as the segment before: extend it, keeping the space inside the text.
        last.text += (gap ? ' ' : '') + word.text;
        x += gap + wordWidth(word, size);
        last.width = x - last.x;
      } else {
        x += gap;
        const w = wordWidth(word, size);
        segments.push({ text: word.text, x, width: w, bold: word.bold });
        x += w;
      }
    });
    for (const segment of segments) segment.width = Math.max(0, segment.width - letterSpacing);
    return {
      text: line.map((word, i) => (i && word.space ? ' ' : '') + word.text).join(''),
      x: startX,
      y: field.y + index * size * lineHeight,
      width,
      segments,
    };
  });

  const linesShown = Math.max(1, Math.min(lines.length, maxLines));
  const top = field.y - size * 0.95;
  const bottom = field.y + (linesShown - 1) * size * lineHeight + size * 0.35;
  return {
    key: field.key,
    font: field.font,
    boldFont: field.boldFont,
    boldStroke: field.boldFont ? 0 : Math.max(0.2, size * 0.05),
    size,
    color: field.color,
    letterSpacing,
    lines: laidOut,
    box: { x: field.x, y: top, width: field.width, height: bottom - top },
    overflow,
  };
}

/** Spreads the chosen signatories evenly along the row, a name above a line and the role below it. */
export function layoutSignatures(
  style: SignatureStyle,
  signatories: PrintedSignatory[],
  measure: MeasureText,
): CertificateLayout {
  const count = Math.min(4, signatories.length);
  const fields: LaidOutField[] = [];
  const rules: LaidOutRule[] = [];
  const images: LaidOutImage[] = [];
  if (count === 0) return { fields, rules, images };
  const slot = count - 1;
  const spacing = style.spacing[slot];
  const length = style.lineLength[slot];
  const scale = style.scale[slot];
  const room = Math.max(length, spacing - 12);
  signatories.slice(0, 4).forEach((signatory, index) => {
    const cx = style.centerX + (index - (count - 1) / 2) * spacing;
    const nameSize = style.name.size * scale;
    const roleSize = style.role.size * scale;
    fields.push(
      layoutField(
        {
          key: `sig:${signatory.key}:name`,
          label: 'Signatory name',
          source: '',
          x: cx - room / 2,
          y: style.y,
          width: room,
          align: 'center',
          font: style.name.font,
          size: nameSize,
          minSize: nameSize * 0.7,
          color: style.name.color,
          uppercase: style.name.uppercase,
          letterSpacing: (style.name.letterSpacing ?? 0) * scale,
        },
        signatory.name || '[Signatory name]',
        measure,
      ),
    );
    fields.push(
      layoutField(
        {
          key: `sig:${signatory.key}:role`,
          label: 'Signatory role',
          source: '',
          x: cx - room / 2,
          y: style.y + style.role.offset * scale,
          width: room,
          align: 'center',
          font: style.role.font,
          size: roleSize,
          minSize: roleSize * 0.7,
          color: style.role.color,
          letterSpacing: (style.role.letterSpacing ?? 0) * scale,
        },
        signatory.role || '[Role]',
        measure,
      ),
    );
    rules.push({
      x1: cx - length / 2,
      x2: cx + length / 2,
      y: style.y + style.line.offset * scale,
      color: style.line.color,
      width: style.line.width,
    });
    if (signatory.image) {
      // The signature sits just above the printed name, as if signed over it.
      const height = 30 * scale;
      const bottom = style.y - nameSize * 0.8;
      images.push({ key: signatory.key, x: cx - length / 2, y: bottom - height, width: length, height });
    }
  });
  return { fields, rules, images };
}

export function layoutCertificate(
  template: CertificateTemplate,
  texts: Record<string, string>,
  signatories: PrintedSignatory[],
  measure: MeasureText,
): CertificateLayout {
  const fields = template.fields.map((field) => layoutField(field, texts[field.key] ?? '', measure));
  const signatures = template.signatures
    ? layoutSignatures(template.signatures, signatories, measure)
    : { fields: [], rules: [], images: [] };
  return { fields: [...fields, ...signatures.fields], rules: signatures.rules, images: signatures.images };
}

// ---------------------------------------------------------------------------------------------------------------
// Editor data
// ---------------------------------------------------------------------------------------------------------------

/** One member of a group certificate: an intern from Onboard (their current name prints) or a name typed in. */
export interface CertificateMember {
  internId: number | null;
  name: string;
}

export interface CertificateDraft {
  templateKey: string;
  /** Group designs only. */
  members: CertificateMember[];
  issueDate: string;
  awardPeriod: string;
  awardTitle: string;
  recipientName: string;
  /** Only for certificates not tied to an intern; interns' IDs come from their profile. */
  employeeId: string;
  overrides: Record<string, string>;
  signatories: CertificateSignatory[];
  /** Print each signatory's signature picture (from Settings) above their name. */
  printSignatures: boolean;
  updatedAt: string | null;
}

export interface CertificateEditorData {
  certificate: CertificateSummary;
  template: CertificateTemplateInfo;
  draft: CertificateDraft;
  profile: InternProfile | null;
  settings: CertificateSettings;
  signatoryPresets: SignatoryPreset[];
  recipientName: string;
  /**
   * A Certificate of Completion only: set while the intern's Google reviews hold it back (verified, of how many).
   * It can be prepared meanwhile; issuing waits.
   */
  reviewsHold: { done: number; total: number } | null;
}

/** What a certificate is called in lists: "Best in Listing · October 2026", "Mr. and Ms. APG", "Certificate of Completion". */
export function certificateTitle(item: { kind: CertificateKind; awardPeriod: string; awardTitle: string }): string {
  const info = certificateKindInfo(item.kind);
  if (info.freeHand) return item.awardTitle || 'Custom certificate';
  return item.awardPeriod && info.award ? `${info.label} · ${item.awardPeriod}` : info.label;
}

/** How several certificates are downloaded together: one PDF each (in a ZIP), one picture each (in a ZIP), or all of them in one PDF for printing. */
export type CertificateBundle = 'pdfs' | 'pictures' | 'print';

/**
 * The file name for several certificates downloaded together. Named after what they are when they are all the same
 * ("Certificate of Completion - 4 for printing - 2026-11-30.pdf", "Best in Listing (November 2026) - 3 pictures -
 * 2026-11-30.zip"), otherwise "APG certificates - 6 PDFs - 2026-11-30.zip". Each file inside keeps its own name: the
 * certificate and the person ("Certificate of Completion - Juan S. Dela Cruz.pdf").
 */
export function certificateBundleName(
  items: { kind: CertificateKind; awardPeriod: string; awardTitle: string }[],
  bundle: CertificateBundle,
  date: string,
): string {
  const titles = new Set(items.map((item) => plainText(certificateTitle(item)).replace(/ · (.+)$/, ' ($1)')));
  const label = (titles.size === 1 ? [...titles][0] : 'APG certificates').replace(/[\\/:*?"<>|]/g, '').trim() || 'APG certificates';
  const count = items.length;
  if (bundle === 'print') return `${label} - ${count} for printing - ${date}.pdf`;
  if (bundle === 'pictures') return `${label} - ${count} ${count === 1 ? 'picture' : 'pictures'} - ${date}.zip`;
  return `${label} - ${count} ${count === 1 ? 'PDF' : 'PDFs'} - ${date}.zip`;
}

/** A design shown with sample words, for picking which certificate to make. */
export interface CertificateSample {
  template: CertificateTemplateInfo;
  layout: CertificateLayout;
}

/** "November 2026" for an ISO date; the default award period for a new award. */
export function monthYear(iso: string): string {
  return `${monthName(iso)} ${iso.slice(0, 4)}`;
}
