import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Platform, StyleSheet, View } from 'react-native';
import { colors, fontFamily, spacing } from '@/lib/theme';
import { activeProvider, USE_REAL_HEALTH_PROVIDER } from '@/lib/useStepData';
import { describeHealthConnection, type HealthConnectionAction } from '@/lib/healthConnectionCopy';
import { track } from '@/lib/analytics';
import type { PermissionStatus } from '@/lib/types';
import { Card } from './Card';
import { PrimaryButton } from './PrimaryButton';
import { Text } from './Text';

/**
 * Profile's "Health data" section (#79): shows whether StepLeague can read
 * steps from Apple Health / Health Connect, tells "unsupported device" apart
 * from "you said no", and offers the reconnect control onboarding promises
 * ("reconnect from your Profile").
 *
 * Talks to the provider directly (not via useStepData) so opening Profile
 * doesn't trigger an extra step sync.
 */
export function HealthConnectionCard() {
  const [status, setStatus] = useState<PermissionStatus | null>(null);
  const [working, setWorking] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    const check = activeProvider.getPermissionStatus?.() ?? Promise.resolve<PermissionStatus>('undetermined');
    check
      .catch((): PermissionStatus => 'undetermined')
      .then((s) => {
        if (mounted.current) setStatus(s);
      });
    return () => {
      mounted.current = false;
    };
  }, []);

  async function handleAction(kind: HealthConnectionAction) {
    if (kind === 'open-settings') {
      track('health_settings_opened', { platform: Platform.OS });
      Linking.openSettings().catch(() => {});
      return;
    }
    setWorking(true);
    track('health_reconnect_tapped', { platform: Platform.OS, previous_status: status ?? 'unknown' });
    try {
      const next = await activeProvider.requestPermission();
      track('health_reconnect_result', { platform: Platform.OS, status: next });
      if (mounted.current) setStatus(next);
    } catch {
      if (mounted.current) setStatus('unsupported');
    } finally {
      if (mounted.current) setWorking(false);
    }
  }

  const copy = status ? describeHealthConnection(status, Platform.OS, { isDemo: !USE_REAL_HEALTH_PROVIDER }) : null;

  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>Health data</Text>
      <Card style={styles.card}>
        {!copy ? (
          <ActivityIndicator color={colors.primary} />
        ) : (
          <>
            <Text style={[styles.title, copy.isProblem && styles.titleProblem]}>{copy.title}</Text>
            <Text style={styles.body}>{copy.body}</Text>
            {copy.primaryAction && (
              <PrimaryButton
                label={copy.primaryAction.label}
                onPress={() => handleAction(copy.primaryAction!.kind)}
                loading={working && copy.primaryAction.kind === 'connect'}
                style={styles.button}
              />
            )}
            {copy.secondaryAction && (
              <PrimaryButton
                label={copy.secondaryAction.label}
                variant="ghost"
                onPress={() => handleAction(copy.secondaryAction!.kind)}
                loading={working && copy.secondaryAction.kind === 'connect'}
                style={styles.button}
              />
            )}
          </>
        )}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.sm, marginTop: spacing.md },
  sectionTitle: { fontFamily: fontFamily.extraBold, fontSize: 18, color: colors.textPrimary },
  card: { gap: spacing.xs },
  title: { fontFamily: fontFamily.extraBold, fontSize: 16, color: colors.textPrimary },
  titleProblem: { color: colors.danger },
  body: { fontFamily: fontFamily.semibold, fontSize: 13, color: colors.textSecondary },
  button: { marginTop: spacing.sm },
});
