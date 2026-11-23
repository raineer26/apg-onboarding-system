import { ArrowLeft } from 'lucide-react';
import { historyDepth, useRouter } from '../router.tsx';

/**
 * "← Back" at the top of a page. Goes back to the exact page you came from (with its search and filters) when you
 * came from inside the system; otherwise opens `fallback`, e.g. the intern list.
 */
export function BackLink({ fallback, label }: { fallback: string; label: string }) {
  const { navigate } = useRouter();
  return (
    <a
      href={fallback}
      className="back-link"
      onClick={(event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (historyDepth() > 0) window.history.back();
        else navigate(fallback);
      }}
    >
      <ArrowLeft aria-hidden />
      {label}
    </a>
  );
}
