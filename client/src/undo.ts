import type { InternRecord } from '@apg/shared';
import { api, errorMessage } from './api.ts';
import type { ToastAction, useToast } from './toasts.tsx';

export interface UndoResult {
  internId: number | null;
  certificateId: number | null;
  record: InternRecord | null;
}

/** The "Undo" button for a message after something was removed. Undefined when the server gave nothing to undo. */
export function undoAction(
  undoId: number | null | undefined,
  toast: ReturnType<typeof useToast>,
  onUndone: (result: UndoResult) => void,
): { action?: ToastAction } {
  if (!undoId) return {};
  return {
    action: {
      label: 'Undo',
      onClick: async () => {
        try {
          onUndone(await api<UndoResult>(`/undo/${undoId}`, { method: 'POST' }));
          toast('Put back.');
        } catch (error) {
          toast(errorMessage(error), 'error');
        }
      },
    },
  };
}
