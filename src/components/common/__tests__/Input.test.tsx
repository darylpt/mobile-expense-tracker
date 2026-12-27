import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { Input } from '@/components/common/Input';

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
});
