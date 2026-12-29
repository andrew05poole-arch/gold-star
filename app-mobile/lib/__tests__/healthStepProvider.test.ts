/**
 * Permission-state tests for the real provider (#79). The native health
 * libraries are mocked — their real native modules only exist in a dev
 * client build, never in Jest.
 */
const mockHealthConnect = {
  SdkAvailabilityStatus: { SDK_UNAVAILABLE: 1, SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED: 2, SDK_AVAILABLE: 3 },
  getSdkStatus: jest.fn(),
  initialize: jest.fn(),
  requestPermission: jest.fn(),
  getGrantedPermissions: jest.fn(),
};
jest.mock('react-native-health-connect', () => mockHealthConnect);

// Mirrors the real package's runtime shape: `module.exports = HealthKit`
// (no `default`, no runtime `HealthPermission` enum), with permission names
// on `Constants.Permissions`.
const mockAppleHealthKit = {
  isAvailable: jest.fn(),
  initHealthKit: jest.fn(),
  Constants: { Permissions: { StepCount: 'StepCount', DistanceWalkingRunning: 'DistanceWalkingRunning' } },
};
jest.mock('react-native-health', () => mockAppleHealthKit);

import { Platform } from 'react-native';
import { healthStepProvider } from '../healthStepProvider';

function setPlatform(os: string) {
  jest.replaceProperty(Platform, 'OS', os as typeof Platform.OS);
}

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

describe('healthStepProvider permission (Android / Health Connect)', () => {
  beforeEach(() => setPlatform('android'));

  it("reports 'unsupported' when Health Connect isn't installed, without prompting", async () => {
    mockHealthConnect.getSdkStatus.mockResolvedValue(1);
    await expect(healthStepProvider.requestPermission()).resolves.toBe('unsupported');
    expect(mockHealthConnect.requestPermission).not.toHaveBeenCalled();
  });

  it("reports 'unsupported' when Health Connect needs an update", async () => {
    mockHealthConnect.getSdkStatus.mockResolvedValue(2);
    await expect(healthStepProvider.requestPermission()).resolves.toBe('unsupported');
  });

  it("reports 'denied' when Health Connect is there but Steps wasn't granted", async () => {
    mockHealthConnect.getSdkStatus.mockResolvedValue(3);
    mockHealthConnect.initialize.mockResolvedValue(true);
    mockHealthConnect.requestPermission.mockResolvedValue([]);
    await expect(healthStepProvider.requestPermission()).resolves.toBe('denied');
  });

  it("reports 'granted' when Steps read access is granted", async () => {
    mockHealthConnect.getSdkStatus.mockResolvedValue(3);
    mockHealthConnect.initialize.mockResolvedValue(true);
    mockHealthConnect.requestPermission.mockResolvedValue([{ recordType: 'Steps', accessType: 'read' }]);
    await expect(healthStepProvider.requestPermission()).resolves.toBe('granted');
  });

  it('checks status without prompting', async () => {
    mockHealthConnect.getSdkStatus.mockResolvedValue(3);
    mockHealthConnect.initialize.mockResolvedValue(true);
    mockHealthConnect.getGrantedPermissions.mockResolvedValue([{ recordType: 'Steps', accessType: 'read' }]);
    await expect(healthStepProvider.getPermissionStatus!()).resolves.toBe('granted');
    expect(mockHealthConnect.requestPermission).not.toHaveBeenCalled();

    mockHealthConnect.getGrantedPermissions.mockResolvedValue([]);
    await expect(healthStepProvider.getPermissionStatus!()).resolves.toBe('undetermined');
  });

  it("reports 'unsupported' when the native module throws (e.g. not linked)", async () => {
    mockHealthConnect.getSdkStatus.mockRejectedValue(new Error('native module missing'));
    await expect(healthStepProvider.requestPermission()).resolves.toBe('unsupported');
    await expect(healthStepProvider.getPermissionStatus!()).resolves.toBe('unsupported');
  });
});

describe('healthStepProvider permission (iOS / HealthKit)', () => {
  beforeEach(() => setPlatform('ios'));

  it("reports 'unsupported' on a device without HealthKit", async () => {
    mockAppleHealthKit.isAvailable.mockImplementation((cb: (e: unknown, ok: boolean) => void) => cb(null, false));
    await expect(healthStepProvider.requestPermission()).resolves.toBe('unsupported');
    expect(mockAppleHealthKit.initHealthKit).not.toHaveBeenCalled();
  });

  it("reports 'granted' after the HealthKit prompt completes", async () => {
    mockAppleHealthKit.isAvailable.mockImplementation((cb: (e: unknown, ok: boolean) => void) => cb(null, true));
    mockAppleHealthKit.initHealthKit.mockImplementation((_p: unknown, cb: (e: unknown) => void) => cb(null));
    await expect(healthStepProvider.requestPermission()).resolves.toBe('granted');
    expect(mockAppleHealthKit.initHealthKit).toHaveBeenCalledWith(
      { permissions: { read: ['StepCount', 'DistanceWalkingRunning'], write: [] } },
      expect.any(Function),
    );
  });

  it("reports 'denied' when the HealthKit request errors", async () => {
    mockAppleHealthKit.isAvailable.mockImplementation((cb: (e: unknown, ok: boolean) => void) => cb(null, true));
    mockAppleHealthKit.initHealthKit.mockImplementation((_p: unknown, cb: (e: unknown) => void) => cb('error'));
    await expect(healthStepProvider.requestPermission()).resolves.toBe('denied');
  });

  it("can't know read access without prompting, so says 'undetermined'", async () => {
    mockAppleHealthKit.isAvailable.mockImplementation((cb: (e: unknown, ok: boolean) => void) => cb(null, true));
    await expect(healthStepProvider.getPermissionStatus!()).resolves.toBe('undetermined');
  });
});

describe('healthStepProvider permission (web)', () => {
  it("reports 'unsupported'", async () => {
    setPlatform('web');
    await expect(healthStepProvider.requestPermission()).resolves.toBe('unsupported');
    await expect(healthStepProvider.getPermissionStatus!()).resolves.toBe('unsupported');
  });
});
