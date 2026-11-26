import type { InternSummary } from '@apg/shared';

/**
 * The quiet line under an intern's name in a list: employee ID and role. The school is on the intern's own record
 * (and the list can still be filtered or grouped by it), so it is not repeated here.
 */
export function InternMeta({ intern }: { intern: Pick<InternSummary, 'employeeId' | 'department'> }) {
  return (
    <span className="cell-sub intern-meta">
      {intern.employeeId ? <span className="employee-id tabular">{intern.employeeId}</span> : null}
      {intern.department ? (
        <span className="intern-role" title={intern.department}>
          {intern.department}
        </span>
      ) : null}
      {!intern.employeeId && !intern.department ? <span className="intern-school">Details not filled in yet</span> : null}
    </span>
  );
}
