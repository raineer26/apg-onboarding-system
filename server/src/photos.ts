import multer from 'multer';
import { PDFDocument } from 'pdf-lib';
import { MAX_PHOTO_PAGES, MAX_UPLOAD_BYTES } from '@apg/shared';
import { badRequest } from './http.ts';
import { detectMimeType } from './storage.ts';

/** Up to this many photos (pages) in one go (shared, so the intern page can say so before anything is sent). */
export { MAX_PHOTO_PAGES };

/** Photos for one document, held in memory until they are turned into a PDF. */
export const photoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: MAX_PHOTO_PAGES, fields: 5, fieldSize: 1024 },
});

const A4 = { width: 595.28, height: 841.89 };
const MARGIN = 18;

/**
 * Joins photos of a paper document into one PDF: one page per photo, upright or sideways to suit the photo, scaled to
 * fit A4 with a small margin. Only JPEG and PNG pictures are accepted (checked by their content, not their name).
 */
export async function photosToPdf(files: { buffer: Buffer; originalname: string }[], title: string): Promise<Buffer> {
  if (!files.length) throw badRequest('Take at least one photo.');
  if (files.length > MAX_PHOTO_PAGES) throw badRequest(`Send up to ${MAX_PHOTO_PAGES} pages at a time.`);
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setCreator('APG Internship Onboarding and Records System');
  for (const file of files) {
    const type = detectMimeType(file.buffer, file.originalname);
    if (type !== 'image/jpeg' && type !== 'image/png') throw badRequest('Each page must be a photo (JPG or PNG).');
    const image = type === 'image/png' ? await doc.embedPng(file.buffer) : await doc.embedJpg(file.buffer);
    const landscape = image.width > image.height;
    const size = landscape ? { width: A4.height, height: A4.width } : A4;
    const page = doc.addPage([size.width, size.height]);
    const scale = Math.min((size.width - MARGIN * 2) / image.width, (size.height - MARGIN * 2) / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    page.drawImage(image, { x: (size.width - width) / 2, y: (size.height - height) / 2, width, height });
  }
  const pdf = Buffer.from(await doc.save());
  if (pdf.length > MAX_UPLOAD_BYTES) throw badRequest('The pages are too large together. Take fewer or smaller photos.');
  return pdf;
}
