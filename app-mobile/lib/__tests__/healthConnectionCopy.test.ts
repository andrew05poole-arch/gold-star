import { describeHealthConnection, healthSourceName } from '../healthConnectionCopy';

describe('describeHealthConnection', () => {
  it('names the right health app per platform', () => {
    expect(healthSourceName('ios')).toBe('Apple Health');
    expect(healthSourceName('android')).toBe('Health Connect');
    expect(healthSourceName('web')).toBe('your health app');
  });

  it('tells an unsupported device apart from a denied permission', () => {
    const denied = describeHealthConnection('denied', 'android');
    const unsupported = describeHealthConnection('unsupported', 'android');
    expect(denied.title).not.toBe(unsupported.title);
    expect(denied.primaryAction?.kind).toBe('open-settings');
    expect(unsupported.body).toMatch(/Health Connect/);
    expect(unsupported.primaryAction).toEqual({ kind: 'connect', label: 'Check again' });
  });

  it('offers no button where nothing can be done in-app (web, iPad without Health)', () => {
    expect(describeHealthConnection('unsupported', 'web').primaryAction).toBeNull();
    expect(describeHealthConnection('unsupported', 'ios').primaryAction).toBeNull();
    expect(describeHealthConnection('unsupported', 'ios').body).toMatch(/Apple Health/);
  });

  it('offers Open Settings plus a retry when access is off', () => {
    const copy = describeHealthConnection('denied', 'ios');
    expect(copy.isProblem).toBe(true);
    expect(copy.primaryAction).toEqual({ kind: 'open-settings', label: 'Open Settings' });
    expect(copy.secondaryAction).toEqual({ kind: 'connect', label: 'Try again' });
  });

  it('offers Connect when not asked yet, and Reconnect once connected', () => {
    expect(describeHealthConnection('undetermined', 'ios').primaryAction?.label).toBe('Connect');
    expect(describeHealthConnection('granted', 'ios')).toMatchObject({
      title: 'Connected to Apple Health',
      primaryAction: { kind: 'connect', label: 'Reconnect' },
      isProblem: false,
    });
  });

  it('is honest about demo data in builds without real health access', () => {
    const copy = describeHealthConnection('granted', 'android', { isDemo: true });
    expect(copy.title).toBe('Using demo step data');
    expect(copy.primaryAction).toBeNull();
  });
});
