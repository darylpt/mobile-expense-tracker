// ============================================================
// NumericKeypad.test.tsx — Tests for evaluateAmountExpression
// and the NumericKeypad component
// ============================================================

import React, { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { NumericKeypad, evaluateAmountExpression } from './NumericKeypad';

describe('evaluateAmountExpression', () => {
  test('evaluates plain positive integers and decimals', () => {
    expect(evaluateAmountExpression('450')).toEqual({
      value: 450,
      display: '450',
      hasOperator: false,
    });
    expect(evaluateAmountExpression('123.45')).toEqual({
      value: 123.45,
      display: '123.45',
      hasOperator: false,
    });
    expect(evaluateAmountExpression('.5')).toEqual({
      value: 0.5,
      display: '0.5',
      hasOperator: false,
    });
  });

  test('evaluates inline addition, subtraction, and chained operations', () => {
    expect(evaluateAmountExpression('450+120')).toEqual({
      value: 570,
      display: '570',
      hasOperator: true,
    });
    expect(evaluateAmountExpression('1000-250.5')).toEqual({
      value: 749.5,
      display: '749.5',
      hasOperator: true,
    });
    expect(evaluateAmountExpression('100+50-25')).toEqual({
      value: 125,
      display: '125',
      hasOperator: true,
    });
    expect(evaluateAmountExpression(' 450 + 120 ')).toEqual({
      value: 570,
      display: '570',
      hasOperator: true,
    });
  });

  test('quantizes results to centavos to eliminate float drift (0.1+0.2 === 0.3)', () => {
    expect(evaluateAmountExpression('0.1+0.2')).toEqual({
      value: 0.3,
      display: '0.3',
      hasOperator: true,
    });
    expect(evaluateAmountExpression('19.99+0.01')).toEqual({
      value: 20,
      display: '20',
      hasOperator: true,
    });
  });

  test('returns value: null for empty, invalid, zero, or negative expressions', () => {
    expect(evaluateAmountExpression('')).toEqual({
      value: null,
      display: '',
      hasOperator: false,
    });
    expect(evaluateAmountExpression('   ')).toEqual({
      value: null,
      display: '',
      hasOperator: false,
    });
    expect(evaluateAmountExpression('0').value).toBeNull();
    expect(evaluateAmountExpression('100-100').value).toBeNull();
    expect(evaluateAmountExpression('50-100').value).toBeNull();
    expect(evaluateAmountExpression('-50').value).toBeNull();
    expect(evaluateAmountExpression('450+').value).toBeNull();
    expect(evaluateAmountExpression('100++50').value).toBeNull();
    expect(evaluateAmountExpression('1.2.3').value).toBeNull();
    expect(evaluateAmountExpression('.').value).toBeNull();
    expect(evaluateAmountExpression('abc').value).toBeNull();
  });
});

function ControlledKeypad({
  initial = '',
  onDone,
}: {
  initial?: string;
  onDone?: () => void;
}) {
  const [val, setVal] = useState(initial);
  return (
    <div>
      <output data-testid="keypad-value">{val}</output>
      <NumericKeypad value={val} onChange={setVal} onDone={onDone} />
    </div>
  );
}

describe('NumericKeypad', () => {
  test('renders all buttons with type="button" and tabular monospace styling', () => {
    render(<NumericKeypad value="" onChange={jest.fn()} />);

    const buttons = screen.getAllByRole('button');
    expect(buttons.length).toBe(16);
    for (const btn of buttons) {
      expect(btn.getAttribute('type')).toBe('button');
    }

    expect(screen.getByRole('button', { name: '7' }).className).toContain('font-mono');
    expect(screen.getByRole('button', { name: '7' }).className).toContain('tabular-nums');
    expect(screen.getByRole('button', { name: 'Backspace' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Subtract' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Decimal point' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Equals' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy();
  });

  test('handles digits, operators, equals evaluation, and backspace', () => {
    render(<ControlledKeypad />);
    const out = () => screen.getByTestId('keypad-value').textContent;

    fireEvent.click(screen.getByRole('button', { name: '4' }));
    fireEvent.click(screen.getByRole('button', { name: '5' }));
    fireEvent.click(screen.getByRole('button', { name: '0' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByRole('button', { name: '1' }));
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    fireEvent.click(screen.getByRole('button', { name: '0' }));
    expect(out()).toBe('450+120');

    // Backspace deletes last char
    fireEvent.click(screen.getByRole('button', { name: 'Backspace' }));
    expect(out()).toBe('450+12');

    // Re-add '0' and press Equals
    fireEvent.click(screen.getByRole('button', { name: '0' }));
    fireEvent.click(screen.getByRole('button', { name: 'Equals' }));
    expect(out()).toBe('570');
  });

  test('prevents duplicate decimals and replaces consecutive operators', () => {
    render(<ControlledKeypad />);
    const out = () => screen.getByTestId('keypad-value').textContent;

    // Leading decimal prefixes "0."
    fireEvent.click(screen.getByRole('button', { name: 'Decimal point' }));
    fireEvent.click(screen.getByRole('button', { name: '1' }));
    // Second decimal in same segment is ignored
    fireEvent.click(screen.getByRole('button', { name: 'Decimal point' }));
    expect(out()).toBe('0.1');

    // Tapping Add then Subtract swaps trailing operator
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByRole('button', { name: 'Subtract' }));
    expect(out()).toBe('0.1-');

    // Switch back to Add and add 0.2 -> evaluate exact 0.3
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByRole('button', { name: '0' }));
    fireEvent.click(screen.getByRole('button', { name: 'Decimal point' }));
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Equals' }));
    expect(out()).toBe('0.3');
  });

  test('Done evaluates pending expression and invokes onDone callback', () => {
    const onDone = jest.fn();
    render(<ControlledKeypad initial="100+50" onDone={onDone} />);

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByTestId('keypad-value').textContent).toBe('150');
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  test('Equals leaves invalid expression unchanged', () => {
    render(<ControlledKeypad initial="100+" />);

    fireEvent.click(screen.getByRole('button', { name: 'Equals' }));
    expect(screen.getByTestId('keypad-value').textContent).toBe('100+');
  });

  test('Done uses neutral operator styling while remaining labeled Done, and onInteraction fires for keypad keys', () => {
    const onInteraction = jest.fn();
    render(<NumericKeypad value="" onChange={jest.fn()} onInteraction={onInteraction} />);
    const done = screen.getByRole('button', { name: 'Done' });
    expect(done.className).toContain('bg-[var(--surface-subtle)]');
    expect(done.className).not.toContain('var(--accent-primary)');
    expect(done.className).toContain('h-12');

    fireEvent.click(screen.getByRole('button', { name: '7' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByRole('button', { name: 'Decimal point' }));
    fireEvent.click(screen.getByRole('button', { name: 'Backspace' }));
    fireEvent.click(screen.getByRole('button', { name: 'Equals' }));
    fireEvent.click(done);
    expect(onInteraction).toHaveBeenCalledTimes(6);
  });
});
