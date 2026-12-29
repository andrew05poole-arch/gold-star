/**
 * Plain-English copy for the health-data connection state (#79), shared by
 * onboarding's alert and Profile's "Health data" card so both say the same
 * thing. Pure (no React / native imports) so it's unit-testable.
 */
import type { PermissionStatus } from './types';

export type HealthConnectionAction = 'connect' | 'open-settings';

export interface HealthConnectionCopy {
  title: string;
  body: string;
  /** Main button, or null when there's nothing the user can do in-app. */
  primaryAction: { kind: HealthConnectionAction; label: string } | null;
  /** Optional second button (e.g. "Try again" next to "Open Settings"). */
  secondaryAction: { kind: HealthConnectionAction; label: string } | null;
  /** Show the title in the warning colour. */
  isProblem: boolean;
}

/** 'ios' | 'android' | anything else (web, etc.) — matches React Native's Platform.OS. */
export type PlatformName = string;

export function healthSourceName(platform: PlatformName): string {
  if (platform === 'ios') return 'Apple Health';
  if (platform === 'android') return 'Health Connect';
  return 'your health app';
}

export function describeHealthConnection(
  status: PermissionStatus,
  platform: PlatformName,
  options: { isDemo?: boolean } = {},
): HealthConnectionCopy {
  const source = healthSourceName(platform);

  if (options.isDemo) {
    return {
      title: 'Using demo step data',
      body: `This build shows sample steps. Reading real steps from ${source} isn't switched on yet.`,
      primaryAction: null,
      secondaryAction: null,
      isProblem: false,
    };
  }

  switch (status) {
    case 'granted':
      return {
        title: `Connected to ${source}`,
        body: 'StepLeague can read your steps.',
        primaryAction: { kind: 'connect', label: 'Reconnect' },
        secondaryAction: null,
        isProblem: false,
      };
    case 'denied':
      return {
        title: 'Step access is off',
        body:
          platform === 'ios'
            ? 'Turn it on in Settings → Health → Data Access & Devices → StepLeague → Steps. StepLeague still works without it, but can\'t count your steps.'
            : `Allow StepLeague to read Steps in ${source}. StepLeague still works without it, but can't count your steps.`,
        primaryAction: { kind: 'open-settings', label: 'Open Settings' },
        secondaryAction: { kind: 'connect', label: 'Try again' },
        isProblem: true,
      };
    case 'unsupported':
      if (platform === 'android') {
        return {
          title: 'Health Connect needed',
          body:
            "This phone doesn't have Health Connect, or it needs an update. Install or update Health Connect from the Play Store, then tap Check again.",
          primaryAction: { kind: 'connect', label: 'Check again' },
          secondaryAction: null,
          isProblem: true,
        };
      }
      return {
        title: 'Not available on this device',
        body:
          platform === 'ios'
            ? "This device doesn't support Apple Health, so StepLeague can't read your steps here. Everything else still works."
            : 'Step tracking needs the StepLeague app on an iPhone or Android phone. Everything else still works.',
        primaryAction: null,
        secondaryAction: null,
        isProblem: true,
      };
    case 'undetermined':
    default:
      return {
        title: 'Not connected',
        body: `Connect ${source} so StepLeague can count your steps.`,
        primaryAction: { kind: 'connect', label: 'Connect' },
        secondaryAction: null,
        isProblem: false,
      };
  }
}
