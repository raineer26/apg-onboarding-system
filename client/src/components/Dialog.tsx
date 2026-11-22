import { X } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { errorMessage } from '../api.ts';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])';

interface DialogProps {
  title: string;
  description?: ReactNode;
  onClose: () => void;
  children?: ReactNode;
  footer?: ReactNode;
  size?: 'normal' | 'wide' | 'full';
  tone?: 'normal' | 'danger';
  /** Element to focus first; defaults to the first field or button inside the body. */
  initialFocus?: string;
  bodyClassName?: string;
}

/** Every pop-up: Escape closes it, Tab stays inside it, and focus returns to what opened it. */
export function Dialog({
  title,
  description,
  onClose,
  children,
  footer,
  size = 'normal',
  tone = 'normal',
  initialFocus,
  bodyClassName = 'dialog-body',
}: DialogProps) {
  const ref = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const node = ref.current!;
    const first =
      (initialFocus && node.querySelector<HTMLElement>(initialFocus)) ||
      bodyRef.current?.querySelector<HTMLElement>(FOCUSABLE) ||
      node.querySelector<HTMLElement>('.dialog-foot button, .dialog-foot a') ||
      node.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
      if (items.length === 0) return;
      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      if (event.shiftKey && document.activeElement === firstItem) {
        event.preventDefault();
        lastItem.focus();
      } else if (!event.shiftKey && document.activeElement === lastItem) {
        event.preventDefault();
        firstItem.focus();
      }
    };
    node.addEventListener('keydown', onKey);
    return () => {
      node.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
      if (opener && document.contains(opener)) opener.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const classes = ['dialog', size === 'wide' ? 'is-wide' : '', size === 'full' ? 'is-full' : '', tone === 'danger' ? 'is-danger' : '']
    .filter(Boolean)
    .join(' ');

  return createPortal(
    <div
      className="dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div ref={ref} className={classes} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="dialog-head">
          <div>
            <h2 id={titleId}>{title}</h2>
            {description ? <p>{description}</p> : null}
          </div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <X />
          </button>
        </div>
        <div ref={bodyRef} className={bodyClassName}>
          {children}
        </div>
        {footer ? <div className="dialog-foot">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

interface ConfirmProps {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  tone?: 'normal' | 'danger';
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
}

/** A confirmation whose button names its action. Destructive ones are coral. */
export function ConfirmDialog({ title, message, confirmLabel, tone = 'danger', onConfirm, onClose }: ConfirmProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      title={title}
      tone={tone}
      onClose={busy ? () => {} : onClose}
      initialFocus=".dialog-foot .btn-outline"
      footer={
        <>
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className={`btn ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await onConfirm();
                onClose();
              } catch (err) {
                setError(errorMessage(err));
                setBusy(false);
              }
            }}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </>
      }
    >
      <div className="dialog-message">{message}</div>
      {error ? (
        <p className="field-error" role="alert" style={{ marginTop: 10 }}>
          {error}
        </p>
      ) : null}
    </Dialog>
  );
}
