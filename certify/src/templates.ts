import fs from 'node:fs';
import path from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import {
  type PDFFont,
  PDFDocument,
  TextRenderingMode,
  rgb,
  setCharacterSpacing,
  setLineWidth,
  setStrokingColor,
  setTextRenderingMode,
} from 'pdf-lib';
import {
  CERTIFICATE_KINDS,
  type CertificateKind,
  type CertificateLayout,
  type CertificateTemplate,
  type CertificateTemplateInfo,
  type TemplateChoice,
  hasMembersField,
  isCertificateKind,
  layoutCertificate,
} from '@apg/shared';
import { notFound } from './http.ts';

interface LoadedTemplate {
  template: CertificateTemplate;
  background: Buffer;
  backgroundType: 'png' | 'jpg';
  /** A small copy for previews (the artwork's name with "-small"), when there is one. */
  backgroundSmall: Buffer | null;
  fontBytes: Map<string, Buffer>;
  measureFonts: Map<string, PDFFont>;
}

/** Ligatures ("fi") are off: they print with a gap in PDFs made this way, and the preview turns them off too. */
const FONT_OPTIONS = { subset: false, features: { liga: false, clig: false, dlig: false } } as const;

function hexToRgb(hex: string) {
  const value = hex.replace('#', '');
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
  const number = Number.parseInt(full, 16);
  return rgb(((number >> 16) & 255) / 255, ((number >> 8) & 255) / 255, (number & 255) / 255);
}

export type PrintedSignatory = { key: string; name: string; role: string; image?: boolean };
export type SignaturePictures = Map<string, { bytes: Buffer; type: 'png' | 'jpg' }>;

/**
 * Loads every template folder under certificate-templates/ (each has template.json and its background image, and
 * uses fonts from certificate-templates/fonts/). Text is measured with the same font files that go into the PDF.
 */
export class CertificateTemplates {
  private templates = new Map<string, LoadedTemplate>();
  readonly fontsDir: string;
  private readonly fontFiles = new Map<string, Buffer>();

  private constructor(readonly root: string) {
    this.fontsDir = path.join(root, 'fonts');
  }

