import 'fake-indexeddb/auto';

if (typeof globalThis.structuredClone !== 'function') {
  globalThis.structuredClone = (val: unknown) => JSON.parse(JSON.stringify(val));
}

import { STORES } from './constants';
import {
  addCashDenomination,
  clearAllLocalData,
  deleteCashDenominationsByDate,
  getCashDenominationsForAccountDate,
  getAllCashDenominations,
  getDB,
} from './idb';

const onlineBefore = navigator.onLine;

beforeAll(() => {
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
});

afterAll(() => {
  Object.defineProperty(navigator, 'onLine', { value: onlineBefore, configurable: true });
});

beforeEach(async () => {
  await clearAllLocalData();
  localStorage.clear();
  localStorage.setItem('lastUserId', 'user-cash');
});

test('addCashDenomination requires a non-null accountId and stores the scope', async () => {
  await expect(
    addCashDenomination({
      // @ts-expect-error testing runtime guard
      accountId: null,
      date: '2026-12-30',
      denomination: 100,
      count: 1,
    }),
  ).rejects.toThrow(/accountId/i);
  await expect(
    addCashDenomination({
      accountId: '   ',
      date: '2026-12-30',
      denomination: 100,
      count: 1,
    }),
  ).rejects.toThrow(/accountId/i);

  const id = await addCashDenomination({
    accountId: 'acct-cash-a',
    date: '2026-12-30',
    denomination: 100,
    count: 3,
  });
  const db = await getDB();
  expect(await db.get(STORES.CASH_DENOMINATIONS, id)).toEqual({
    id,
    accountId: 'acct-cash-a',
    date: '2026-12-30',
    denomination: 100,
    count: 3,
  });
  const queue = await db.getAll(STORES.SYNC_QUEUE);
  expect(queue.find((entry) => entry.recordId === id)?.payload).toMatchObject({
    accountId: 'acct-cash-a',
  });
});

test('scoped reads and deletes only affect the matching account and date', async () => {
  await addCashDenomination({
    accountId: 'acct-cash-a',
    date: '2026-12-30',
    denomination: 100,
    count: 2,
  });
  await addCashDenomination({
    accountId: 'acct-cash-a',
    date: '2026-12-30',
    denomination: 50,
    count: 1,
  });
  await addCashDenomination({
    accountId: 'acct-cash-a',
    date: '2026-12-31',
    denomination: 20,
    count: 4,
  });
  await addCashDenomination({
    accountId: 'acct-cash-b',
    date: '2026-12-30',
    denomination: 100,
    count: 9,
  });
  const db = await getDB();
  // Legacy unresolved row (null accountId) must survive scoped mutations.
  await db.put(STORES.CASH_DENOMINATIONS, {
    id: 'legacy-null',
    accountId: null,
    date: '2026-12-30',
    denomination: 100,
    count: 7,
  });
  await db.clear(STORES.SYNC_QUEUE);
  await db.clear(STORES.SYNC_DELETIONS);

  const aDate = await getCashDenominationsForAccountDate('acct-cash-a', '2026-12-30');
  expect(aDate.map((r) => r.denomination).sort((a, b) => a - b)).toEqual([50, 100]);
  expect((await getCashDenominationsForAccountDate('acct-cash-b', '2026-12-30')).length).toBe(1);
  expect((await getCashDenominationsForAccountDate('acct-cash-a', '2026-12-31')).length).toBe(1);
  // Null/legacy rows are never attributed to an account scope.
  expect(
    (await getCashDenominationsForAccountDate('acct-cash-a', '2026-12-30')).some(
      (r) => r.accountId === null,
    ),
  ).toBe(false);

  await deleteCashDenominationsByDate('2026-12-30', 'acct-cash-a');

  const remaining = await getAllCashDenominations();
  expect(
    remaining
      .map((r) => `${r.accountId ?? 'null'}:${r.date}:${r.denomination}`)
      .sort(),
  ).toEqual([
    'acct-cash-a:2026-12-31:20',
    'acct-cash-b:2026-12-30:100',
    'null:2026-12-30:100',
  ]);
  const queue = await db.getAll(STORES.SYNC_QUEUE);
  expect(queue.filter((entry) => entry.operation === 'delete')).toHaveLength(2);
  expect(
    queue
      .filter((entry) => entry.operation === 'delete')
      .every((entry) => entry.storeName === STORES.CASH_DENOMINATIONS),
  ).toBe(true);
  const deletions = await db.getAll(STORES.SYNC_DELETIONS);
  expect(deletions).toHaveLength(2);
  expect(deletions.map((d) => (d.payload as { accountId: string }).accountId)).toEqual([
    'acct-cash-a',
    'acct-cash-a',
  ]);
  await expect(deleteCashDenominationsByDate('2026-12-30', '')).rejects.toThrow(/accountId/i);
});
