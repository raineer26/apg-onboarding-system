import QRCode from 'qrcode';
import { useMemo } from 'react';

interface Matrix {
  size: number;
  dark: (row: number, col: number) => boolean;
}

function makeMatrix(text: string): Matrix {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
  return { size: modules.size, dark: (row, col) => Boolean(modules.get(row, col)) };
}

const QUIET = 2;

/** A QR code drawn as SVG squares (black on white, so phone cameras read it on any screen). */
export function QrCode({ text, label, size = 168 }: { text: string; label: string; size?: number }) {
  const matrix = useMemo(() => makeMatrix(text), [text]);
  const total = matrix.size + QUIET * 2;
  const path = useMemo(() => {
    let d = '';
    for (let row = 0; row < matrix.size; row += 1) {
      for (let col = 0; col < matrix.size; col += 1) {
        if (matrix.dark(row, col)) d += `M${col + QUIET} ${row + QUIET}h1v1h-1z`;
      }
    }
    return d;
  }, [matrix]);
  return (
    <svg className="qr-code" width={size} height={size} viewBox={`0 0 ${total} ${total}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={total} height={total} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

/** One QR code for a picture: what it opens, the name above it and a short line under it. */
export interface QrCard {
  text: string;
  title: string;
  note: string;
}

/** Draws a QR code `width` pixels wide (quiet border included) with its top left at x, y. */
function drawQr(context: CanvasRenderingContext2D, text: string, x: number, y: number, width: number): void {
  const matrix = makeMatrix(text);
  const total = matrix.size + QUIET * 2;
  const scale = Math.max(1, Math.floor(width / total));
  const offset = Math.floor((width - scale * total) / 2);
  context.fillStyle = '#fff';
  context.fillRect(x, y, width, width);
  context.fillStyle = '#000';
  for (let row = 0; row < matrix.size; row += 1) {
    for (let col = 0; col < matrix.size; col += 1) {
      if (matrix.dark(row, col)) context.fillRect(x + offset + (col + QUIET) * scale, y + offset + (row + QUIET) * scale, scale, scale);
    }
  }
}

function save(canvas: HTMLCanvasElement, fileName: string): void {
  const link = document.createElement('a');
  link.href = canvas.toDataURL('image/png');
  link.download = fileName;
  link.click();
}

/** The same QR code as a PNG file, with a caption under it, for printing or sending. */
export function downloadQrPng(text: string, caption: string, fileName: string): void {
  const size = 480;
  const captionHeight = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size + captionHeight;
  const context = canvas.getContext('2d');
  if (!context) return;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  drawQr(context, text, 0, 0, size);
  context.fillStyle = '#000';
  context.font = '600 22px Poppins, "Segoe UI", sans-serif';
  context.textAlign = 'center';
  context.fillText(caption, canvas.width / 2, size + 36, canvas.width - 24);
  save(canvas, fileName);
}

/**
 * Every QR code of a batch in one picture, names above them, ready to show on a screen or print: four to a row, each
 * big enough for a phone camera.
 */
export function downloadQrSheet(cards: QrCard[], heading: string, fileName: string): void {
  if (!cards.length) return;
  const columns = Math.min(4, cards.length);
  const rows = Math.ceil(cards.length / columns);
  const cell = { width: 300, height: 380 };
  const qr = 236;
  const pad = 28;
  const headingHeight = 64;
  const canvas = document.createElement('canvas');
  canvas.width = pad * 2 + columns * cell.width;
  canvas.height = headingHeight + pad + rows * cell.height;
  const context = canvas.getContext('2d');
  if (!context) return;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#000';
  context.textAlign = 'center';
  context.font = '600 24px Poppins, "Segoe UI", sans-serif';
  context.fillText(heading, canvas.width / 2, 42, canvas.width - pad * 2);
  cards.forEach((card, index) => {
    const x = pad + (index % columns) * cell.width;
    const y = headingHeight + Math.floor(index / columns) * cell.height;
    const middle = x + cell.width / 2;
    context.strokeStyle = '#d6d6d6';
    context.setLineDash([6, 5]);
    context.strokeRect(x + 6, y + 6, cell.width - 12, cell.height - 12);
    context.setLineDash([]);
    context.fillStyle = '#000';
    context.font = '600 18px Poppins, "Segoe UI", sans-serif';
    context.fillText(card.title, middle, y + 40, cell.width - 32);
    drawQr(context, card.text, Math.round(middle - qr / 2), y + 56, qr);
    context.fillStyle = '#444';
    context.font = '400 13px Poppins, "Segoe UI", sans-serif';
    context.fillText(card.note, middle, y + 56 + qr + 30, cell.width - 32);
  });
  save(canvas, fileName);
}
