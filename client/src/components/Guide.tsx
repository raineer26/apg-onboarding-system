import { Award, CircleHelp, ClipboardCheck, Link2, type LucideIcon, Timer, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { useRouter } from '../router.tsx';
import { Dialog } from './Dialog.tsx';

const GUIDE_KEY = 'apg:guide-dismissed';

export interface GuideStep {
  icon: LucideIcon;
  title: string;
  text: string;
}

/** APG Onboard's five steps, from a new intern to their certificate. */
const ONBOARD_STEPS: GuideStep[] = [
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
    text: 'When the hours are done, open the Documents tab and press "Open in Certify". Check the text, then press "Issue certificate": it comes back to the Documents tab by itself.',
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
 * Help in the header: opens the steps in a dialog. In Onboard, someone new sees a small "New here?" bubble pointing
 * at it, on the Interns page only (where it covers nothing) and not on phones, until they open the steps or press
 * "Got it".
 */
export function HelpButton({
  steps = ONBOARD_STEPS,
  description = 'Five steps from a new intern to their certificate.',
  newcomerHint = true,
}: {
  steps?: GuideStep[];
  description?: string;
  newcomerHint?: boolean;
}) {
  const { path } = useRouter();
  const [open, setOpen] = useState(false);
  const [hintState, setHint] = useState(hintWanted);
  const hint = newcomerHint && hintState && path === '/';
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
      <button
        type="button"
        className="header-icon header-help"
        onClick={showSteps}
        aria-label="Help: how it works"
        title="Help: how it works"
        aria-describedby={hint ? 'help-hint' : undefined}
      >
        <CircleHelp aria-hidden />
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
          description={description}
          onClose={() => setOpen(false)}
          footer={
            <button type="button" className="btn btn-primary" onClick={() => setOpen(false)}>
              Close
            </button>
          }
        >
          <GuideSteps steps={steps} />
          <p className="field-hint" style={{ marginTop: 14 }}>
            Look for the <CircleHelp className="inline-icon" aria-label="question mark" /> marks around the system for short
            explanations.
          </p>
        </Dialog>
      ) : null}
    </span>
  );
}
