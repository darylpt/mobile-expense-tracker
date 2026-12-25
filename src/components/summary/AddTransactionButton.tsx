'use client';

import { Button } from '@/components/common/Button';
import { useQuickAdd, type QuickAddPrefill } from '@/context/QuickAddContext';

export interface AddTransactionButtonProps {
  className?: string;
  prefill?: QuickAddPrefill;
  label?: string;
}

export function AddTransactionButton({
  className = '',
  prefill,
  label = '+ Add',
}: AddTransactionButtonProps) {
  const { openQuickAdd } = useQuickAdd();

  return (
    <Button
      variant="primary"
      size="sm"
      onClick={() => openQuickAdd(prefill)}
      className={`!bg-[var(--accent-primary)] hover:!bg-[var(--accent-primary-hover)] focus:ring-[var(--accent-ring)] ${className}`.trim()}
    >
      {label}
    </Button>
  );
}
