import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BudgetEditor } from './BudgetEditor';
import type { BudgetProgressRow } from '@/lib/budgets';
import type { BudgetTarget, Category } from '@/types';

const CATEGORIES: Category[] = [
  { id: 'cat-food', name: 'Food', type: 'expense', sortOrder: 0, createdAt: 1, updatedAt: 1 },
  { id: 'cat-utilities', name: 'Utilities', type: 'expense', sortOrder: 1, createdAt: 1, updatedAt: 1 },
  { id: 'cat-transport', name: 'Transport', type: 'expense', sortOrder: 2, createdAt: 1, updatedAt: 1 },
];

function makeRows(): BudgetProgressRow[] {
  return [
    {
      category: 'Food',
      planned: 1500,
      spent: 600,
      difference: 900,
      percentUsed: 40,
      status: 'ok',
      hasActivity: true,
    },
    {
      category: 'Utilities',
      planned: 1000,
      spent: 500,
      difference: 500,
      percentUsed: 50,
      status: 'ok',
      hasActivity: true,
    },
    {
      category: 'Transport',
      planned: 0,
      spent: 0,
      difference: 0,
      percentUsed: 0,
      status: 'unbudgeted',
      hasActivity: false,
    },
  ];
}

function makeTargets(overrides?: BudgetTarget[]): BudgetTarget[] {
  return (
    overrides ?? [
      {
        id: 'bt-food-global',
        category: 'Food',
        month: null,
        amount: 1000,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'bt-food-month',
        category: 'Food',
        month: '2026-12',
        amount: 1500,
        createdAt: 2,
        updatedAt: 2,
      },
      {
        id: 'bt-utilities-global',
        category: 'Utilities',
        month: null,
        amount: 1000,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'bt-food-prev',
        category: 'Food',
        month: '2026-11',
        amount: 900,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'bt-transport-prev',
        category: 'Transport',
        month: '2026-11',
        amount: 400,
        createdAt: 1,
        updatedAt: 1,
      },
    ]
  );
}

function renderEditor(props: Partial<React.ComponentProps<typeof BudgetEditor>> = {}) {
  const onSave = props.onSave ?? jest.fn(async () => ({ ok: true }));
  const onCancel = props.onCancel ?? jest.fn();
  const utils = render(
    <BudgetEditor
      rows={makeRows()}
      categories={CATEGORIES}
      budgetTargets={makeTargets()}
      monthStr="2026-12"
      monthLabel="December 2026"
      onCancel={onCancel}
      onSave={onSave}
      {...props}
    />
  );
  return { ...utils, onSave, onCancel };
}

