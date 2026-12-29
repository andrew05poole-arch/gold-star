import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { colors, fontFamily, spacing } from '@/lib/theme';
import { useStepData } from '@/lib/useStepData';
import { importHistoricalSteps } from '@/lib/historicalStepImport';
import { formatRelativeTime } from '@/lib/format';
import { track } from '@/lib/analytics';
import type { HistoricalImportResult, ImportRangeDays } from '@/lib/types';
import { Card } from './Card';
import { PrimaryButton } from './PrimaryButton';
import { Text } from './Text';

const PROFILE_IMPORT_RANGE: ImportRangeDays = 30;

/** Plain-English outcome of a Profile-triggered history import. Exported for tests. */
export function historyImportMessage(result: HistoricalImportResult): { text: string; isError: boolean } {
  const days = result.importedDays + result.updatedDays;
  const dayWord = days === 1 ? 'day' : 'days';
  switch (result.status) {
    case 'completed':
      return { text: `Imported ${days} ${dayWord} of step history.`, isError: false };
    case 'partial':
      return { text: `Imported ${days} ${dayWord} of step history. Some days couldn't be read.`, isError: false };
    case 'no-data':
      return { text: 'No step history found for the last 30 days.', isError: false };
    case 'permission-denied':
      return { text: PERMISSION_OFF_MESSAGE, isError: true };
    case 'failed':
    default:
      return { text: "Couldn't import your history right now. Please try again.", isError: true };
  }
}

const PERMISSION_OFF_MESSAGE =
  "StepLeague can't read your steps. Allow step access in your device's Health settings, then try again.";

/**
 * Profile's "Step sync" section (#81): shows whether today's steps made it
 * to the server, a "Sync now" button to retry on demand, and a way to re-run
 * the historical import that onboarding promises can be retried "later from
 * your Profile".
 */
export function StepSyncCard() {
  const { isSyncing, lastSyncedAt, syncFailed, syncNow, requestPermission } = useStepData();
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState<{ text: string; isError: boolean } | null>(null);

  async function handleSyncNow() {
    track('manual_sync_tapped', { previously_failed: syncFailed });
    await syncNow();
  }

  async function handleImport() {
    setImportMessage(null);
    setImporting(true);
    try {
      const permission = await requestPermission();
      if (permission !== 'granted') {
        setImportMessage({ text: PERMISSION_OFF_MESSAGE, isError: true });
        return;
      }
      track('historical_import_started', { range_days: PROFILE_IMPORT_RANGE, entry_point: 'profile' });
      const result = await importHistoricalSteps({ rangeDays: PROFILE_IMPORT_RANGE, requestedAt: new Date() });
      track('historical_import_retry_result', { status: result.status, entry_point: 'profile' });
      setImportMessage(historyImportMessage(result));
    } catch {
      setImportMessage({ text: "Couldn't import your history right now. Please try again.", isError: true });
    } finally {
      setImporting(false);
    }
  }

  let statusText: string;
  if (isSyncing) {
    statusText = 'Syncing your steps…';
  } else if (syncFailed) {
    statusText = lastSyncedAt
      ? `Last sync failed. Last successful sync ${formatRelativeTime(lastSyncedAt.toISOString())}.`
      : "Last sync failed — today's steps haven't been saved yet.";
  } else if (lastSyncedAt) {
    statusText = `Last synced ${formatRelativeTime(lastSyncedAt.toISOString())}.`;
  } else {
    statusText = 'Not synced yet.';
  }

  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>Step sync</Text>
      <Card style={styles.card}>
        <Text style={styles.hint}>Your steps sync when you open the app. Tap below to sync again now.</Text>
        <Text style={[styles.status, syncFailed && !isSyncing && styles.statusError]}>{statusText}</Text>
        <PrimaryButton label="Sync now" onPress={handleSyncNow} loading={isSyncing} style={styles.button} />

        <View style={styles.divider} />

        <Text style={styles.hint}>
          Import your last 30 days of steps for personal comparisons. Imported history doesn't count toward live
          competitions.
        </Text>
        {importMessage && (
          <Text style={[styles.status, importMessage.isError && styles.statusError]}>{importMessage.text}</Text>
        )}
        <PrimaryButton
          label="Import step history"
          variant="secondary"
          onPress={handleImport}
          loading={importing}
          style={styles.button}
        />
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.sm, marginTop: spacing.md },
  sectionTitle: { fontFamily: fontFamily.extraBold, fontSize: 18, color: colors.textPrimary },
  card: { gap: spacing.xs },
  hint: { fontFamily: fontFamily.semibold, fontSize: 12, color: colors.textSecondary, marginBottom: spacing.xs },
  status: { fontFamily: fontFamily.bold, fontSize: 13, color: colors.textPrimary },
  statusError: { color: colors.danger },
  button: { marginTop: spacing.sm },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: spacing.md },
});
