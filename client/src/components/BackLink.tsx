import { ChevronLeft } from 'lucide-react';
import { historyDepth, useRouter } from '../router.tsx';

/**
 * "← Back" at the top of a page. Goes back to the exact page you came from (with its search and filters) when you
 * came from inside the system; otherwise opens `fallback`, e.g. the intern list.
 */
export function BackLink({ fallback, label, direct = false }: { fallback: string; label: string; direct?: boolean }) {
  const { navigate, attempt } = useRouter();
  return (
    <a
      href={fallback}
      className="back-link"
      aria-label={label}
      title={label}
      onClick={(event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        // `direct`: go to `fallback` itself (Settings' "Back to …" names that page, wherever the history leads).
        // Through `attempt`, so a page with unsaved changes asks first.
        attempt(() => {
          if (!direct && historyDepth() > 0) window.history.back();
          else navigate(fallback);
        });
      }}
    >
      <ChevronLeft aria-hidden />
    </a>
  );
}
