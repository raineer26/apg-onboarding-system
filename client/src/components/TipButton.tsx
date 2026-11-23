import type { ButtonHTMLAttributes, ReactNode } from 'react';

/**
 * An icon-only button whose label shows as a tooltip on hover or keyboard focus (and is read out by screen readers),
 * so a row can show one icon instead of a line of text.
 */
export function TipButton({
  tip,
  children,
  className = '',
  align = 'center',
  ...props
}: { tip: string; children: ReactNode; align?: 'center' | 'start' | 'end' } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>) {
  return (
    <button type="button" className={`icon-btn has-tip ${className}`} aria-label={tip} {...props}>
      {children}
      <span className={`tip is-${align}`} aria-hidden>
        {tip}
      </span>
    </button>
  );
}
