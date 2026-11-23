import { Award, CircleHelp, ClipboardCheck, Link2, Timer, UserPlus } from 'lucide-react';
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
    text: 'On the Requirements tab, tick the box for each scanned copy and each signed paper you file in the cabinet. The eye shows the stored file.',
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

/** Whether to point a newcomer at Help: until they press Help, "Show the steps" or "Got it" in this browser. */
function hintWanted(): boolean {
  try {
    // Earlier versions saved "open", "collapsed" or "1" for the guide card on the Interns page; those still get the hint.
    const saved = localStorage.getItem(GUIDE_KEY);
    return saved !== 'seen' && saved !== 'hidden';
  } catch {
    return false; // Storage blocked: better no hint than one on every page.
  }
}

/**
 * Help in the header: opens the five steps in a dialog. For someone new, a small "New here?" bubble points at it
 * until they open the steps or press "Got it".
 */
export function HelpButton() {
  const [open, setOpen] = useState(false);
  const [hint, setHint] = useState(hintWanted);
  const dismiss = () => {
    setHint(false);
    try {
      localStorage.setItem(GUIDE_KEY, 'seen');
    } catch {
      // Storage blocked: the hint is gone for this visit.
    }
  };
  const showSteps = () => {
    dismiss();
    setOpen(true);
  };
  return (
    <span className="help-anchor">
      <button type="button" className="header-help" onClick={showSteps} aria-describedby={hint ? 'help-hint' : undefined}>
        <CircleHelp aria-hidden />
        Help
      </button>
      {hint ? (
        <span className="help-hint" id="help-hint" role="note">
          <span>
            <strong>New here?</strong> Five steps take an intern from day one to their certificate.
          </span>
          <span className="help-hint-actions">
            <button type="button" className="btn btn-text btn-small" onClick={dismiss}>
              Got it
            </button>
            <button type="button" className="btn btn-primary btn-small" onClick={showSteps}>
              Show the steps
            </button>
          </span>
        </span>
      ) : null}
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
    </span>
  );
}
