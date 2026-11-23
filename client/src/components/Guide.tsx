import { Award, CircleHelp, ClipboardCheck, Link2, Timer, UserPlus, X } from 'lucide-react';
import { useState } from 'react';
import { Dialog } from './Dialog.tsx';

const GUIDE_KEY = 'apg:guide-dismissed';

const STEPS = [
  {
    icon: UserPlus,
    title: 'Add the intern',
    text: 'Press "Add intern" on the Interns page. Only the name is needed to start.',
  },
  {
    icon: Link2,
    title: 'Send their link',
    text: 'In the intern\'s record, press "Intern link". Copy the ready-made message, or show the QR code. The intern fills in their details and uploads scans from their phone.',
  },
  {
    icon: ClipboardCheck,
    title: 'Tick copies as they come in',
    text: 'On the Requirements tab, tick "Received" for each scanned copy and each signed paper you file in the cabinet.',
  },
  {
    icon: Timer,
    title: 'Keep the hours up to date',
    text: 'On the OJT hours tab, press "Update hours" to record the hours rendered so far.',
  },
  {
    icon: Award,
    title: 'Make the certificate',
    text: 'When the hours are done, open Documents & certificates and press "Open in editor". Check the text, then press "Issue certificate".',
  },
];

function GuideSteps() {
  return (
    <ol className="guide-steps">
      {STEPS.map((step, index) => (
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

type GuideState = 'open' | 'collapsed' | 'hidden';

function readState(): GuideState {
  try {
    const saved = localStorage.getItem(GUIDE_KEY);
    // "1" was the old "dismissed" value.
    return saved === 'hidden' ? 'hidden' : saved === 'collapsed' || saved === '1' ? 'collapsed' : 'open';
  } catch {
    return 'open';
  }
}

/**
 * The five steps, open on the first visit. "Got it" folds it to one line so the list stays in view; × hides it
 * (Help at the top still opens it).
 */
export function GuideCard() {
  const [state, setState] = useState<GuideState>(readState);
  const change = (next: GuideState) => {
    setState(next);
    try {
      localStorage.setItem(GUIDE_KEY, next);
    } catch {
      // Storage blocked: it shows again next visit.
    }
  };
  if (state === 'hidden') return null;
  if (state === 'collapsed') {
    return (
      <div className="guide-line">
        <CircleHelp aria-hidden />
        <span>New here? Five steps take an intern from day one to their certificate.</span>
        <button type="button" className="btn btn-text btn-small" onClick={() => change('open')}>
          Show the steps
        </button>
        <button type="button" className="icon-btn" onClick={() => change('hidden')} aria-label="Hide this line" title="Hide (Help at the top still has the steps)">
          <X aria-hidden />
        </button>
      </div>
    );
  }
  return (
    <section className="guide-card" aria-labelledby="guide-heading">
      <div className="guide-card-head">
        <div>
          <h2 id="guide-heading">How it works</h2>
          <p>Five steps from a new intern to their certificate. Open this again any time with Help at the top.</p>
        </div>
        <button type="button" className="icon-btn" onClick={() => change('collapsed')} aria-label="Fold the guide">
          <X aria-hidden />
        </button>
      </div>
      <GuideSteps />
      <div className="guide-card-foot">
        <button type="button" className="btn btn-outline btn-small" onClick={() => change('collapsed')}>
          Got it
        </button>
      </div>
    </section>
  );
}
/** Header button that opens the same guide in a dialog. */
export function HelpButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="header-help" onClick={() => setOpen(true)}>
        <CircleHelp aria-hidden />
        Help
      </button>
      {open ? (
        <Dialog
          title="How it works"
          description="Five steps from a new intern to their certificate."
          onClose={() => setOpen(false)}
          footer={
            <button type="button" className="btn btn-primary" onClick={() => setOpen(false)}>
              Close
            </button>
          }
        >
          <GuideSteps />
          <p className="field-hint" style={{ marginTop: 14 }}>
            Look for the <CircleHelp className="inline-icon" aria-label="question mark" /> marks around the system for short
            explanations.
          </p>
        </Dialog>
      ) : null}
    </>
  );
}
