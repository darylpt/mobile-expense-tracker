// ============================================================
// NumericKeypad - Thumb-friendly 4-column calculator keypad
// Supports inline + / - expression evaluation with centavo
// quantization to prevent floating-point drift.
// ============================================================

'use client';

import React from 'react';

export interface AmountExpressionResult {
  value: number | null;
  display: string;
  hasOperator: boolean;
}

const VALID_EXPRESSION_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[+-](?:\d+(?:\.\d*)?|\.\d+))*$/;
const TERM_TOKEN_RE = /[+-]?(?:\d+(?:\.\d*)?|\.\d+)/g;

/**
 * Evaluate a simple numeric expression supporting digits, decimal points,
 * and binary `+` / `-` operations (e.g. "450+120", "1000-250.5", "100+50-25").
 * Quantizes the result to centavos (2 decimal places) and returns `value: null`
 * for empty, invalid, or non-positive (`<= 0`) results.
 */
export function evaluateAmountExpression(expr: string): AmountExpressionResult {
  const cleaned = expr.replace(/\s+/g, '');
  if (!cleaned) {
    return { value: null, display: '', hasOperator: false };
  }

  const hasOperator = /[+-]/.test(cleaned.slice(1));

  if (!VALID_EXPRESSION_RE.test(cleaned)) {
    return { value: null, display: '', hasOperator };
  }

  const terms = cleaned.match(TERM_TOKEN_RE);
  if (!terms || terms.length === 0) {
    return { value: null, display: '', hasOperator };
  }

  let sum = 0;
  for (const term of terms) {
    const parsed = Number(term);
    if (!Number.isFinite(parsed)) {
      return { value: null, display: '', hasOperator };
    }
    sum += parsed;
  }

  const quantized = Math.round(sum * 100) / 100;
  if (!Number.isFinite(quantized) || quantized <= 0) {
    return { value: null, display: '', hasOperator };
  }

  return {
    value: quantized,
    display: String(quantized),
    hasOperator,
  };
}

export interface NumericKeypadProps {
  value: string;
  onChange: (next: string) => void;
  onDone?: () => void;
  /** Invoked at the start of any keypad key interaction (including Done/Equals). */
  onInteraction?: () => void;
}

function getCurrentSegment(expr: string): string {
  const lastOpIndex = Math.max(expr.lastIndexOf('+'), expr.lastIndexOf('-'));
  return lastOpIndex === -1 ? expr : expr.slice(lastOpIndex + 1);
}

export function NumericKeypad({
  value,
  onChange,
  onDone,
  onInteraction,
}: NumericKeypadProps): React.JSX.Element {
  const handleDigit = (digit: string) => {
    onInteraction?.();
    const segment = getCurrentSegment(value);
    if (segment === '0') {
      // Replace redundant leading zero in the active term
      onChange(value.slice(0, -1) + digit);
      return;
    }
    onChange(value + digit);
  };

  const handleDecimal = () => {
    onInteraction?.();
    const segment = getCurrentSegment(value);
    if (segment.includes('.')) return;
    if (segment === '') {
      onChange(value + '0.');
      return;
    }
    onChange(value + '.');
  };

  const handleOperator = (op: '+' | '-') => {
    onInteraction?.();
    if (!value) return;
    const trimmed = value.replace(/\s+/g, '');
    if (!trimmed) return;
    const lastChar = trimmed[trimmed.length - 1];
    if (lastChar === '+' || lastChar === '-') {
      // Replace trailing operator instead of stacking "++" / "+-"
      onChange(trimmed.slice(0, -1) + op);
      return;
    }
    if (lastChar === '.') {
      onChange(trimmed.slice(0, -1) + op);
      return;
    }
    onChange(trimmed + op);
  };

  const handleBackspace = () => {
    onInteraction?.();
    if (!value) return;
    onChange(value.slice(0, -1));
  };

  const handleEquals = () => {
    onInteraction?.();
    const result = evaluateAmountExpression(value);
    if (result.value !== null) {
      onChange(result.display);
    }
  };

  const handleDone = () => {
    onInteraction?.();
    const result = evaluateAmountExpression(value);
    if (result.hasOperator && result.value !== null) {
      onChange(result.display);
    }
    onDone?.();
  };

  const digitButtonClass =
    'flex h-12 items-center justify-center rounded-xl bg-[var(--surface-card)] font-mono text-lg font-semibold tabular-nums ink-primary shadow-xs ring-1 ring-[var(--border-hairline)] transition active:scale-[0.97] hover:bg-[var(--surface-subtle)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)]';

  const operatorButtonClass =
    'flex h-12 items-center justify-center rounded-xl bg-[var(--surface-subtle)] font-mono text-lg font-semibold tabular-nums ink-secondary transition active:scale-[0.97] hover:bg-[var(--border-hairline)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)]';

  const doneButtonClass =
    'flex h-12 items-center justify-center rounded-xl bg-[var(--surface-subtle)] font-sans text-sm font-semibold text-[var(--ink-primary)] ring-1 ring-inset ring-[var(--border-hairline)] transition active:scale-[0.97] hover:bg-[var(--border-hairline)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)]';

  return (
    <div
      role="group"
      aria-label="Numeric keypad"
      className="grid grid-cols-4 gap-2 select-none"
    >
      {/* Row 1: 7 8 9 ⌫ */}
      <button type="button" onClick={() => handleDigit('7')} className={digitButtonClass}>
        7
      </button>
      <button type="button" onClick={() => handleDigit('8')} className={digitButtonClass}>
        8
      </button>
      <button type="button" onClick={() => handleDigit('9')} className={digitButtonClass}>
        9
      </button>
      <button
        type="button"
        aria-label="Backspace"
        onClick={handleBackspace}
        className={operatorButtonClass}
      >
        ⌫
      </button>

      {/* Row 2: 4 5 6 + */}
      <button type="button" onClick={() => handleDigit('4')} className={digitButtonClass}>
        4
      </button>
      <button type="button" onClick={() => handleDigit('5')} className={digitButtonClass}>
        5
      </button>
      <button type="button" onClick={() => handleDigit('6')} className={digitButtonClass}>
        6
      </button>
      <button
        type="button"
        aria-label="Add"
        onClick={() => handleOperator('+')}
        className={operatorButtonClass}
      >
        +
      </button>

      {/* Row 3: 1 2 3 - */}
      <button type="button" onClick={() => handleDigit('1')} className={digitButtonClass}>
        1
      </button>
      <button type="button" onClick={() => handleDigit('2')} className={digitButtonClass}>
        2
      </button>
      <button type="button" onClick={() => handleDigit('3')} className={digitButtonClass}>
        3
      </button>
      <button
        type="button"
        aria-label="Subtract"
        onClick={() => handleOperator('-')}
        className={operatorButtonClass}
      >
        −
      </button>

      {/* Row 4: . 0 = Done */}
      <button
        type="button"
        aria-label="Decimal point"
        onClick={handleDecimal}
        className={digitButtonClass}
      >
        .
      </button>
      <button type="button" onClick={() => handleDigit('0')} className={digitButtonClass}>
        0
      </button>
      <button
        type="button"
        aria-label="Equals"
        onClick={handleEquals}
        className={operatorButtonClass}
      >
        =
      </button>
      <button
        type="button"
        aria-label="Done"
        onClick={handleDone}
        className={doneButtonClass}
      >
        Done
      </button>
    </div>
  );
}
