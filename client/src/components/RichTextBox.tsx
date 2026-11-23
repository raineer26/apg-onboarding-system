import { type FocusEvent, useLayoutEffect, useRef } from 'react';

/**
 * A text box that shows bold words as bold (no **markers**). The value is still plain text with **bold** markers and
 * line breaks, the format the certificate uses. Only bold is supported; pasted text comes in plain.
 */

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** "a **b** c" → "a <b>b</b> c", with line breaks as <br>. */
function toHtml(value: string): string {
  return value
    .split('**')
    .map((part, index) => {
      const html = escapeHtml(part).replace(/\n/g, '<br>');
      return index % 2 === 1 && part ? `<b>${html}</b>` : html;
    })
    .join('');
}

interface Run {
  text: string;
  bold: boolean;
}

function isBoldWeight(weight: string): boolean {
  return weight === 'bold' || weight === 'bolder' || Number(weight) >= 600;
}

/** Reads the box back into text with **markers**. */
function fromDom(root: HTMLElement, multiline: boolean): string {
  const runs: Run[] = [];
  const push = (text: string, bold: boolean) => {
    if (!text) return;
    const last = runs[runs.length - 1];
    if (last && last.bold === bold) last.text += text;
    else runs.push({ text, bold });
  };
  const walk = (node: Node, bold: boolean, first: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      push((node.textContent ?? '').replace(/ /g, ' '), bold);
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.tagName === 'BR') {
      push('\n', false);
      return;
    }
    let isBold = bold;
    if (node.tagName === 'B' || node.tagName === 'STRONG') isBold = true;
    if (node.style.fontWeight) isBold = isBoldWeight(node.style.fontWeight);
    // Browsers wrap new lines in <div>; each one after the first starts on a new line.
    const block = node.tagName === 'DIV' || node.tagName === 'P';
    if (block && !first) push('\n', false);
    node.childNodes.forEach((child, index) => walk(child, isBold, index === 0));
  };
  root.childNodes.forEach((child, index) => walk(child, false, index === 0));
  let text = runs
    .map((run) => {
      if (!run.bold || !run.text.trim()) return run.text;
      // Keep spaces outside the markers: "a **b** c", not "a** b **c".
      const lead = run.text.match(/^\s*/)![0];
      const trail = run.text.match(/\s*$/)![0];
      return `${lead}**${run.text.trim()}**${trail}`;
    })
    .join('');
  text = text.replace(/\n$/, '');
  return multiline ? text : text.replace(/\n/g, ' ');
}

export function RichTextBox({
  id,
  value,
  onChange,
  onFocus,
  multiline,
  label,
  invalid,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onFocus?: (event: FocusEvent<HTMLDivElement>) => void;
  multiline: boolean;
  label: string;
  invalid?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const shown = useRef<string | null>(null);

  // Draw the value unless it is what the box already holds (so typing never moves the cursor).
  useLayoutEffect(() => {
    if (!ref.current || value === shown.current) return;
    ref.current.innerHTML = toHtml(value);
    shown.current = value;
  }, [value]);

  const emit = () => {
    if (!ref.current) return;
    const next = fromDom(ref.current, multiline);
    shown.current = next;
    onChange(next);
  };

  return (
    <div
      id={id}
      ref={ref}
      className={`rich-box ${multiline ? 'textarea is-multiline' : 'input'}`}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-multiline={multiline}
      aria-label={label}
      aria-invalid={invalid || undefined}
      spellCheck
      onFocus={onFocus}
      onInput={emit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          if (multiline) document.execCommand('insertLineBreak');
        }
      }}
      onPaste={(event) => {
        event.preventDefault();
        const text = event.clipboardData.getData('text/plain');
        document.execCommand('insertText', false, multiline ? text : text.replace(/\s*\n\s*/g, ' '));
      }}
      onDrop={(event) => event.preventDefault()}
    />
  );
}

/** Bolds (or un-bolds) the selected words in a RichTextBox. Call from a button that keeps the selection. */
export function boldSelection(id: string): void {
  const element = document.getElementById(id);
  const selection = window.getSelection();
  if (!element || !selection || selection.isCollapsed || !element.contains(selection.anchorNode)) {
    element?.focus();
    return;
  }
  document.execCommand('bold');
}
