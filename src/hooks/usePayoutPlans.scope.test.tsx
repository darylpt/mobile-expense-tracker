// ============================================================
// usePayoutPlans.scope.test.tsx — fail-closed scope isolation regression
//
// Only the context boundaries and the IndexedDB adapter are doubled; React
// rendering and the real usePayoutPlans hook stay live. Proves:
//  - locked/unverified scopes never read or write IndexedDB
//  - switching to a new verified owner clears the previous owner's plans on
//    the very first render of the new scope, before async reads settle
//  - late reads and saved callbacks from the previous scope are inert
// ============================================================

import React from 'react';
import type * as ReactNamespace from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { PayoutPlan } from '@/types';
import { publishAuthIdentity, type AuthIdentity } from '@/lib/auth-scope';
import { LAST_USER_STORAGE_KEY } from '@/lib/constants';
import {
  addPayoutPlan as addPayoutPlanInDB,
  deletePayoutPlan as deletePayoutPlanInDB,
  getAllPayoutPlans,
  updatePayoutPlan as updatePayoutPlanInDB,
} from '@/lib/idb';
import { usePayoutPlans } from './usePayoutPlans';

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
  getAllPayoutPlans: jest.fn(),
  addPayoutPlan: jest.fn(),
  updatePayoutPlan: jest.fn(),
  deletePayoutPlan: jest.fn(),
}));

const mockGetAllPayoutPlans = jest.mocked(getAllPayoutPlans);
const mockAddPayoutPlan = jest.mocked(addPayoutPlanInDB);
const mockUpdatePayoutPlan = jest.mocked(updatePayoutPlanInDB);
const mockDeletePayoutPlan = jest.mocked(deletePayoutPlanInDB);

const OWNER_A: Pick<MockScope, 'isScopeVerified' | 'identity'> = {
  isScopeVerified: true,
  identity: 'payout-owner-a',
};
const OWNER_B: Pick<MockScope, 'isScopeVerified' | 'identity'> = {
  isScopeVerified: true,
  identity: 'payout-owner-b',
};
const LOCKED_A: Pick<MockScope, 'isScopeVerified' | 'identity'> = {
  isScopeVerified: false,
  identity: 'payout-owner-a',
};

function makePlan(id: string, payoutDate: string, label: string): PayoutPlan {
  return {
    id,
    payoutDate,
    label,
    incomeSources: [{ id: `${id}-inc`, label: 'Salary', amount: 1000 }],
    allocations: [],
    savingsSplits: [],
    transferChecklistAccountId: null,
    notes: null,
    createdAt: 1,
    updatedAt: 1,
  };
}

function scopeIsOwnerA(scope: MockScope): boolean {
  return scope.isScopeVerified && scope.identity === OWNER_A.identity;
}

interface ProbeRender {
  readonly payoutPlans: readonly PayoutPlan[];
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly scope: MockScope;
  readonly callbacks: ReturnType<typeof usePayoutPlans>;
}

function PayoutPlansProbe({
  onRender,
}: {
  onRender: (render: ProbeRender) => void;
}): React.ReactElement {
  const result = usePayoutPlans();
  onRender({
    payoutPlans: result.payoutPlans,
    isLoading: result.isLoading,
    error: result.error,
    scope: mockGetScope(),
    callbacks: result,
  });
  return (
    <ul>
      {result.payoutPlans.map((plan) => (
        <li key={plan.id}>{plan.label}</li>
      ))}
    </ul>
  );
}

const PLAN_A = makePlan('plan-a', '2026-12-15', 'Owner A Plan');
const PLAN_B = makePlan('plan-b', '2026-12-22', 'Owner B Plan');

