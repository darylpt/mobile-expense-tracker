import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Dropdown } from '@/components/common/Dropdown';

const OPTIONS = [
  { value: 'food', label: 'Food' },
  { value: 'transport', label: 'Transport' },
];

describe('Dropdown', () => {
  afterEach(cleanup);

  test('wires error to aria-invalid, aria-describedby, and role=alert plus disabled tokens', () => {
    const onChange = jest.fn();
    render(
      <Dropdown
        label="Category"
        options={OPTIONS}
        placeholder="Choose…"
        error="Pick a category"
        onChange={onChange}
      />,
    );

    const select = screen.getByLabelText('Category');
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe('Pick a category');
    expect(select.getAttribute('aria-invalid')).toBe('true');
    expect(select.getAttribute('aria-describedby')).toBe(alert.id);
    expect(select.className).toContain('focus-visible:ring-[var(--accent-ring)]');
    expect(select.className).toContain('disabled:bg-[var(--surface-disabled)]');
    expect(select.className).toContain('disabled:text-[var(--ink-disabled)]');
    expect(select.className).toContain('border-[var(--semantic-danger)]');
    expect(screen.getByRole('option', { name: 'Choose…' })).toBeTruthy();

    fireEvent.change(select, { target: { value: 'transport' } });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect((select as HTMLSelectElement).value).toBe('transport');
  });

  test('omits error attributes when valid and merges external describedby', () => {
    const { rerender } = render(<Dropdown label="Category" options={OPTIONS} />);
    let select = screen.getByLabelText('Category');
    expect(select.getAttribute('aria-invalid')).toBeNull();
    expect(select.getAttribute('aria-describedby')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();

    rerender(
      <Dropdown
        id="custom-category"
        label="Category"
        options={OPTIONS}
        error="Required"
        aria-describedby="category-hint"
      />,
    );
    select = screen.getByLabelText('Category');
    const alert = screen.getByRole('alert');
    expect(select.id).toBe('custom-category');
    expect(select.getAttribute('aria-describedby')).toBe(`category-hint ${alert.id}`);
  });
});
