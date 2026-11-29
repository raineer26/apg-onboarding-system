import { ChevronLeft, ChevronRight, Download } from 'lucide-react';
import { useEffect } from 'react';
import { Dialog } from './Dialog.tsx';
import { type QrCard, QrCode, downloadQrPng } from './QrCode.tsx';

/**
 * One intern's QR code shown big, for them to scan straight off the screen at HR's desk. With several (a batch),
 * Previous / Next (or the arrow keys) go to the next person in line.
 */
export function QrBigView({ cards, index, onIndex, onClose }: { cards: QrCard[]; index: number; onIndex: (index: number) => void; onClose: () => void }) {
  const card = cards[index];
  const several = cards.length > 1;
  useEffect(() => {
    if (!several) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight' && index < cards.length - 1) onIndex(index + 1);
      if (event.key === 'ArrowLeft' && index > 0) onIndex(index - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [several, index, cards.length, onIndex]);
  if (!card) return null;
  return (
    <Dialog
      title={card.title}
      description={card.note}
      onClose={onClose}
      footer={
        <>
          {several ? (
            <span className="foot-start qr-big-nav">
              <button type="button" className="btn btn-outline btn-small" onClick={() => onIndex(index - 1)} disabled={index === 0} aria-label="Previous intern">
                <ChevronLeft aria-hidden />
              </button>
              <span className="tabular" aria-live="polite">
                {index + 1} of {cards.length}
              </span>
              <button type="button" className="btn btn-outline btn-small" onClick={() => onIndex(index + 1)} disabled={index === cards.length - 1} aria-label="Next intern">
                <ChevronRight aria-hidden />
              </button>
            </span>
          ) : null}
          <button type="button" className="btn btn-outline" onClick={() => downloadQrPng(card.text, `${card.title} · APG requirements`, `QR - ${card.title}.png`)}>
            <Download aria-hidden />
            Save image
          </button>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="qr-big">
        <QrCode text={card.text} label={`QR code for ${card.title}'s intern link`} size={300} />
        <p>Scan with the phone camera to open the page.</p>
      </div>
    </Dialog>
  );
}