describe('usePayoutPlans auth-scope isolation', () => {
  beforeEach(() => {
    mockScopeListeners.clear();
    mockPublishScope({ isScopeVerified: false, identity: 'initial-unverified' });
    mockGetAllPayoutPlans.mockReset();
    mockAddPayoutPlan.mockReset();
    mockUpdatePayoutPlan.mockReset();
    mockDeletePayoutPlan.mockReset();
  });

  afterEach(() => {
    cleanup();
    jest.restoreAllMocks();
  });

  it('never reads or writes while the scope is locked', async () => {
    mockPublishScope(LOCKED_A);
    const renders: ProbeRender[] = [];
    render(<PayoutPlansProbe onRender={(item) => renders.push(item)} />);
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockGetAllPayoutPlans).not.toHaveBeenCalled();
    expect(renders[renders.length - 1]?.payoutPlans).toEqual([]);
    expect(renders[renders.length - 1]?.isLoading).toBe(false);

    const callbacks = renders[renders.length - 1].callbacks;
    await act(async () => {
      await expect(
        callbacks.addPayoutPlan({
          payoutDate: '2026-12-15',
          incomeSources: [],
          allocations: [],
          savingsSplits: [],
        }),
      ).rejects.toThrow(/locked to another account/);
      await expect(callbacks.updatePayoutPlan(PLAN_A.id, { notes: 'x' })).rejects.toThrow(
        /locked to another account/,
      );
      await expect(callbacks.deletePayoutPlan(PLAN_A.id)).rejects.toThrow(
        /locked to another account/,
      );
      await expect(callbacks.clonePayoutPlan(PLAN_A)).rejects.toThrow(
        /locked to another account/,
      );
      await callbacks.refreshPayoutPlans();
    });

    expect(mockGetAllPayoutPlans).not.toHaveBeenCalled();
    expect(mockAddPayoutPlan).not.toHaveBeenCalled();
    expect(mockUpdatePayoutPlan).not.toHaveBeenCalled();
    expect(mockDeletePayoutPlan).not.toHaveBeenCalled();
  });

  it('clears the previous owner plans on the first render after a user switch', async () => {
    mockGetAllPayoutPlans.mockResolvedValueOnce([PLAN_A]);
    mockPublishScope(OWNER_A);
    const renders: ProbeRender[] = [];
    render(<PayoutPlansProbe onRender={(item) => renders.push(item)} />);

    await waitFor(() => expect(screen.queryByText('Owner A Plan')).not.toBeNull());

    const pendingB = Promise.withResolvers<PayoutPlan[]>();
    mockGetAllPayoutPlans.mockReturnValueOnce(pendingB.promise);
    act(() => {
      mockPublishScope(OWNER_B);
    });

    // The very first render under owner B must not contain owner A's plan.
    const firstOwnerBRender = renders.find(
      (item) => item.scope.isScopeVerified && item.scope.identity === OWNER_B.identity,
    );
    expect(firstOwnerBRender).toBeTruthy();
    expect(firstOwnerBRender?.payoutPlans).toEqual([]);
    expect(
      renders.some(
        (item) =>
          item.scope.isScopeVerified &&
          item.scope.identity === OWNER_B.identity &&
          item.payoutPlans.some((plan) => plan.id === PLAN_A.id),
      ),
    ).toBe(false);
    expect(screen.queryByText('Owner A Plan')).toBeNull();

    await act(async () => {
      pendingB.resolve([PLAN_B]);
      await pendingB.promise;
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByText('Owner B Plan')).not.toBeNull());
    expect(
      renders.some(
        (item) =>
          !scopeIsOwnerA(item.scope) &&
          item.payoutPlans.some((plan) => plan.id === PLAN_A.id),
      ),
    ).toBe(false);
  });

  it('does not publish a late owner A read after switching to owner B', async () => {
    const pendingA = Promise.withResolvers<PayoutPlan[]>();
    mockGetAllPayoutPlans
      .mockReturnValueOnce(pendingA.promise)
      .mockResolvedValueOnce([PLAN_B]);
    mockPublishScope(OWNER_A);
    const renders: ProbeRender[] = [];
    render(<PayoutPlansProbe onRender={(item) => renders.push(item)} />);
    expect(mockGetAllPayoutPlans).toHaveBeenCalledTimes(1);

    await act(async () => {
      mockPublishScope(OWNER_B);
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByText('Owner B Plan')).not.toBeNull());

    await act(async () => {
      pendingA.resolve([PLAN_A]);
      await pendingA.promise;
      await Promise.resolve();
    });

    expect(
      renders.some(
        (item) =>
          !scopeIsOwnerA(item.scope) &&
          item.payoutPlans.some((plan) => plan.id === PLAN_A.id),
      ),
    ).toBe(false);
    expect(renders[renders.length - 1]?.payoutPlans).toEqual([PLAN_B]);
    expect(screen.queryByText('Owner A Plan')).toBeNull();
  });

  it('keeps saved owner A callbacks inert after the identity changes', async () => {
    mockGetAllPayoutPlans
      .mockResolvedValueOnce([PLAN_A])
      .mockResolvedValueOnce([PLAN_B]);
    mockPublishScope(OWNER_A);
    const renders: ProbeRender[] = [];
    render(<PayoutPlansProbe onRender={(item) => renders.push(item)} />);
    await waitFor(() => expect(screen.queryByText('Owner A Plan')).not.toBeNull());
    const saved = renders[renders.length - 1].callbacks;

    await act(async () => {
      mockPublishScope(OWNER_B);
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByText('Owner B Plan')).not.toBeNull());
    const readsBefore = mockGetAllPayoutPlans.mock.calls.length;
    const rendersBefore = renders.length;
    const mockCreated = { ...PLAN_A, id: 'created' };
    mockAddPayoutPlan.mockResolvedValue(mockCreated);
    mockUpdatePayoutPlan.mockResolvedValue(PLAN_A);
    mockDeletePayoutPlan.mockResolvedValue(undefined);

    await act(async () => {
      await expect(
        saved.addPayoutPlan({
          payoutDate: '2026-12-29',
          incomeSources: [],
          allocations: [],
          savingsSplits: [],
        }),
      ).rejects.toThrow(/locked to another account/);
      await expect(saved.updatePayoutPlan(PLAN_A.id, { notes: 'stale' })).rejects.toThrow(
        /locked to another account/,
      );
      await expect(saved.deletePayoutPlan(PLAN_A.id)).rejects.toThrow(
        /locked to another account/,
      );
      await expect(saved.clonePayoutPlan(PLAN_A)).rejects.toThrow(
        /locked to another account/,
      );
      await saved.refreshPayoutPlans();
    });

    expect(mockAddPayoutPlan).not.toHaveBeenCalled();
    expect(mockUpdatePayoutPlan).not.toHaveBeenCalled();
    expect(mockDeletePayoutPlan).not.toHaveBeenCalled();
    expect(mockGetAllPayoutPlans).toHaveBeenCalledTimes(readsBefore);
    const rendersAfter = renders.slice(rendersBefore);
    expect(
      rendersAfter.some((item) => item.payoutPlans.some((plan) => plan.id === PLAN_A.id)),
    ).toBe(false);
    expect(rendersAfter.some((item) => item.error !== null)).toBe(false);
  });

  it('refreshes the verified scope when sync-complete fires', async () => {
    mockGetAllPayoutPlans
      .mockResolvedValueOnce([PLAN_A])
      .mockResolvedValueOnce([{ ...PLAN_A, label: 'Refreshed Plan' }]);
    mockPublishScope(OWNER_A);
    render(<PayoutPlansProbe onRender={() => {}} />);
    await waitFor(() => expect(screen.queryByText('Owner A Plan')).not.toBeNull());

    await act(async () => {
      window.dispatchEvent(new CustomEvent('sync-complete'));
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => expect(screen.queryByText('Refreshed Plan')).not.toBeNull());
    expect(mockGetAllPayoutPlans).toHaveBeenCalledTimes(2);
  });
});
