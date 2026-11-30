/**
 * Downloading certificates: one PDF each (in a ZIP), all of them in one PDF for printing, or one picture each. Pictures
 * are drawn here in the browser from the very PDF that would be downloaded (the issued one where there is one), at print
 * quality (300 dpi), and named like the PDFs: "Certificate of Completion - Juan S. Dela Cruz.jpg".
 */
import { type CertificateSummary, certificateBundleName, todayIso } from '@apg/shared';
import { zipFiles } from './zipFiles.ts';

/** Print quality: 300 dots per inch (a PDF page is measured in points, 72 to an inch). */
const PICTURE_SCALE = 300 / 72;
const JPEG_QUALITY = 0.92;

/** Starts a download of a file the server makes (its name comes from the server). */
export function downloadFromServer(url: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = '';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The file name the server gave a download (Content-Disposition, preferring the UTF-8 form). */
function nameFrom(response: Response, fallback: string): string {
  const header = response.headers.get('Content-Disposition') ?? '';
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utf8) {
    try {
      return decodeURIComponent(utf8[1]);
    } catch {
      // fall through to the plain form
    }
  }
  return /filename="([^"]+)"/i.exec(header)?.[1] ?? fallback;
}

/**
 * Marks a JPG as 300 dpi (its JFIF header), so printing apps print it at the certificate's real size (A4) instead of
 * guessing 72 or 96 dpi. A JPG without that header is returned as it is.
 */
async function markDpi(blob: Blob, dpi: number): Promise<Blob> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  // SOI, then an APP0 "JFIF\0" segment: version (2 bytes), units (1), X density (2), Y density (2).
  const isJfif = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff && bytes[3] === 0xe0 && String.fromCharCode(...bytes.subarray(6, 11)) === 'JFIF\0';
  if (!isJfif) return blob;
  bytes[13] = 1; // dots per inch
  bytes[14] = dpi >> 8;
  bytes[15] = dpi & 0xff;
  bytes[16] = dpi >> 8;
  bytes[17] = dpi & 0xff;
  return new Blob([bytes], { type: 'image/jpeg' });
}

let pdfjsReady: Promise<typeof import('pdfjs-dist')> | null = null;

/** PDF.js, loaded the first time a picture is made (it is large, and most visits never need it). */
function loadPdfJs(): Promise<typeof import('pdfjs-dist')> {
  pdfjsReady ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([pdfjs, worker]) => {
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    return pdfjs;
  });
  return pdfjsReady;
}

/**
 * One certificate as a picture (a JPG at 300 dpi), named after the certificate and the person: the file it is
 * downloaded as from the list (the issued one where there is one), or with `current`, what the editor shows now (as its
 * Download PDF does).
 */
export async function certificatePicture(id: number, current = false): Promise<{ name: string; blob: Blob }> {
  const response = await fetch(current ? `/api/certificates/${id}/pdf?download=1` : `/api/certificates/${id}/file`, { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`Certificate ${id} could not be downloaded (${response.status}).`);
  const name = nameFrom(response, `Certificate ${id}.pdf`);
  const type = response.headers.get('Content-Type') ?? '';
  // An uploaded signed copy that is already a picture is kept as it is.
  if (type.startsWith('image/')) return { name, blob: await response.blob() };

  const pdfjs = await loadPdfJs();
  const document_ = await pdfjs.getDocument({ data: new Uint8Array(await response.arrayBuffer()), isEvalSupported: false }).promise;
  try {
    const page = await document_.getPage(1);
    const viewport = page.getViewport({ scale: PICTURE_SCALE });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser cannot draw pictures.');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: context, viewport }).promise;
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
    if (!blob) throw new Error('The picture could not be made.');
    canvas.width = 0; // let the browser free the big canvas right away
    return { name: name.replace(/\.pdf$/i, '') + '.jpg', blob: await markDpi(blob, 300) };
  } finally {
    void document_.destroy();
  }
}

/**
 * Pictures of the given certificates: one is saved as a JPG on its own; several go in one ZIP, named after what they
 * are ("Certificate of Completion - 4 pictures - 2026-11-30.zip").
 */
export async function downloadPictures(items: CertificateSummary[], onProgress?: (done: number, total: number) => void): Promise<void> {
  const files: { name: string; blob: Blob }[] = [];
  const used = new Set<string>();
  for (const item of items) {
    onProgress?.(files.length, items.length);
    const picture = await certificatePicture(item.id);
    let name = picture.name;
    for (let n = 2; used.has(name.toLowerCase()); n += 1) name = picture.name.replace(/(\.[a-z0-9]+)?$/i, ` (${n})$1`);
    used.add(name.toLowerCase());
    files.push({ name, blob: picture.blob });
  }
  onProgress?.(files.length, items.length);
  if (files.length === 1) return saveBlob(files[0].blob, files[0].name);
  saveBlob(await zipFiles(files), certificateBundleName(items, 'pictures', todayIso()));
}

/**
 * The editor's "Download as picture", as a JPG: the issued certificate when what is shown is what was issued, otherwise
 * what the editor shows now (a draft, named "... - draft.jpg", like its Download PDF).
 */
export async function downloadEditorPicture(id: number, showsIssued: boolean): Promise<void> {
  const picture = await certificatePicture(id, !showsIssued);
  saveBlob(picture.blob, picture.name);
}
