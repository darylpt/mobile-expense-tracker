import type { Account } from '@/types';
import { resolveAccountEntry } from './account-entry';

const ACCOUNTS: Account[] = [
  { id: 'cash', name: 'Cash', startingBalance: 100, createdAt: 1, updatedAt: 1 },
  { id: 'bpi', name: 'BPI', startingBalance: 500, createdAt: 1, updatedAt: 1 },
  { id: 'gcash', name: 'GCash', startingBalance: 200, createdAt: 1, updatedAt: 1 },
  {
    id: 'old',
    name: 'Old Wallet',
    startingBalance: 50,
    archived: true,
    createdAt: 1,
    updatedAt: 1,
  },
];

describe('resolveAccountEntry', () => {
  test('maps standard expense outflow to locked from and labels it From <account>', () => {
    const result = resolveAccountEntry({
      context: { accountId: 'bpi' },
      type: 'expense',
      entryKind: 'standard',
      accounts: ACCOUNTS,
      fromAccount: 'cash',
      toAccount: 'gcash',
    });
    expect(result.fromAccount).toBe('bpi');
    expect(result.toAccount).toBe('');
    expect(result.lockedSlot).toBe('from');
    expect(result.label).toBe('From BPI');
    expect(result.lockedAccountUnavailable).toBe(false);
  });

  test('maps expenses refund to locked to and labels Refund to <account>', () => {
    const result = resolveAccountEntry({
      context: { accountId: 'bpi' },
      type: 'expense',
      entryKind: 'refund',
      accounts: ACCOUNTS,
      fromAccount: 'cash',
      toAccount: 'gcash',
    });
    expect(result.fromAccount).toBe('');
    expect(result.toAccount).toBe('bpi');
    expect(result.lockedSlot).toBe('to');
    expect(result.label).toBe('Refund to BPI');
  });

  test('maps income to locked to and labels To <account>', () => {
    const result = resolveAccountEntry({
      context: { accountId: 'gcash' },
      type: 'income',
      entryKind: 'standard',
      accounts: ACCOUNTS,
    });
    expect(result.fromAccount).toBe('');
    expect(result.toAccount).toBe('gcash');
    expect(result.lockedSlot).toBe('to');
    expect(result.label).toBe('To GCash');
  });

  test('maps transfer out/in with preserved active counterparty and labels', () => {
    const out = resolveAccountEntry({
      context: { accountId: 'bpi', direction: 'out' },
      type: 'transaction',
      entryKind: 'standard',
      accounts: ACCOUNTS,
      fromAccount: 'bpi',
      toAccount: 'gcash',
    });
    expect(out.fromAccount).toBe('bpi');
    expect(out.toAccount).toBe('gcash');
    expect(out.lockedSlot).toBe('from');
    expect(out.label).toBe('From BPI');
    expect(out.direction).toBe('out');
    expect(out.counterpartyAccounts.map((a) => a.id)).toEqual(['cash', 'gcash']);

    const inResult = resolveAccountEntry({
      context: { accountId: 'bpi', direction: 'in' },
      type: 'transaction',
      entryKind: 'standard',
      accounts: ACCOUNTS,
      fromAccount: 'gcash',
      toAccount: 'bpi',
    });
    expect(inResult.fromAccount).toBe('gcash');
    expect(inResult.toAccount).toBe('bpi');
    expect(inResult.lockedSlot).toBe('to');
    expect(inResult.label).toBe('Into BPI');
    expect(inResult.direction).toBe('in');
    expect(inResult.counterpartyAccounts.some((a) => a.id === 'old')).toBe(false);
    expect(inResult.counterpartyAccounts.some((a) => a.id === 'bpi')).toBe(false);
  });

  test('never allows self-transfer and clears archived/missing counterparties', () => {
    const self = resolveAccountEntry({
      context: { accountId: 'bpi' },
      type: 'transaction',
      accounts: ACCOUNTS,
      fromAccount: 'bpi',
      toAccount: 'bpi',
    });
    expect(self.fromAccount).toBe('bpi');
    expect(self.toAccount).toBe('');
    expect(self.counterpartyId).toBe('');
    expect(self.counterpartyCleared).toBe(false);

    const archived = resolveAccountEntry({
      context: { accountId: 'bpi' },
      type: 'transaction',
      accounts: ACCOUNTS,
      fromAccount: 'bpi',
      toAccount: 'old',
    });
    expect(archived.toAccount).toBe('');
    expect(archived.counterpartyCleared).toBe(true);

    const missing = resolveAccountEntry({
      context: { accountId: 'bpi' },
      type: 'transaction',
      accounts: ACCOUNTS,
      fromAccount: 'bpi',
      toAccount: 'missing-account',
    });
    expect(missing.toAccount).toBe('');
    expect(missing.counterpartyCleared).toBe(true);
  });

  test('marks archived or missing locked accounts unavailable', () => {
    const archived = resolveAccountEntry({
      context: { accountId: 'old' },
      type: 'expense',
      accounts: ACCOUNTS,
    });
    expect(archived.lockedAccountUnavailable).toBe(true);
    expect(archived.label).toBe('From Old Wallet');

    const missing = resolveAccountEntry({
      context: { accountId: 'gone' },
      type: 'income',
      accounts: ACCOUNTS,
    });
    expect(missing.lockedAccountUnavailable).toBe(true);
  });

  test('preserves a counterparty while direction flips between out and in', () => {
    const flipped = resolveAccountEntry({
      context: { accountId: 'bpi' },
      type: 'transaction',
      accounts: ACCOUNTS,
      fromAccount: 'gcash',
      toAccount: 'bpi',
      direction: 'out',
    });
    expect(flipped.fromAccount).toBe('bpi');
    expect(flipped.toAccount).toBe('gcash');
  });

  test('maps locked slots while accounts are loading without validation errors', () => {
    const result = resolveAccountEntry({
      context: { accountId: 'bpi' },
      type: 'expense',
      accounts: [],
      fromAccount: 'cash',
      toAccount: 'gcash',
      validateAccounts: false,
    });
    expect(result.fromAccount).toBe('bpi');
    expect(result.toAccount).toBe('');
    expect(result.lockedAccountUnavailable).toBe(false);
  });
});
