import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { Linking, Platform } from 'react-native';

jest.mock('@/lib/useStepData', () => ({
  activeProvider: { getPermissionStatus: jest.fn(), requestPermission: jest.fn() },
  USE_REAL_HEALTH_PROVIDER: true,
}));

import { HealthConnectionCard } from '../HealthConnectionCard';
import { activeProvider } from '@/lib/useStepData';

const mockGetStatus = activeProvider.getPermissionStatus as jest.Mock;
const mockRequest = activeProvider.requestPermission as jest.Mock;

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

describe('HealthConnectionCard', () => {
  it('shows the unsupported-device copy on Android and lets the user check again', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    mockGetStatus.mockResolvedValue('unsupported');
    mockRequest.mockResolvedValue('granted');

    const { findByText } = await render(<HealthConnectionCard />);
    await findByText('Health Connect needed');

    const button = await findByText('Check again');
    await act(async () => {
      fireEvent.press(button);
    });

    expect(mockRequest).toHaveBeenCalledTimes(1);
    await findByText('Connected to Health Connect');
  });

  it('shows "Step access is off" with Open Settings after a denial', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    mockGetStatus.mockResolvedValue('undetermined');
    mockRequest.mockResolvedValue('denied');

    const { findByText } = await render(<HealthConnectionCard />);
    const connect = await findByText('Connect');
    await act(async () => {
      fireEvent.press(connect);
    });

    await findByText('Step access is off');
    fireEvent.press(await findByText('Open Settings'));
    expect(openSettings).toHaveBeenCalledTimes(1);
  });

  it('offers no button on a device that can never provide step data', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    mockGetStatus.mockResolvedValue('unsupported');

    const { findByText, queryByText } = await render(<HealthConnectionCard />);
    await findByText('Not available on this device');
    expect(queryByText('Connect')).toBeNull();
    expect(queryByText('Check again')).toBeNull();
  });
});
