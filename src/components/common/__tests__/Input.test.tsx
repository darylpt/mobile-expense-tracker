import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Input } from '@/components/common/Input';
import { MaskedInput } from '@/components/common/MaskedInput';

describe('Input', () => {
  afterEach(cleanup);

  test('wires error to aria-invalid, aria-describedby, and a role=alert message', () => {
    render(<Input label="Email address" error="Invalid email" />);

    const input = screen.getByLabelText('Email address');
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe('Invalid email');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(alert.id);
    expect(alert.id.endsWith('-error')).toBe(true);
    expect(input.className).toContain('focus-visible:ring-[var(--accent-ring)]');
    expect(input.className).toContain('disabled:bg-[var(--surface-disabled)]');
    expect(input.className).toContain('disabled:text-[var(--ink-disabled)]');
    expect(input.className).toContain('border-[var(--semantic-danger)]');
  });

  test('omits aria-invalid/describedby when no error and merges external describedby', () => {
    const { rerender } = render(<Input label="Name" />);
    let input = screen.getByLabelText('Name');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(input.getAttribute('aria-describedby')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();

    rerender(
      <Input id="custom-name" label="Name" error="Required" aria-describedby="name-hint" />,
    );
    input = screen.getByLabelText('Name');
    const alert = screen.getByRole('alert');
    expect(input.id).toBe('custom-name');
    expect(input.getAttribute('aria-describedby')).toBe(`name-hint ${alert.id}`);
  });

  test('masked mode hides raw value/prefix while unfocused, reveals on focus, re-masks on blur, and preserves semantics', () => {
    const { container } = render(
      <Input
        label="Amount"
        type="number"
        min="0"
        max="9999"
        step="0.01"
        inputMode="decimal"
        placeholder="0.00"
        value="1200"
        onChange={jest.fn()}
        leading={<span>₱</span>}
        masked
      />,
    );
    const input = screen.getByLabelText('Amount') as HTMLInputElement;
    expect(input.value).toBe('');
    expect(input.placeholder).toBe('****');
    expect(input.type).toBe('number');
    expect(input.min).toBe('0');
    expect(input.max).toBe('9999');
    expect(input.step).toBe('0.01');
    expect(input.inputMode).toBe('decimal');
    expect(container.innerHTML).not.toContain('1200');
    expect(container.textContent).not.toContain('₱');

    fireEvent.focus(input);
    expect(input.value).toBe('1200');
    expect(input.placeholder).toBe('0.00');
    expect(container.textContent).toContain('₱');

    fireEvent.blur(input);
    expect(input.value).toBe('');
    expect(input.placeholder).toBe('****');
    expect(container.innerHTML).not.toContain('1200');
  });

  test('masked mode still masks disabled/readonly inputs while unfocused', () => {
    const { container, rerender } = render(
      <Input label="Amount" value="450" disabled masked />,
    );
    let input = screen.getByLabelText('Amount') as HTMLInputElement;
    expect(input.value).toBe('');
    expect(input.placeholder).toBe('****');
    expect(container.innerHTML).not.toContain('450');

    rerender(<Input label="Amount" value="450" readOnly masked />);
    input = screen.getByLabelText('Amount') as HTMLInputElement;
    expect(input.value).toBe('');
    expect(input.placeholder).toBe('****');
  });

  test('masked mode updates parent raw state while focused and toggling masking on clears a focused reveal', () => {
    function Harness() {
      const [value, setValue] = useState('500');
      const [masked, setMasked] = useState(true);
      return (
        <div>
          <Input
            label="Amount"
            type="number"
            placeholder="0.00"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            masked={masked}
          />
          <button type="button" onClick={() => setMasked((prev) => !prev)}>
            Toggle mask
          </button>
          <output data-testid="raw">{value}</output>
        </div>
      );
    }

    render(<Harness />);
    const input = screen.getByLabelText('Amount') as HTMLInputElement;
    expect(input.value).toBe('');
    fireEvent.focus(input);
    expect(input.value).toBe('500');
    fireEvent.change(input, { target: { value: '750' } });
    expect(input.value).toBe('750');
    expect(screen.getByTestId('raw').textContent).toBe('750');

    // Toggle off reveals normally; toggle back on clears any focus reveal.
    fireEvent.click(screen.getByRole('button', { name: 'Toggle mask' }));
    expect(input.value).toBe('750');
    fireEvent.click(screen.getByRole('button', { name: 'Toggle mask' }));
    expect(input.value).toBe('');
    expect(input.placeholder).toBe('****');
  });
});

describe('MaskedInput', () => {
  afterEach(cleanup);

  test('masks raw inputs while unfocused, reveals on focus, and re-masks on blur', () => {
    function Harness() {
      const [value, setValue] = useState('250');
      return (
        <div>
          <MaskedInput
            aria-label="Raw amount"
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            placeholder="0.00"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            masked
          />
          <output data-testid="raw">{value}</output>
        </div>
      );
    }

    render(<Harness />);
    const input = screen.getByLabelText('Raw amount') as HTMLInputElement;
    expect(input.value).toBe('');
    expect(input.placeholder).toBe('****');
    expect(input.type).toBe('number');
    expect(input.inputMode).toBe('decimal');
    expect(input.outerHTML).not.toContain('250');

    fireEvent.focus(input);
    expect(input.value).toBe('250');
    fireEvent.change(input, { target: { value: '300' } });
    expect(screen.getByTestId('raw').textContent).toBe('300');
    fireEvent.blur(input);
    expect(input.value).toBe('');
    expect(input.placeholder).toBe('****');
    expect(input.outerHTML).not.toContain('300');
  });
});
