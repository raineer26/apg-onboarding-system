import { type InternSummary, dayList, formatWorkDays, suspensionDaysShort, suspensionState, suspensionText } from '@apg/shared';

/**
 * The quiet line under an intern's name in a list: employee ID, role and the days they can come in ("Mon–Fri"), and
 * a red "Suspended Tue" while a suspension runs. The school is on the intern's own record (and the list can still be
 * filtered or grouped by it), so it is not repeated here.
 */
export function InternMeta({ intern }: { intern: Pick<InternSummary, 'employeeId' | 'department' | 'workDays' | 'suspensions'> }) {
  const running = intern.suspensions.filter((item) => suspensionState(item) === 'active');
  const suspendedDays = dayList(running.flatMap((item) => item.days));
  return (
    <span className="cell-sub intern-meta">
      {intern.employeeId ? <span className="employee-id tabular">{intern.employeeId}</span> : null}
      {intern.department ? (
        <span className="intern-role" title={intern.department}>
          {intern.department}
        </span>
      ) : null}
      {!intern.employeeId && !intern.department ? <span className="intern-school">Details not filled in yet</span> : null}
      {intern.workDays.length ? (
        <span className="intern-days" title="The days they can come in">
          {formatWorkDays(intern.workDays)}
        </span>
      ) : null}
      {running.length ? (
        <span className="suspended-tag" title={running.map(suspensionText).join('; ')}>
          Suspended {suspensionDaysShort(suspendedDays)}
        </span>
      ) : null}
    </span>
  );
}
