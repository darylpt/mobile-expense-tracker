// ============================================================
// useInstallmentBills.scope.test.tsx — fail-closed scope isolation regression
//
// Only the context boundaries and the IndexedDB adapter are doubled; React
// rendering, the real useInstallmentBills hook and the pure summary engine
// stay live. Proves:
//  - locked/unverified scopes never read or write IndexedDB
//  - switching to a new verified owner clears the previous owner's bills on
//    the very first render of the new scope, before async reads settle
//  - late reads and saved callbacks from the previous scope are inert
// ============================================================

import React from 'react';
import type * as ReactNamespace from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { InstallmentBill } from '@/types';
import { publishAuthIdentity, type AuthIdentity } from '@/lib/auth-scope';
import { LAST_USER_STORAGE_KEY } from '@/lib/constants';
import {
  addInstallmentBill as addInstallmentBillInDB,
  deleteInstallmentBill as deleteInstallmentBillInDB,
  getAllInstallmentBills,
  updateInstallmentBill as updateInstallmentBillInDB,
} from '@/lib/idb';
import { useInstallmentBills } from './useInstallmentBills';

interface MockScope {
  readonly isScopeVerified: boolean;
  readonly identity: string;
  readonly generation: number;
  readonly authenticated: boolean;
}

const mockScopeListeners = new Set<() => void>();
let mockScope: MockScope = {
  isScopeVerified: false,
  identity: 'initial-unverified',
  generation: 0,
  authenticated: false,
};

function mockGetScope(): MockScope {
  return mockScope;
}

function mockSubscribeScope(listener: () => void): () => void {
  mockScopeListeners.add(listener);
  return () => {
    mockScopeListeners.delete(listener);
  };
}

function toAuthIdentity(scope: Pick<MockScope, 'isScopeVerified' | 'identity'>): AuthIdentity {
  return scope.isScopeVerified
    ? { state: 'authenticated', userId: scope.identity }
    : { state: 'unauthenticated' };
}

function mockPublishScope(next: Pick<MockScope, 'isScopeVerified' | 'identity'>): void {
  const generation = publishAuthIdentity(toAuthIdentity(next));
  if (next.isScopeVerified) {
    localStorage.setItem(LAST_USER_STORAGE_KEY, next.identity);
  } else {
    localStorage.removeItem(LAST_USER_STORAGE_KEY);
  }
  mockScope = {
    ...next,
    generation,
    authenticated: next.isScopeVerified,
  };
  for (const listener of [...mockScopeListeners]) listener();
}

jest.mock('@/context/TransactionContext', () => {
  const ReactModule = jest.requireActual<typeof ReactNamespace>('react');
  return {
    useTransactionContext: () => {
      const scope = ReactModule.useSyncExternalStore(
        mockSubscribeScope,
        mockGetScope,
        mockGetScope,
      );
      return { isScopeVerified: scope.isScopeVerified };
    },
  };
});

jest.mock('@/context/AuthContext', () => {
  const ReactModule = jest.requireActual<typeof ReactNamespace>('react');
  return {
    useAuth: () => {
      const scope = ReactModule.useSyncExternalStore(
        mockSubscribeScope,
        mockGetScope,
        mockGetScope,
      );
      return {
        state: scope.authenticated ? 'authenticated' : 'unauthenticated',
        user: scope.authenticated ? { id: scope.identity } : null,
        authGeneration: scope.generation,
      };
    },
  };
});

jest.mock('@/lib/idb', () => ({
  getAllInstallmentBills: jest.fn(),
  addInstallmentBill: jest.fn(),
  updateInstallmentBill: jest.fn(),
  deleteInstallmentBill: jest.fn(),
}));

const mockGetAllInstallmentBills = jest.mocked(getAllInstallmentBills);
const mockAddInstallmentBill = jest.mocked(addInstallmentBillInDB);
const mockUpdateInstallmentBill = jest.mocked(updateInstallmentBillInDB);
const mockDeleteInstallmentBill = jest.mocked(deleteInstallmentBillInDB);

