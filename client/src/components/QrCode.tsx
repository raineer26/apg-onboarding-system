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

/** The same QR code as a PNG file, with a caption under it, for printing or sending. */
export function downloadQrPng(text: string, caption: string, fileName: string): void {
  const matrix = makeMatrix(text);
  const scale = 12;
  const total = matrix.size + QUIET * 2;
  const captionHeight = 64;
  const canvas = document.createElement('canvas');
  canvas.width = total * scale;
  canvas.height = total * scale + captionHeight;
  const context = canvas.getContext('2d');
  if (!context) return;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#000';
  for (let row = 0; row < matrix.size; row += 1) {
    for (let col = 0; col < matrix.size; col += 1) {
      if (matrix.dark(row, col)) context.fillRect((col + QUIET) * scale, (row + QUIET) * scale, scale, scale);
    }
  }
  context.font = '600 22px Poppins, "Segoe UI", sans-serif';
  context.textAlign = 'center';
  context.fillText(caption, canvas.width / 2, total * scale + 36, canvas.width - 24);
  const link = document.createElement('a');
  link.href = canvas.toDataURL('image/png');
  link.download = fileName;
  link.click();
}
