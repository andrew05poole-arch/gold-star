import React from 'react';
import { act, render, fireEvent, waitFor } from '@testing-library/react-native';

jest.mock('@/lib/useStepData', () => ({
  useStepData: jest.fn(),
}));
jest.mock('@/lib/historicalStepImport', () => ({
  importHistoricalSteps: jest.fn(),
}));

import { StepSyncCard, historyImportMessage } from '../StepSyncCard';
import { useStepData } from '@/lib/useStepData';
import { importHistoricalSteps } from '@/lib/historicalStepImport';

const mockUseStepData = useStepData as jest.Mock;
const mockImport = importHistoricalSteps as jest.Mock;

function hookValue(overrides: Record<string, unknown> = {}) {
  return {
    isSyncing: false,
    lastSyncedAt: null,
    syncFailed: false,
    syncNow: jest.fn().mockResolvedValue(undefined),
    requestPermission: jest.fn().mockResolvedValue('granted'),
    ...overrides,
  };
}

const baseResult = { importedDays: 0, updatedDays: 0, skippedDays: 0, startDate: '2026-11-29', endDate: '2026-12-28' };

afterEach(() => {
  jest.clearAllMocks();
});

describe('StepSyncCard', () => {
  it('shows a failure message and retries on "Sync now"', async () => {
    const value = hookValue({ syncFailed: true });
    mockUseStepData.mockReturnValue(value);

    const { findByText } = await render(<StepSyncCard />);

    await findByText("Last sync failed — today's steps haven't been saved yet.");
    fireEvent.press(await findByText('Sync now'));
    expect(value.syncNow).toHaveBeenCalledTimes(1);
  });

  it('says "Not synced yet" before any sync has finished', async () => {
    mockUseStepData.mockReturnValue(hookValue());
    const { findByText } = await render(<StepSyncCard />);
    await findByText('Not synced yet.');
  });

  it('re-runs the history import and reports how many days came in', async () => {
    mockUseStepData.mockReturnValue(hookValue());
    mockImport.mockResolvedValue({ ...baseResult, status: 'completed', importedDays: 28, updatedDays: 2 });

    const { findByText } = await render(<StepSyncCard />);
    const button = await findByText('Import step history');
    // Wrapped in act() so the async handler's state updates settle inside it.
    await act(async () => {
      fireEvent.press(button);
    });

    await findByText('Imported 30 days of step history.');
    expect(mockImport).toHaveBeenCalledWith(expect.objectContaining({ rangeDays: 30 }));
  });

  it('does not import when step access is off, and says how to fix it', async () => {
    mockUseStepData.mockReturnValue(hookValue({ requestPermission: jest.fn().mockResolvedValue('denied') }));

    const { findByText } = await render(<StepSyncCard />);
    const button = await findByText('Import step history');
    // Wrapped in act() so the async handler's state updates settle inside it.
    await act(async () => {
      fireEvent.press(button);
    });

    await findByText(/Allow step access/);
    await waitFor(() => expect(mockImport).not.toHaveBeenCalled());
  });
});

describe('historyImportMessage', () => {
  it('flags failures as errors', () => {
    expect(historyImportMessage({ ...baseResult, status: 'failed' }).isError).toBe(true);
  });

  it('uses the singular for one day', () => {
    expect(historyImportMessage({ ...baseResult, status: 'completed', importedDays: 1 }).text).toBe(
      'Imported 1 day of step history.',
    );
  });

  it('explains an empty result without calling it an error', () => {
    expect(historyImportMessage({ ...baseResult, status: 'no-data' })).toEqual({
      text: 'No step history found for the last 30 days.',
      isError: false,
    });
  });
});