const OWNER_A: Pick<MockScope, 'isScopeVerified' | 'identity'> = {
  isScopeVerified: true,
  identity: 'bills-owner-a',
};
const OWNER_B: Pick<MockScope, 'isScopeVerified' | 'identity'> = {
  isScopeVerified: true,
  identity: 'bills-owner-b',
};
const LOCKED_A: Pick<MockScope, 'isScopeVerified' | 'identity'> = {
  isScopeVerified: false,
  identity: 'bills-owner-a',
};

function makeBill(id: string, product: string, accountId: string): InstallmentBill {
  return {
    id,
    accountId,
    billingDay: 5,
    purchaseDate: '2026-01-10',
    product,
    totalAmount: 12000,
    paidTerms: 0,
    totalTerms: 12,
    monthlyBill: 1000,
    sharedSplitRatio: 1,
    active: true,
    notes: null,
    createdAt: 1,
    updatedAt: 1,
  };
}

function scopeIsOwnerA(scope: MockScope): boolean {
  return scope.isScopeVerified && scope.identity === OWNER_A.identity;
}

interface ProbeRender {
  readonly installmentBills: readonly InstallmentBill[];
  readonly combinedMonthlyTotal: number;
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly scope: MockScope;
  readonly callbacks: ReturnType<typeof useInstallmentBills>;
}

function InstallmentBillsProbe({
  onRender,
}: {
  onRender: (render: ProbeRender) => void;
}): React.ReactElement {
  const result = useInstallmentBills();
  onRender({
    installmentBills: result.installmentBills,
    combinedMonthlyTotal: result.summary.combinedMonthlyTotal,
    isLoading: result.isLoading,
    error: result.error,
    scope: mockGetScope(),
    callbacks: result,
  });
  return (
    <ul>
      {result.installmentBills.map((bill) => (
        <li key={bill.id}>{bill.product}</li>
      ))}
    </ul>
  );
}

const BILL_A = makeBill('bill-a', 'Owner A Phone', 'acct-a');
const BILL_B = makeBill('bill-b', 'Owner B Laptop', 'acct-b');

