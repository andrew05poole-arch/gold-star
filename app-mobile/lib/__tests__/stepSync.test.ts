/**
 * Unit tests for the shared step-sync store (lib/stepSync.ts). Mocks the
 * `lib/api/stepRecords` boundary, same convention as
 * lib/__tests__/historicalStepImport.test.ts.
 */
jest.mock('@/lib/api/stepRecords', () => ({
  upsertTodayStepRecord: jest.fn(),
}));

import { getStepSyncState, resetStepSyncForTests, subscribeStepSync, syncSteps } from '../stepSync';
import { upsertTodayStepRecord } from '@/lib/api/stepRecords';
import type { StepDataProvider } from '../useStepData';
import type { StepSnapshot } from '../types';

const mockUpsert = upsertTodayStepRecord as jest.Mock;

function snapshot(todaySteps: number): StepSnapshot {
  return { todaySteps, dailyGoal: 10_000, streakDays: 0, source: 'mock', weeklyHistory: [] };
}

function providerReturning(...results: Array<StepSnapshot | Error>): StepDataProvider & { getSnapshot: jest.Mock } {
  const getSnapshot = jest.fn();
  for (const r of results) {
    if (r instanceof Error) getSnapshot.mockRejectedValueOnce(r);
    else getSnapshot.mockResolvedValueOnce(r);
  }
  return { getSnapshot, requestPermission: jest.fn(), getHistoricalDailySteps: jest.fn() };
}

beforeEach(() => {
  resetStepSyncForTests();
  mockUpsert.mockReset();
});

describe('syncSteps', () => {
  it('starts in a loading state with nothing synced', () => {
    expect(getStepSyncState()).toMatchObject({ data: null, isLoading: true, isSyncing: false, syncFailed: false, lastSyncedAt: null });
  });

  it('stores the snapshot and a sync time after a successful read + write', async () => {
    mockUpsert.mockResolvedValue(undefined);
    const provider = providerReturning(snapshot(4200));

    await syncSteps(provider);

    const state = getStepSyncState();
    expect(state.data?.todaySteps).toBe(4200);
    expect(state.lastSyncedAt).toBeInstanceOf(Date);
    expect(state).toMatchObject({ isLoading: false, isSyncing: false, syncFailed: false });
    expect(mockUpsert).toHaveBeenCalledWith(4200, 'mock');
  });

  it('flags a failed write but still shows the steps it read', async () => {
    mockUpsert.mockRejectedValue(new Error('network down'));

    await syncSteps(providerReturning(snapshot(5000)));

    const state = getStepSyncState();
    expect(state.syncFailed).toBe(true);
    expect(state.data?.todaySteps).toBe(5000);
    expect(state.lastSyncedAt).toBeNull();
    expect(state.isLoading).toBe(false);
  });

  it('flags a failed provider read and stops loading instead of hanging', async () => {
    await syncSteps(providerReturning(new Error('health unavailable')));

    const state = getStepSyncState();
    expect(state).toMatchObject({ data: null, isLoading: false, isSyncing: false, syncFailed: true });
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it('clears the failure once a retry succeeds, and keeps the newest steps', async () => {
    mockUpsert.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
    const provider = providerReturning(snapshot(1000), snapshot(1500));

    await syncSteps(provider);
    expect(getStepSyncState().syncFailed).toBe(true);

    await syncSteps(provider);
    const state = getStepSyncState();
    expect(state.syncFailed).toBe(false);
    expect(state.data?.todaySteps).toBe(1500);
    expect(state.lastSyncedAt).toBeInstanceOf(Date);
  });

  it('shares one in-flight run between overlapping callers', async () => {
    mockUpsert.mockResolvedValue(undefined);
    const provider = providerReturning(snapshot(300));

    const first = syncSteps(provider);
    const second = syncSteps(provider);
    expect(second).toBe(first);
    expect(getStepSyncState().isSyncing).toBe(true);
    await Promise.all([first, second]);

    expect(provider.getSnapshot).toHaveBeenCalledTimes(1);
    expect(mockUpsert).toHaveBeenCalledTimes(1);
  });

  it('notifies subscribers on every state change', async () => {
    mockUpsert.mockResolvedValue(undefined);
    const listener = jest.fn();
    const unsubscribe = subscribeStepSync(listener);

    await syncSteps(providerReturning(snapshot(10)));
    expect(listener).toHaveBeenCalled();

    listener.mockClear();
    unsubscribe();
    await syncSteps(providerReturning(snapshot(20)));
    expect(listener).not.toHaveBeenCalled();
  });
});
