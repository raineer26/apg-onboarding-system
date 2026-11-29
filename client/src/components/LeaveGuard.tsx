import { type ReactNode, useEffect, useState } from 'react';
import { useRouter } from '../router.tsx';
import { ConfirmDialog, useUnsavedWarning } from './Dialog.tsx';

/**
 * For a page with a form saved by a button (Settings): while it has unsaved changes, leaving it asks first. Links and
 * Back inside the system show "Leave without saving?"; closing or reloading the tab gets the browser's own warning.
 * Render what it returns somewhere on the page.
 */
export function useLeaveGuard(dirty: boolean): ReactNode {
  const { guard } = useRouter();
  const [proceed, setProceed] = useState<(() => void) | null>(null);
  useUnsavedWarning(dirty);
  useEffect(() => (dirty ? guard((go) => setProceed(() => go)) : undefined), [dirty, guard]);
  if (!proceed) return null;
  return (
    <ConfirmDialog
      title="Leave without saving?"
      message={<p style={{ color: 'var(--muted)' }}>You changed something on this page without saving it. If you leave now, the changes will be lost.</p>}
      confirmLabel="Leave without saving"
      cancelLabel="Keep editing"
      onConfirm={() => proceed()}
      onClose={() => setProceed(null)}
    />
  );
}
