import { Award, CircleHelp, ClipboardCheck, Compass, Link2, ListOrdered, type LucideIcon, Star, Timer, UserPlus } from 'lucide-react';
import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from '../router.tsx';
import { Dialog } from './Dialog.tsx';
import { Tour, type TourDef } from './Tour.tsx';

const GUIDE_KEY = 'apg:guide-dismissed';

export interface GuideStep {
  icon: LucideIcon;
  title: string;
  text: string;
}

/** APG Onboard's six steps, from a new intern to their certificate. */
const ONBOARD_STEPS: GuideStep[] = [
  {
    icon: UserPlus,
    title: 'Add the intern',
    text: 'Press "Add intern" on the Interns page. Only the name is needed to start.',
  },
  {
    icon: Link2,
    title: 'Send their link',
    text: 'In the intern\'s record, press "Intern link". Copy the ready-made message, or show the QR code. The intern fills in their details and uploads scanned copies from their phone.',
  },
  {
    icon: ClipboardCheck,
    title: 'Tick copies as they come in',
    text: 'On the Requirements tab, tick "Scanned copy" when the file is in and "Physical copy" when the signed original is filed in the HR cabinet. The eye shows the stored file.',
  },
  {
    icon: Timer,
    title: 'Keep the hours up to date',
    text: 'On the OJT details tab, press "Update hours" to record the hours rendered so far.',
  },
  {
    icon: Star,
    title: 'Check the Google reviews',
    text: 'Near the end of their hours, the intern sends a link and a screenshot of each Google review through their link. On the OJT details tab, open each review and press "Verified".',
  },
  {
    icon: Award,
    title: 'Make the certificate',
    text: 'When the hours are done and the reviews are checked, open the Documents tab and press "Open in Certify". Check the text, then press "Issue certificate": it comes back to the Documents tab by itself.',
  },
];

function GuideSteps({ steps }: { steps: GuideStep[] }) {
  return (
    <ol className="guide-steps">
      {steps.map((step, index) => (
        <li key={step.title}>
          <span className="guide-step-icon" aria-hidden>
            <step.icon />
          </span>
          <span>
            <strong>
              {index + 1}. {step.title}
            </strong>
            <span>{step.text}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Whether to offer a newcomer the tour: until they start it, open Help, or press "Not now" in this browser. */
function hintWanted(key: string): boolean {
  try {
    // Earlier versions saved "open", "collapsed" or "1" for the guide card on the Interns page; those still get the hint.
    const saved = localStorage.getItem(key);
    return saved !== 'seen' && saved !== 'hidden';
  } catch {
    return false; // Storage blocked: better no hint than one on every page.
  }
}

/**
 * Help in the header (the ?). Where the page has a tour, it opens a small menu: "Take the tour of this page" or "How it
 * works" (the steps in a dialog). Someone new sees a "New here?" bubble pointing at it on the app's first page (not on
 * phones), offering the tour, until they start it, open Help or press "Not now".
 */
export function HelpButton({
  steps = ONBOARD_STEPS,
  description = 'Five steps from a new intern to their certificate.',
  newcomerHint = true,
  tourFor,
  storageKey = GUIDE_KEY,
  appName = 'APG Onboard',
}: {
  steps?: GuideStep[];
  description?: string;
  newcomerHint?: boolean;
  /** The tour for the page at this address, if it has one. */
  tourFor?: (path: string) => TourDef | null;
  /** Where this browser remembers that the newcomer bubble was answered. */
  storageKey?: string;
  appName?: string;
}) {
  const { path } = useRouter();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [tour, setTour] = useState<TourDef | null>(null);
  const [hintState, setHint] = useState(() => hintWanted(storageKey));
  const anchorRef = useRef<HTMLSpanElement>(null);
  const pageTour = tourFor?.(path) ?? null;
  const hint = newcomerHint && hintState && path === '/' && !tour && !menu;

  const dismiss = () => {
    setHint(false);
    try {
      localStorage.setItem(storageKey, 'seen');
    } catch {
      // Storage blocked: the hint is gone for this visit.
    }
  };
  const startTour = () => {
    dismiss();
    setMenu(false);
    setOpen(false);
    if (pageTour) setTour(pageTour);
  };
  const showSteps = () => {
    dismiss();
    setMenu(false);
    setOpen(true);
  };
  const closeTour = useCallback(() => setTour(null), []);

  // The menu closes with Escape or a click anywhere else.
  useEffect(() => {
    if (!menu) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(false);
    };
    const onDown = (event: MouseEvent) => {
      if (!anchorRef.current?.contains(event.target as Node)) setMenu(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [menu]);

  return (
    <span className="help-anchor" ref={anchorRef}>
      <button
        type="button"
        className="header-icon header-help"
        onClick={() => (pageTour ? setMenu(!menu) : showSteps())}
        aria-label={pageTour ? 'Help: tour of this page, or how it works' : 'Help: how it works'}
        title={pageTour ? 'Help: tour of this page, or how it works' : 'Help: how it works'}
        aria-haspopup={pageTour ? 'menu' : undefined}
        aria-expanded={pageTour ? menu : undefined}
        aria-describedby={hint ? 'help-hint' : undefined}
      >
        <CircleHelp aria-hidden />
      </button>
      {menu && pageTour ? (
        <div
          className="more-menu-list help-menu"
          role="menu"
          aria-label="Help"
          style={{ '--pop-top': `${Math.round((anchorRef.current?.getBoundingClientRect().bottom ?? 58) + 6)}px` } as CSSProperties}
        >
          <button type="button" role="menuitem" className="more-menu-item" onClick={startTour}>
            <Compass aria-hidden />
            <span>
              Take the tour of this page
              <span className="more-menu-hint">A few short steps; skip whenever you like</span>
            </span>
          </button>
          <button type="button" role="menuitem" className="more-menu-item" onClick={showSteps}>
            <ListOrdered aria-hidden />
            <span>
              How it works
              <span className="more-menu-hint">{description}</span>
            </span>
          </button>
        </div>
      ) : null}
      {hint && pageTour ? (
        <span className="help-hint" id="help-hint" role="note">
          <span>
            <strong>New here?</strong> A one-minute tour shows what each part of {appName} is for.
          </span>
          <span className="help-hint-actions">
            <button type="button" className="btn btn-text btn-small" onClick={dismiss}>
              Not now
            </button>
            <button type="button" className="btn btn-primary btn-small" onClick={startTour}>
              Start the tour
            </button>
          </span>
        </span>
      ) : null}
      {open ? (
        <Dialog
          title="How it works"
          description={description}
          onClose={() => setOpen(false)}
          footer={
            <>
              {pageTour ? (
                <button type="button" className="btn btn-outline" onClick={startTour}>
                  <Compass aria-hidden />
                  Take the tour of this page
                </button>
              ) : null}
              <button type="button" className="btn btn-primary" onClick={() => setOpen(false)}>
                Close
              </button>
            </>
          }
        >
          <GuideSteps steps={steps} />
          <p className="field-hint" style={{ marginTop: 14 }}>
            Look for the <CircleHelp className="inline-icon" aria-label="question mark" /> marks around the system for short
            explanations.
          </p>
        </Dialog>
      ) : null}
      {tour ? <Tour tour={tour} onClose={closeTour} /> : null}
    </span>
  );
}
