import { Check, Pencil } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';

interface Props {
  /** Given to the pencil button while locked and to the text box while editing, so a label or a click can reach it. */
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Shown in place of the value when it is empty. */
  emptyText: string;
  placeholder?: string;
  hint?: ReactNode;
  /** Tidies the value when editing is finished, e.g. "apg 2026 108" to "APG-2026-108". */
  normalize?: (value: string) => string;
  invalid?: boolean;
  className?: string;
}

/**
 * A value that rarely changes (like an employee ID): shown as plain text with a pencil button. Pressing the pencil opens
 * a text box; Enter or Done keeps the change, Esc puts the old value back.
 */
export function LockedField({ id, label, value, onChange, emptyText, placeholder, hint, normalize, invalid, className = '' }: Props) {
  const [editing, setEditing] = useState(false);
  const before = useRef(value);
  const inputRef = useRef<HTMLInputElement>(null);
  const pencilRef = useRef<HTMLButtonElement>(null);
  const hintId = `${id}-hint`;

  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  // A field with a problem opens for editing so the person can fix it.
  useEffect(() => {
    if (invalid) setEditing(true);
  }, [invalid]);

  const finish = (keep: boolean) => {
    if (!keep) onChange(before.current);
    else if (normalize) onChange(normalize(value));
    setEditing(false);
    requestAnimationFrame(() => pencilRef.current?.focus());
  };

  return (
    <div className={`field locked-field${editing ? ' is-editing' : ''} ${className}`}>
      <label htmlFor={id}>{label}</label>
      {editing ? (
        <div className="locked-edit">
          <input
            id={id}
            ref={inputRef}
            className="input tabular"
            value={value}
            placeholder={placeholder}
            spellCheck={false}
            aria-invalid={invalid}
            aria-describedby={hint ? hintId : undefined}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                finish(true);
              } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                finish(false);
              }
            }}
          />
          <button type="button" className="btn btn-outline btn-small" onClick={() => finish(true)}>
            <Check aria-hidden />
            Done
          </button>
        </div>
      ) : (
        <div className="locked-view">
          <span className={`locked-value tabular${value ? '' : ' is-empty'}`}>{value || emptyText}</span>
          <button
            type="button"
            id={id}
            ref={pencilRef}
            className="icon-btn"
            aria-label={`Change the ${label.toLowerCase()}`}
            title="Change"
            aria-describedby={hint ? hintId : undefined}
            onClick={() => {
              before.current = value;
              setEditing(true);
            }}
          >
            <Pencil aria-hidden />
          </button>
        </div>
      )}
      {hint ? (
        <span className="field-hint" id={hintId}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}
