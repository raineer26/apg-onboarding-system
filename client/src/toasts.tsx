import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import { type ReactNode, createContext, useCallback, useContext, useRef, useState } from 'react';

type Tone = 'success' | 'info' | 'error';

export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
}

interface Toast {
  id: number;
  tone: Tone;
  text: string;
  action?: ToastAction;
}

type PushToast = (text: string, tone?: Tone, options?: { action?: ToastAction }) => void;

const ToastContext = createContext<PushToast>(() => {});

/**
 * Short notes for routine results. They hide by themselves after a few seconds; at most three stack. A note with an
 * action (such as Undo) stays 20 seconds, long enough to reach it with the keyboard, and any note stays while the
 * pointer is over it or keyboard focus is inside it.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, number>());

  const dismiss = useCallback((id: number) => {
    window.clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setToasts((list) => list.filter((toast) => toast.id !== id));
  }, []);

  const schedule = useCallback(
    (id: number, ms: number) => {
      window.clearTimeout(timers.current.get(id));
      timers.current.set(id, window.setTimeout(() => dismiss(id), ms));
    },
    [dismiss],
  );

  const durationOf = (toast: Pick<Toast, 'tone' | 'action'>) => (toast.action ? 20_000 : toast.tone === 'error' ? 8000 : 4000);
  const hold = (id: number) => window.clearTimeout(timers.current.get(id));
  const release = (toast: Toast) => schedule(toast.id, toast.action ? 8000 : 4000);

  const push = useCallback<PushToast>(
    (text, tone = 'success', options) => {
      const id = nextId.current++;
      const toast: Toast = { id, tone, text, action: options?.action };
      setToasts((list) => [...list.slice(-2), toast]);
      schedule(id, durationOf(toast));
    },
    [schedule],
  );

  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toast-region" role="status" aria-live="polite">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`toast is-${toast.tone}`}
            onPointerEnter={() => hold(toast.id)}
            onPointerLeave={(event) => !event.currentTarget.contains(document.activeElement) && release(toast)}
            onFocus={() => hold(toast.id)}
            onBlur={(event) => !event.currentTarget.contains(event.relatedTarget as Node | null) && release(toast)}
          >
            {toast.tone === 'success' ? <CircleCheck /> : toast.tone === 'error' ? <CircleAlert /> : <Info />}
            <span>{toast.text}</span>
            {toast.action ? (
              <button
                type="button"
                className="toast-action"
                onClick={() => {
                  dismiss(toast.id);
                  void toast.action!.onClick();
                }}
              >
                {toast.action.label}
              </button>
            ) : null}
            <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => dismiss(toast.id)}>
              <X />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