describe('BudgetEditor', () => {
  test('renders heading/subtitle, scopes, source badges, inputs, and focuses the heading by default', () => {
    renderEditor();

    const heading = screen.getByRole('heading', { name: 'Budget Targets' });
    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(heading);
    expect(screen.getByText('Monthly targets for December 2026')).toBeTruthy();

    const monthButton = screen.getByRole('button', { name: 'This month' });
    const defaultButton = screen.getByRole('button', { name: 'Monthly default' });
    expect(monthButton.getAttribute('aria-pressed')).toBe('true');
    expect(defaultButton.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: 'Copy last month' })).toBeTruthy();

    expect(screen.getByTestId('budget-source-Food').textContent).toBe('Override');
    expect(screen.getByTestId('budget-source-Utilities').textContent).toBe('Default');
    expect(screen.getByTestId('budget-source-Transport').textContent).toBe('Not set');

    const foodInput = screen.getByLabelText('Food budget target') as HTMLInputElement;
    expect(foodInput.value).toBe('1500');
    expect(foodInput.type).toBe('number');
    expect(foodInput.step).toBe('0.01');
    expect(foodInput.min).toBe('0');
    expect(foodInput.inputMode).toBe('decimal');
    expect(foodInput.id).toBeTruthy();
    expect(document.querySelector(`label[for="${foodInput.id}"]`)).toBeTruthy();

    expect((screen.getByLabelText('Utilities budget target') as HTMLInputElement).value).toBe('1000');
    expect((screen.getByLabelText('Transport budget target') as HTMLInputElement).value).toBe('');
    expect(screen.getAllByText(/Spent this month:/)[0].textContent).toContain('₱600.00');
  });

  test('keeps separate drafts per scope and saves only changed rows with the active scope', async () => {
    const { onSave } = renderEditor();

    fireEvent.click(screen.getByRole('button', { name: 'Monthly default' }));
    expect(screen.getByRole('button', { name: 'Monthly default' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('button', { name: 'Copy last month' })).toBeNull();
    // Badges describe the active save scope, not the effective month source.
    expect(screen.getByTestId('budget-source-Food').textContent).toBe('Default');
    expect(screen.getByTestId('budget-source-Utilities').textContent).toBe('Default');
    expect((screen.getByLabelText('Food budget target') as HTMLInputElement).value).toBe('1000');
    fireEvent.change(screen.getByLabelText('Food budget target'), { target: { value: '2500' } });

    // Switch back: This month drafts were not discarded.
    fireEvent.click(screen.getByRole('button', { name: 'This month' }));
    expect(screen.getByTestId('budget-source-Food').textContent).toBe('Override');
    expect((screen.getByLabelText('Food budget target') as HTMLInputElement).value).toBe('1500');
    fireEvent.change(screen.getByLabelText('Food budget target'), { target: { value: '1600' } });

    fireEvent.click(screen.getByRole('button', { name: 'Save Budgets' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith('month', [{ category: 'Food', amount: 1600 }])
    );

    // Switch to default: the earlier Food=2500 draft is still intact.
    fireEvent.click(screen.getByRole('button', { name: 'Monthly default' }));
    expect((screen.getByLabelText('Food budget target') as HTMLInputElement).value).toBe('2500');
    fireEvent.click(screen.getByRole('button', { name: 'Save Budgets' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith('default', [{ category: 'Food', amount: 2500 }])
    );
  });

  test('validates invalid/negative input before parent writes and keeps the editor open', async () => {
    const { onSave } = renderEditor();

    fireEvent.change(screen.getByLabelText('Food budget target'), { target: { value: '-5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Budgets' }));

    const alerts = screen.getAllByRole('alert');
    expect(alerts.some((alert) => alert.textContent?.includes('Food'))).toBe(true);
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Budget Targets' })).toBeTruthy();
    expect(screen.getByLabelText('Food budget target').getAttribute('aria-invalid')).toBe('true');

    // Correcting the value clears the row error on change.
    fireEvent.change(screen.getByLabelText('Food budget target'), { target: { value: '1400' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('shows save errors inline, keeps the editor open, and allows retry', async () => {
    const onSave = jest.fn(async () => ({ ok: false, message: 'Failed to save budget targets. Please try again.' }));
    renderEditor({ onSave });

    fireEvent.change(screen.getByLabelText('Food budget target'), { target: { value: '1400' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Budgets' }));

    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'Failed to save budget targets. Please try again.'
      )
    );
    expect(screen.getByTestId('budget-editor')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save Budgets' }) as HTMLButtonElement).disabled).toBe(false);
  });

  test('Copy last month fills year-boundary previous targets into drafts only and saves changed rows', async () => {
    const targets: BudgetTarget[] = [
      { id: 'g-food', category: 'Food', month: null, amount: 800, createdAt: 1, updatedAt: 1 },
      { id: 'm-food-jan', category: 'Food', month: '2026-01', amount: 1200, createdAt: 2, updatedAt: 2 },
      { id: 'm-food-dec', category: 'Food', month: '2025-12', amount: 900, createdAt: 1, updatedAt: 1 },
      { id: 'g-util', category: 'Utilities', month: null, amount: 1000, createdAt: 1, updatedAt: 1 },
      { id: 'm-transport-dec', category: 'Transport', month: '2025-12', amount: 400, createdAt: 1, updatedAt: 1 },
    ];
    const rows: BudgetProgressRow[] = [
      { category: 'Food', planned: 1200, spent: 300, difference: 900, percentUsed: 25, status: 'ok', hasActivity: true },
      { category: 'Utilities', planned: 1000, spent: 200, difference: 800, percentUsed: 20, status: 'ok', hasActivity: true },
      { category: 'Transport', planned: 0, spent: 0, difference: 0, percentUsed: 0, status: 'unbudgeted', hasActivity: false },
    ];
    const { onSave } = renderEditor({
      rows,
      budgetTargets: targets,
      monthStr: '2026-01',
      monthLabel: 'January 2026',
    });

    expect(screen.getByText(/December 2025/).textContent).toContain('fills the form');
    expect((screen.getByLabelText('Food budget target') as HTMLInputElement).value).toBe('1200');
    expect((screen.getByLabelText('Utilities budget target') as HTMLInputElement).value).toBe('1000');
    expect((screen.getByLabelText('Transport budget target') as HTMLInputElement).value).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Copy last month' }));
    expect(onSave).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Food budget target') as HTMLInputElement).value).toBe('900');
    expect((screen.getByLabelText('Utilities budget target') as HTMLInputElement).value).toBe('1000');
    expect((screen.getByLabelText('Transport budget target') as HTMLInputElement).value).toBe('400');
    expect(screen.getByTestId('budget-editor-change-summary').textContent).toContain('2 changes');
    expect(screen.getByTestId('budget-editor-delta').textContent).toBe('+₱100.00');

    fireEvent.click(screen.getByRole('button', { name: 'Save Budgets' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith('month', [
        { category: 'Food', amount: 900 },
        { category: 'Transport', amount: 400 },
      ])
    );
  });

  test('blank/zero does not create a target where none exists, but zeroes an existing default target', async () => {
    const { onSave } = renderEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Monthly default' }));

    // Transport has no global target and stays blank; Utilities (existing 1000) is cleared.
    expect((screen.getByLabelText('Transport budget target') as HTMLInputElement).value).toBe('');
    fireEvent.change(screen.getByLabelText('Utilities budget target'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Budgets' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith('default', [{ category: 'Utilities', amount: 0 }])
    );
  });

  test('summary totals/changes and row context mask under hideAmounts', () => {
    const { container } = renderEditor({ hideAmounts: true });
    expect(screen.getByTestId('budget-editor-draft-total').textContent).toBe('****');
    expect(screen.getByTestId('budget-editor-delta').textContent).toBe('****');
    expect(screen.getAllByText(/Spent this month:/)[0].textContent).toContain('****');
    expect(container.textContent).not.toContain('₱600.00');
    expect(container.textContent).not.toContain('₱1500');
  });

  test('focuses the initial category input for Set budget, renders a sticky footer, and supports wide layout', () => {
    renderEditor({ initialFocusCategory: 'Utilities', wideLayout: true });
    const utilitiesInput = screen.getByLabelText('Utilities budget target');
    expect(document.activeElement).toBe(utilitiesInput);

    const footer = screen.getByTestId('budget-editor-footer');
    expect(footer.className).toContain('sticky');
    expect(footer.className).toContain('bottom-[calc(4.5rem+env(safe-area-inset-bottom))]');
    expect(footer.textContent).toContain('Draft total:');
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save Budgets' })).toBeTruthy();

    const rowsContainer = screen.getByTestId('budget-editor-row-Food').parentElement;
    expect(rowsContainer?.className).toContain('lg:grid-cols-2');
  });

  test('Cancel calls the parent handler', () => {
    const onCancel = jest.fn();
    renderEditor({ onCancel });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  test('resyncs pristine drafts when targets load late or sync updates while open', () => {
    const { rerender, onSave } = renderEditor({ budgetTargets: [] });

    expect((screen.getByLabelText('Food budget target') as HTMLInputElement).value).toBe('');
    expect(screen.getByTestId('budget-source-Food').textContent).toBe('Not set');

    // Late-arriving persisted targets update untouched drafts and badges.
    rerender(
      <BudgetEditor
        rows={makeRows()}
        categories={CATEGORIES}
        budgetTargets={makeTargets()}
        monthStr="2026-12"
        monthLabel="December 2026"
        onCancel={jest.fn()}
        onSave={onSave}
      />
    );
    expect((screen.getByLabelText('Food budget target') as HTMLInputElement).value).toBe('1500');
    expect((screen.getByLabelText('Utilities budget target') as HTMLInputElement).value).toBe('1000');
    expect(screen.getByTestId('budget-source-Food').textContent).toBe('Override');

    // A dirty edit is preserved across a later prop refresh while untouched rows resync.
    fireEvent.change(screen.getByLabelText('Food budget target'), { target: { value: '1700' } });
    const refreshedTargets = makeTargets().map((target) =>
      target.category === 'Utilities' && target.month === null
        ? { ...target, amount: 1200 }
        : target
    );
    rerender(
      <BudgetEditor
        rows={makeRows()}
        categories={CATEGORIES}
        budgetTargets={refreshedTargets}
        monthStr="2026-12"
        monthLabel="December 2026"
        onCancel={jest.fn()}
        onSave={onSave}
      />
    );
    expect((screen.getByLabelText('Food budget target') as HTMLInputElement).value).toBe('1700');
    expect((screen.getByLabelText('Utilities budget target') as HTMLInputElement).value).toBe('1200');
  });

  test('clearing an inherited default in This month saves an explicit zero override; zero override shows Override badge', async () => {
    const { onSave } = renderEditor();

    // Food inherits/overrides 1500 in This month; clearing it saves amount 0 for the month.
    fireEvent.change(screen.getByLabelText('Utilities budget target'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Budgets' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith('month', [{ category: 'Utilities', amount: 0 }])
    );

    // Reopen with an explicit zero month target: blank input + Override badge.
    renderEditor({
      rows: [
        {
          category: 'Food',
          planned: 0,
          spent: 0,
          difference: 0,
          percentUsed: 0,
          status: 'unbudgeted',
          hasActivity: false,
        },
      ],
      budgetTargets: [
        {
          id: 'bt-food-zero-month',
          category: 'Food',
          month: '2026-12',
          amount: 0,
          createdAt: 2,
          updatedAt: 2,
        },
      ],
    });
    const inputs = screen.getAllByLabelText('Food budget target') as HTMLInputElement[];
    expect(inputs[inputs.length - 1].value).toBe('');
    const badges = screen.getAllByTestId('budget-source-Food');
    expect(badges[badges.length - 1].textContent).toBe('Override');
  });

  test('invalid drafts are surfaced in the footer instead of silently skewing totals', () => {
    renderEditor();
    fireEvent.change(screen.getByLabelText('Food budget target'), { target: { value: '-5' } });
    expect(screen.getByTestId('budget-editor-draft-total').textContent).toBe('—');
    expect(screen.getByTestId('budget-editor-change-summary').textContent).toBe(
      'Fix 1 invalid amount before saving'
    );
  });
});
