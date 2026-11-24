import { GraduationCap } from 'lucide-react';
import type { InternSummary } from '@apg/shared';

/**
 * The quiet line under an intern's name in a list: employee ID, role and school (the school after a cap icon, cut
 * short with "…" if long). The same line on the Interns and Certificates pages.
 */
export function InternMeta({ intern }: { intern: Pick<InternSummary, 'employeeId' | 'department' | 'school' | 'course'> }) {
  return (
    <span className="cell-sub intern-meta">
      {intern.employeeId ? <span className="employee-id tabular">{intern.employeeId}</span> : null}
      {intern.department ? (
        <span className="intern-role" title={intern.department}>
          {intern.department}
        </span>
      ) : null}
      {intern.school ? (
        <span className="intern-school" title={[intern.school, intern.course].filter(Boolean).join(' · ')}>
          <GraduationCap aria-label="School" />
          <span>{intern.school}</span>
        </span>
      ) : null}
      {!intern.employeeId && !intern.department && !intern.school ? <span className="intern-school">Details not filled in yet</span> : null}
    </span>
  );
}
