import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type InputHTMLAttributes } from 'react';

const GROUP_SPACE = ' ';
const SPACE_PATTERN = /[\s\u00a0\u202f]/g;

function isSpace(char: string) {
  return /[\s\u00a0\u202f]/.test(char);
}

export function formatMoneyInput(raw: string): string {
  const cleaned = raw.replace(SPACE_PATTERN, '');
  if (!cleaned) return '';
  const negative = /^[-−]/.test(cleaned);
  const body = negative ? cleaned.slice(1) : cleaned;
  const separator = body.search(/[.,]/);
  const wholeRaw = separator < 0 ? body : body.slice(0, separator);
  let whole = wholeRaw.replace(/\D/g, '');
  if (whole.length > 1) whole = whole.replace(/^0+(?=\d)/, '');
  const hasSeparator = separator >= 0;
  if (!whole && !hasSeparator) return negative ? '-' : '';
  if (hasSeparator) whole ||= '0';
  const fraction = hasSeparator
    ? body
        .slice(separator + 1)
        .replace(/\D/g, '')
        .slice(0, 2)
    : '';
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, GROUP_SPACE);
  return (negative ? '-' : '') + grouped + (hasSeparator ? ',' + fraction : '');
}

export function normalizeMoneyInput(text: string): string {
  return text.replace(SPACE_PATTERN, '').replace(/^−/, '-');
}

function significantBefore(text: string, caret: number) {
  let count = 0;
  for (let i = 0; i < Math.min(caret, text.length); i++) if (!isSpace(text[i]!)) count++;
  return count;
}

export function moneyCaretPosition(raw: string, caret: number, formatted: string): number {
  const target = significantBefore(raw, caret);
  if (target === 0) return 0;
  let seen = 0;
  for (let i = 0; i < formatted.length; i++) {
    if (isSpace(formatted[i]!)) continue;
    seen++;
    if (seen === target) return i + 1;
  }
  return formatted.length;
}

type Props = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'inputMode' | 'value' | 'defaultValue' | 'onChange'
> & {
  value?: string | undefined;
  defaultValue?: string | undefined;
  onValueChange?: ((value: string) => void) | undefined;
};

export function MoneyInput({ value, defaultValue, onValueChange, name, ...props }: Props) {
  const controlled = value !== undefined;
  const [text, setText] = useState(() => formatMoneyInput((controlled ? value : defaultValue) ?? ''));
  const inputRef = useRef<HTMLInputElement>(null);
  const caretRef = useRef<number | null>(null);

  useEffect(() => {
    if (!controlled) return;
    if (normalizeMoneyInput(text) === normalizeMoneyInput(value)) return;
    setText(formatMoneyInput(value));
  }, [controlled, value, text]);

  useLayoutEffect(() => {
    if (caretRef.current === null || !inputRef.current) return;
    inputRef.current.setSelectionRange(caretRef.current, caretRef.current);
    caretRef.current = null;
  }, [text]);

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const target = event.currentTarget;
    const raw = target.value;
    const caret = target.selectionStart ?? raw.length;
    const next = formatMoneyInput(raw);
    const nextCaret = moneyCaretPosition(raw, caret, next);
    if (next === text) {
      target.value = next;
      target.setSelectionRange(nextCaret, nextCaret);
      return;
    }
    caretRef.current = nextCaret;
    setText(next);
    onValueChange?.(normalizeMoneyInput(next));
  }

  return (
    <input
      {...props}
      ref={inputRef}
      name={name}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={text}
      onChange={handleChange}
    />
  );
}