describe('useInstallmentBills auth-scope isolation', () => {
  beforeEach(() => {
    mockScopeListeners.clear();
    mockPublishScope({ isScopeVerified: false, identity: 'initial-unverified' });
    mockGetAllInstallmentBills.mockReset();
    mockAddInstallmentBill.mockReset();
    mockUpdateInstallmentBill.mockReset();
    mockDeleteInstallmentBill.mockReset();
  });

  afterEach(() => {
    cleanup();
    jest.restoreAllMocks();
  });

  it('never reads or writes while the scope is locked', async () => {
    mockPublishScope(LOCKED_A);
    const renders: ProbeRender[] = [];
    render(<InstallmentBillsProbe onRender={(item) => renders.push(item)} />);
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockGetAllInstallmentBills).not.toHaveBeenCalled();
    expect(renders[renders.length - 1]?.installmentBills).toEqual([]);
    expect(renders[renders.length - 1]?.combinedMonthlyTotal).toBe(0);
    expect(renders[renders.length - 1]?.isLoading).toBe(false);

    const callbacks = renders[renders.length - 1].callbacks;
    await act(async () => {
      await expect(
        callbacks.addInstallmentBill({
          accountId: 'acct-a',
          billingDay: 5,
          purchaseDate: '2026-01-10',
          product: 'Locked Phone',
          paidTerms: 0,
          totalTerms: 12,
          monthlyBill: 1000,
          sharedSplitRatio: 1,
          active: true,
        }),
      ).rejects.toThrow(/locked to another account/);
      await expect(
        callbacks.updateInstallmentBill(BILL_A.id, { notes: 'x' }),
      ).rejects.toThrow(/locked to another account/);
      await expect(callbacks.deleteInstallmentBill(BILL_A.id)).rejects.toThrow(
        /locked to another account/,
      );
      await expect(callbacks.markTermPaid(BILL_A.id)).rejects.toThrow(
        /locked to another account/,
      );
      await callbacks.refreshInstallmentBills();
    });

    expect(mockGetAllInstallmentBills).not.toHaveBeenCalled();
    expect(mockAddInstallmentBill).not.toHaveBeenCalled();
    expect(mockUpdateInstallmentBill).not.toHaveBeenCalled();
    expect(mockDeleteInstallmentBill).not.toHaveBeenCalled();
  });

  it('clears the previous owner bills on the first render after a user switch', async () => {
    mockGetAllInstallmentBills.mockResolvedValueOnce([BILL_A]);
    mockPublishScope(OWNER_A);
    const renders: ProbeRender[] = [];
    render(<InstallmentBillsProbe onRender={(item) => renders.push(item)} />);

    await waitFor(() => expect(screen.queryByText('Owner A Phone')).not.toBeNull());
    expect(renders[renders.length - 1]?.combinedMonthlyTotal).toBe(1000);

    const pendingB = Promise.withResolvers<InstallmentBill[]>();
    mockGetAllInstallmentBills.mockReturnValueOnce(pendingB.promise);
    act(() => {
      mockPublishScope(OWNER_B);
    });

    const firstOwnerBRender = renders.find(
      (item) => item.scope.isScopeVerified && item.scope.identity === OWNER_B.identity,
    );
    expect(firstOwnerBRender).toBeTruthy();
    expect(firstOwnerBRender?.installmentBills).toEqual([]);
    expect(firstOwnerBRender?.combinedMonthlyTotal).toBe(0);
    expect(
      renders.some(
        (item) =>
          item.scope.isScopeVerified &&
          item.scope.identity === OWNER_B.identity &&
          item.installmentBills.some((bill) => bill.id === BILL_A.id),
      ),
    ).toBe(false);
    expect(screen.queryByText('Owner A Phone')).toBeNull();

    await act(async () => {
      pendingB.resolve([BILL_B]);
      await pendingB.promise;
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByText('Owner B Laptop')).not.toBeNull());
    expect(
      renders.some(
        (item) =>
          !scopeIsOwnerA(item.scope) &&
          item.installmentBills.some((bill) => bill.id === BILL_A.id),
      ),
    ).toBe(false);
  });

  it('does not publish a late owner A read after switching to owner B', async () => {
    const pendingA = Promise.withResolvers<InstallmentBill[]>();
    mockGetAllInstallmentBills
      .mockReturnValueOnce(pendingA.promise)
      .mockResolvedValueOnce([BILL_B]);
    mockPublishScope(OWNER_A);
    const renders: ProbeRender[] = [];
    render(<InstallmentBillsProbe onRender={(item) => renders.push(item)} />);
    expect(mockGetAllInstallmentBills).toHaveBeenCalledTimes(1);

    await act(async () => {
      mockPublishScope(OWNER_B);
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByText('Owner B Laptop')).not.toBeNull());

    await act(async () => {
      pendingA.resolve([BILL_A]);
      await pendingA.promise;
      await Promise.resolve();
    });

    expect(
      renders.some(
        (item) =>
          !scopeIsOwnerA(item.scope) &&
          item.installmentBills.some((bill) => bill.id === BILL_A.id),
      ),
    ).toBe(false);
    expect(renders[renders.length - 1]?.installmentBills).toEqual([BILL_B]);
    expect(screen.queryByText('Owner A Phone')).toBeNull();
  });

  it('keeps saved owner A callbacks inert after the identity changes', async () => {
    mockGetAllInstallmentBills
      .mockResolvedValueOnce([BILL_A])
      .mockResolvedValueOnce([BILL_B]);
    mockPublishScope(OWNER_A);
    const renders: ProbeRender[] = [];
    render(<InstallmentBillsProbe onRender={(item) => renders.push(item)} />);
    await waitFor(() => expect(screen.queryByText('Owner A Phone')).not.toBeNull());
    const saved = renders[renders.length - 1].callbacks;

    await act(async () => {
      mockPublishScope(OWNER_B);
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByText('Owner B Laptop')).not.toBeNull());
    const readsBefore = mockGetAllInstallmentBills.mock.calls.length;
    const rendersBefore = renders.length;
    mockAddInstallmentBill.mockResolvedValue({
      ...BILL_A,
      id: 'created-bill',
      product: 'Created',
    });
    mockUpdateInstallmentBill.mockResolvedValue(BILL_A);
    mockDeleteInstallmentBill.mockResolvedValue(undefined);

    await act(async () => {
      await expect(
        saved.addInstallmentBill({
          accountId: 'acct-a',
          billingDay: 5,
          purchaseDate: '2026-01-10',
          product: 'Stale',
          paidTerms: 0,
          totalTerms: 12,
          monthlyBill: 1000,
          sharedSplitRatio: 1,
          active: true,
        }),
      ).rejects.toThrow(/locked to another account/);
      await expect(saved.updateInstallmentBill(BILL_A.id, { notes: 'stale' })).rejects.toThrow(
        /locked to another account/,
      );
      await expect(saved.deleteInstallmentBill(BILL_A.id)).rejects.toThrow(
        /locked to another account/,
      );
      await expect(saved.markTermPaid(BILL_A.id)).rejects.toThrow(
        /locked to another account/,
      );
      await saved.refreshInstallmentBills();
    });

    expect(mockAddInstallmentBill).not.toHaveBeenCalled();
    expect(mockUpdateInstallmentBill).not.toHaveBeenCalled();
    expect(mockDeleteInstallmentBill).not.toHaveBeenCalled();
    expect(mockGetAllInstallmentBills).toHaveBeenCalledTimes(readsBefore);
    const rendersAfter = renders.slice(rendersBefore);
    expect(
      rendersAfter.some((item) =>
        item.installmentBills.some((bill) => bill.id === BILL_A.id),
      ),
    ).toBe(false);
    expect(rendersAfter.some((item) => item.error !== null)).toBe(false);
  });

  it('markTermPaid only sends paidTerms and active to IndexedDB', async () => {
    const updatedBill: InstallmentBill = {
      ...BILL_A,
      paidTerms: 1,
      active: true,
      updatedAt: 2,
    };
    mockGetAllInstallmentBills
      .mockResolvedValueOnce([BILL_A])
      .mockResolvedValueOnce([updatedBill]);
    mockUpdateInstallmentBill.mockResolvedValue(updatedBill);
    mockPublishScope(OWNER_A);
    const renders: ProbeRender[] = [];
    render(<InstallmentBillsProbe onRender={(item) => renders.push(item)} />);
    await waitFor(() => expect(screen.queryByText('Owner A Phone')).not.toBeNull());

    await act(async () => {
      const result = await renders[renders.length - 1].callbacks.markTermPaid(BILL_A.id);
      expect(result.paidTerms).toBe(1);
    });

    expect(mockUpdateInstallmentBill).toHaveBeenCalledWith(BILL_A.id, {
      paidTerms: 1,
      active: true,
    });
    expect(renders[renders.length - 1]?.installmentBills[0].paidTerms).toBe(1);
  });

  it('refreshes the verified scope when sync-complete fires', async () => {
    mockGetAllInstallmentBills
      .mockResolvedValueOnce([BILL_A])
      .mockResolvedValueOnce([{ ...BILL_A, product: 'Refreshed Phone' }]);
    mockPublishScope(OWNER_A);
    render(<InstallmentBillsProbe onRender={() => {}} />);
    await waitFor(() => expect(screen.queryByText('Owner A Phone')).not.toBeNull());

    await act(async () => {
      window.dispatchEvent(new CustomEvent('sync-complete'));
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => expect(screen.queryByText('Refreshed Phone')).not.toBeNull());
    expect(mockGetAllInstallmentBills).toHaveBeenCalledTimes(2);
  });
});
