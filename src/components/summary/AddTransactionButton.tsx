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
      className={`!bg-[var(--semantic-jade)] hover:opacity-95 focus:ring-[var(--semantic-jade)] ${className}`.trim()}
    >
      {label}
    </Button>
  );
}
