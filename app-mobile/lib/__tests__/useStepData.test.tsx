/**
 * Hook-level tests for useStepData's sync triggers (#80): the first mount
 * syncs once, and returning to the foreground syncs again.
 */
jest.mock('@/lib/api/stepRecords', () => ({
  upsertTodayStepRecord: jest.fn().mockResolvedValue(undefined),
}));

import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { activeProvider, useStepData } from '../useStepData';
import { resetStepSyncForTests } from '../stepSync';

let appStateHandler: ((state: AppStateStatus) => void) | null = null;

beforeEach(() => {
  resetStepSyncForTests();
  appStateHandler = null;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
    appStateHandler = handler as (state: AppStateStatus) => void;
    return { remove: jest.fn() } as any;
  });
  jest.spyOn(activeProvider, 'getSnapshot').mockResolvedValue({
    todaySteps: 1234,
    dailyGoal: 10_000,
    streakDays: 0,
    source: 'mock',
    weeklyHistory: [],
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('useStepData', () => {
  it('syncs once on first mount and exposes the result', async () => {
    const { result } = await renderHook(() => useStepData());

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.data?.todaySteps).toBe(1234);
    expect(result.current.lastSyncedAt).toBeInstanceOf(Date);
    expect(activeProvider.getSnapshot).toHaveBeenCalledTimes(1);
  });

  it('does not re-sync when a second screen mounts the hook', async () => {
    const first = await renderHook(() => useStepData());
    await waitFor(() => expect(first.result.current.isLoading).toBe(false));

    const second = await renderHook(() => useStepData());
    expect(second.result.current.data?.todaySteps).toBe(1234);
    expect(activeProvider.getSnapshot).toHaveBeenCalledTimes(1);
  });

  it('retries on the next mount if the previous sync failed', async () => {
    (activeProvider.getSnapshot as jest.Mock).mockRejectedValueOnce(new Error('not ready'));
    const first = await renderHook(() => useStepData());
    await waitFor(() => expect(first.result.current.syncFailed).toBe(true));

    const second = await renderHook(() => useStepData());
    await waitFor(() => expect(second.result.current.syncFailed).toBe(false));
    expect(second.result.current.data?.todaySteps).toBe(1234);
    expect(activeProvider.getSnapshot).toHaveBeenCalledTimes(2);
  });

  it('re-syncs when the app comes back to the foreground', async () => {
    const { result } = await renderHook(() => useStepData());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    (activeProvider.getSnapshot as jest.Mock).mockResolvedValueOnce({
      todaySteps: 5678,
      dailyGoal: 10_000,
      streakDays: 0,
      source: 'mock',
      weeklyHistory: [],
    });

    await act(async () => {
      appStateHandler?.('background');
      appStateHandler?.('active');
    });

    await waitFor(() => expect(result.current.data?.todaySteps).toBe(5678));
    expect(activeProvider.getSnapshot).toHaveBeenCalledTimes(2);
  });

  it('syncNow() re-reads steps on demand', async () => {
    const { result } = await renderHook(() => useStepData());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await result.current.syncNow();
    });

    expect(activeProvider.getSnapshot).toHaveBeenCalledTimes(2);
  });
});