  static async load(root: string): Promise<CertificateTemplates> {
    const registry = new CertificateTemplates(root);
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === 'fonts') continue;
      const file = path.join(root, entry.name, 'template.json');
      if (!fs.existsSync(file)) continue;
      const template = JSON.parse(fs.readFileSync(file, 'utf8')) as CertificateTemplate;
      await registry.add(template, path.join(root, entry.name));
    }
    for (const kind of CERTIFICATE_KINDS) {
      if (!registry.keyFor(kind.key)) throw new Error(`No certificate template for "${kind.label}" in ${root}`);
    }
    return registry;
  }

  private async add(template: CertificateTemplate, dir: string): Promise<void> {
    if (!isCertificateKind(template.kind)) throw new Error(`Template "${template.key}" has an unknown kind`);
    // A template may point at artwork in a sibling folder (e.g. "../apg-artwork/award.jpg"), never outside.
    const backgroundPath = path.resolve(dir, template.background);
    if (!backgroundPath.startsWith(path.resolve(this.root) + path.sep)) {
      throw new Error(`Template "${template.key}" points its background outside the templates folder`);
    }
    const background = fs.readFileSync(backgroundPath);
    const backgroundType = /\.jpe?g$/i.test(template.background) ? 'jpg' : 'png';
    const smallPath = backgroundPath.replace(/(\.[a-z]+)$/i, '-small$1');
    const backgroundSmall = fs.existsSync(smallPath) ? fs.readFileSync(smallPath) : null;
    const fontBytes = new Map<string, Buffer>();
    const measureDoc = await PDFDocument.create();
    measureDoc.registerFontkit(fontkit);
    const measureFonts = new Map<string, PDFFont>();
    for (const font of template.fonts) {
      const bytes = fs.readFileSync(path.join(this.fontsDir, path.basename(font.file)));
      fontBytes.set(font.key, bytes);
      this.fontFiles.set(path.basename(font.file), bytes);
      measureFonts.set(font.key, await measureDoc.embedFont(bytes, FONT_OPTIONS));
    }
    const fontKeys = [
      ...template.fields.flatMap((field) => [field.font, field.boldFont]),
      template.signatures?.name.font,
      template.signatures?.role.font,
    ].filter((key): key is string => Boolean(key));
    for (const key of fontKeys) {
      if (!measureFonts.has(key)) throw new Error(`Template "${template.key}" uses unknown font "${key}"`);
    }
    this.templates.set(template.key, { template, background, backgroundType, backgroundSmall, fontBytes, measureFonts });
  }

  private get(key: string): LoadedTemplate {
    const loaded = this.templates.get(key);
    if (!loaded) throw notFound('Certificate template not found.');
    return loaded;
  }

  has(key: string): boolean {
    return this.templates.has(key);
  }

  /** The template new certificates of this kind use: the one marked default, else the first found. */
  keyFor(kind: CertificateKind): string | undefined {
    const matches = this.choices(kind);
    return (matches.find((item) => item.default) ?? matches[0])?.key;
  }

  /** A stored template key if it still exists and fits the kind; otherwise the kind's current template. */
  resolve(key: string, kind: CertificateKind): string {
    const loaded = this.templates.get(key);
    return loaded && loaded.template.kind === kind ? key : this.keyFor(kind)!;
  }

  choices(kind?: CertificateKind): TemplateChoice[] {
    return [...this.templates.values()]
      .map(({ template }) => template)
      .filter((template) => !kind || template.kind === kind)
      .map((template) => ({
        key: template.key,
        name: template.name,
        kind: template.kind,
        description: template.description ?? '',
        default: Boolean(template.default),
        members: hasMembersField(template),
      }))
      .sort((a, b) => Number(b.default) - Number(a.default) || a.name.localeCompare(b.name));
  }

  template(key: string): CertificateTemplate {
    return this.get(key).template;
  }

  info(key: string): CertificateTemplateInfo {
    const { template } = this.get(key);
    const fontUrls: Record<string, string> = {};
    // Fonts are addressed by file, so designs sharing a font download it once.
    for (const font of template.fonts) fontUrls[font.key] = `/api/certificate-fonts/${encodeURIComponent(path.basename(font.file))}`;
    return { ...template, backgroundUrl: `/api/certificate-templates/${template.key}/background`, fontUrls };
  }

  background(key: string, small = false): { bytes: Buffer; type: string } {
    const loaded = this.get(key);
    if (small && loaded.backgroundSmall) return { bytes: loaded.backgroundSmall, type: loaded.backgroundType === 'jpg' ? 'image/jpeg' : 'image/png' };
    return { bytes: loaded.background, type: loaded.backgroundType === 'jpg' ? 'image/jpeg' : 'image/png' };
  }

  /** A font file used by any design, by its file name. */
  fontFile(name: string): Buffer {
    const bytes = this.fontFiles.get(path.basename(name));
    if (!bytes) throw notFound();
    return bytes;
  }

  font(key: string, fontKey: string): Buffer {
    const bytes = this.get(key).fontBytes.get(fontKey);
    if (!bytes) throw notFound();
    return bytes;
  }

  layout(key: string, texts: Record<string, string>, signatories: PrintedSignatory[]): CertificateLayout {
    const loaded = this.get(key);
    return layoutCertificate(loaded.template, texts, signatories, (text, fontKey, size) => {
      const font = loaded.measureFonts.get(fontKey);
      return font ? font.widthOfTextAtSize(text, size) : 0;
    });
  }

  async renderPdf(
    key: string,
    texts: Record<string, string>,
    signatories: PrintedSignatory[],
    title: string,
    pictures: SignaturePictures = new Map(),
  ): Promise<Uint8Array> {
    const loaded = this.get(key);
    const { template } = loaded;
    const layout = this.layout(key, texts, signatories);
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    doc.setTitle(title);
    doc.setCreator('APG Internship Onboarding and Records System');
    doc.setProducer('APG Internship Onboarding and Records System');
    const page = doc.addPage([template.width, template.height]);
    const image =
      loaded.backgroundType === 'jpg' ? await doc.embedJpg(loaded.background) : await doc.embedPng(loaded.background);
    page.drawImage(image, { x: 0, y: 0, width: template.width, height: template.height });

    const fonts = new Map<string, PDFFont>();
    for (const [fontKey, bytes] of loaded.fontBytes) fonts.set(fontKey, await doc.embedFont(bytes, FONT_OPTIONS));

    // Signature pictures: fitted into their box, keeping their shape, resting on the bottom (just above the name).
    for (const box of layout.images) {
      const picture = pictures.get(box.key);
      if (!picture) continue;
      try {
        const embedded = picture.type === 'png' ? await doc.embedPng(picture.bytes) : await doc.embedJpg(picture.bytes);
        const scale = Math.min(box.width / embedded.width, box.height / embedded.height);
        const width = embedded.width * scale;
        const height = embedded.height * scale;
        page.drawImage(embedded, {
          x: box.x + (box.width - width) / 2,
          y: template.height - (box.y + box.height),
          width,
          height,
        });
      } catch {
        // An unreadable picture is left out rather than stopping the certificate.
      }
    }

    for (const rule of layout.rules) {
      page.drawLine({
        start: { x: rule.x1, y: template.height - rule.y },
        end: { x: rule.x2, y: template.height - rule.y },
        thickness: rule.width,
        color: hexToRgb(rule.color),
      });
    }

    for (const field of layout.fields) {
      const color = hexToRgb(field.color);
      if (field.letterSpacing) page.pushOperators(setCharacterSpacing(field.letterSpacing));
      for (const line of field.lines) {
        for (const segment of line.segments) {
          if (!segment.text) continue;
          const fauxBold = segment.bold && !field.boldFont;
          const font = fonts.get(segment.bold && field.boldFont ? field.boldFont : field.font)!;
          if (fauxBold) {
            // Bold without a bold font: fill and outline the letters, like Canva's synthetic bold.
            page.pushOperators(
              setTextRenderingMode(TextRenderingMode.FillAndOutline),
              setLineWidth(field.boldStroke),
              setStrokingColor(color),
            );
          }
          page.drawText(segment.text, { x: segment.x, y: template.height - line.y, size: field.size, font, color });
          if (fauxBold) page.pushOperators(setTextRenderingMode(TextRenderingMode.Fill));
        }
      }
      if (field.letterSpacing) page.pushOperators(setCharacterSpacing(0));
    }
    return doc.save();
  }
}
