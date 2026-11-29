import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './tour.css';

/** One stop on a tour: the element to light up (left out for a card in the middle), a title and one or two sentences. */
export interface TourStep {
  /** CSS selector of the element to highlight. The first visible match is used; a step whose element is missing is skipped. */
  target?: string;
  /** Only an element whose text starts with this (for buttons found by their words). */
  text?: string;
  title: string;
  body: string;
}

export interface TourDef {
  id: string;
  steps: TourStep[];
}

const GAP = 12;
const EDGE = 16;
const PAD = 6;

function findTarget(step: TourStep): HTMLElement | null {
  if (!step.target) return null;
  const found = [...document.querySelectorAll<HTMLElement>(step.target)].find(
    (element) => element.getClientRects().length > 0 && (!step.text || (element.textContent ?? '').trim().startsWith(step.text)),
  );
  return found ?? null;
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The part of the element that is on screen, padded a little. */
function visibleBox(element: HTMLElement): Box {
  const rect = element.getBoundingClientRect();
  const left = Math.max(rect.left - PAD, 4);
  const top = Math.max(rect.top - PAD, 4);
  const right = Math.min(rect.right + PAD, window.innerWidth - 4);
  const bottom = Math.min(rect.bottom + PAD, window.innerHeight - 4);
  return { left, top, width: Math.max(right - left, 0), height: Math.max(bottom - top, 0) };
}

/**
 * A step-by-step tour: the page dims, one thing at a time is lit, and a small card says what it is for, with Back,
 * Next and "Skip tour". Escape or "Skip tour" leaves it at any step; the arrow keys go back and forward. Clicks on the
 * page are held back while it runs, so nothing is pressed by accident.
 */
export function Tour({ tour, onClose }: { tour: TourDef; onClose: (finished: boolean) => void }) {
  // The steps whose element is on the page as the tour starts (no set bar on a single certificate, no cards on a
  // closed tab), so "2 of 6" counts only what will be shown.
  const [steps] = useState(() => tour.steps.filter((candidate) => !candidate.target || findTarget(candidate)));
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [box, setBox] = useState<Box | null>(null);
  const [cardPos, setCardPos] = useState<{ left: number; top: number } | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const targetRef = useRef<HTMLElement | null>(null);
  const step = steps[index] ?? { title: '', body: '' };
  const last = index >= steps.length - 1;

  const go = useCallback(
    (to: number) => {
      if (to < 0) return;
      if (to >= steps.length) return onClose(true);
      setDirection(to < index ? -1 : 1);
      setIndex(to);
    },
    [index, steps.length, onClose],
  );

  // Find this step's element (pages may still be loading, so look for a moment), bring it into view, and light it.
  useEffect(() => {
    let cancelled = false;
    targetRef.current = null;
    if (!step.target) {
      setBox(null);
      return;
    }
    setCardPos(null);
    const started = Date.now();
    const look = () => {
      if (cancelled) return;
      const element = findTarget(step);
      if (!element) {
        if (Date.now() - started < 600) return void window.setTimeout(look, 120);
        // Not on this page right now (for example a tab that is not open): go on past it.
        const next = index + direction;
        if (next >= 0 && next < steps.length) setIndex(next);
        else onClose(next >= steps.length);
        return;
      }
      targetRef.current = element;
      const rect = element.getBoundingClientRect();
      const fits = rect.height < window.innerHeight - 160;
      if (rect.top < 70 || rect.bottom > window.innerHeight - 40) element.scrollIntoView({ block: fits ? 'center' : 'start', behavior: 'smooth' });
      setBox(visibleBox(element));
    };
    look();
    return () => {
      cancelled = true;
    };
  }, [step, index, direction, steps.length, onClose]);

  // Keep the light on the element while the page scrolls or the window changes size.
  useEffect(() => {
    const update = () => {
      if (targetRef.current) setBox(visibleBox(targetRef.current));
    };
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, []);

  // Place the card under the element, or above it, or at the bottom of the screen when neither has room.
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const width = card.offsetWidth;
    const height = card.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (!box) {
      setCardPos({ left: (vw - width) / 2, top: Math.max((vh - height) / 2, EDGE) });
      return;
    }
    let top: number;
    if (box.top + box.height + GAP + height <= vh - EDGE) top = box.top + box.height + GAP;
    else if (box.top - GAP - height >= EDGE) top = box.top - GAP - height;
    else top = vh - height - EDGE;
    const left = Math.min(Math.max(box.left + box.width / 2 - width / 2, EDGE), vw - width - EDGE);
    setCardPos({ left, top });
  }, [box, index]);

  useEffect(() => {
    nextRef.current?.focus({ preventScroll: true });
  }, [index]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose(false);
      else if (event.key === 'ArrowRight') go(index + 1);
      else if (event.key === 'ArrowLeft') go(index - 1);
      else if (event.key === 'Tab') {
        // The page behind is dimmed and blocked, so Tab goes round the card's own buttons only.
        const buttons = Array.from(cardRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]') ?? []);
        if (!buttons.length) return;
        const at = buttons.indexOf(document.activeElement as HTMLElement);
        const next = event.shiftKey ? (at <= 0 ? buttons.length - 1 : at - 1) : at === buttons.length - 1 || at === -1 ? 0 : at + 1;
        event.preventDefault();
        buttons[next].focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [go, index, onClose]);

  const waiting = Boolean(step.target) && !box;
  return createPortal(
    <>
      <div className="tour-block" aria-hidden onMouseDown={(event) => event.preventDefault()} />
      <div
        className={`tour-spot${box ? '' : ' is-center'}`}
        style={box ? { left: box.left, top: box.top, width: box.width, height: box.height } : undefined}
        aria-hidden
      />
      <div
        ref={cardRef}
        className="tour-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-body"
        style={cardPos && !waiting ? { left: cardPos.left, top: cardPos.top } : { left: -9999, top: 0, visibility: 'hidden' }}
      >
        <div className="tour-progress" aria-hidden>
          <span style={{ width: `${((index + 1) / steps.length) * 100}%` }} />
        </div>
        <p className="tour-count">
          {index + 1} of {steps.length}
        </p>
        <h2 id="tour-title" className="tour-title">
          {step.title}
        </h2>
        <p id="tour-body" className="tour-body">
          {step.body}
        </p>
        <div className="tour-actions">
          {last ? null : (
            <button type="button" className="btn btn-text btn-small tour-skip" onClick={() => onClose(false)}>
              Skip tour
            </button>
          )}
          {index > 0 ? (
            <button type="button" className="btn btn-outline btn-small" onClick={() => go(index - 1)}>
              Back
            </button>
          ) : null}
          <button ref={nextRef} type="button" className="btn btn-primary btn-small" onClick={() => go(index + 1)}>
            {last ? 'Done' : index === 0 && !step.target ? 'Start' : 'Next'}
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}
