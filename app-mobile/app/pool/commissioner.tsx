import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { colors, fontFamily, fontSize, radii, spacing } from '@/lib/theme';
import {
  closeSeason,
  computePoolStandings,
  getPoolProofs,
  getPoolRoster,
  getPoolSeason,
  markBuyinPaid,
  markPayoutPaid,
  overrideDay,
  verifyProof,
} from '@/lib/api/pool';
import { chicagoDateString, formatCents, type SeasonResult } from '@/lib/pool/rules';
import { errorMessage } from '@/lib/errorMessage';
import { showAlert } from '@/lib/alert';
import { ScreenContainer } from '@/components/ScreenContainer';
import { Avatar } from '@/components/Avatar';
import { Card } from '@/components/Card';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Text } from '@/components/Text';
import type { PoolMember, PoolProof, PoolSeason } from '@/lib/types';

export default function CommissionerScreen() {
  const { seasonId } = useLocalSearchParams<{ seasonId: string }>();
  const [season, setSeason] = useState<PoolSeason | null>(null);
  const [roster, setRoster] = useState<PoolMember[]>([]);
  const [proofs, setProofs] = useState<PoolProof[]>([]);
  const [result, setResult] = useState<SeasonResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [overrideFor, setOverrideFor] = useState<string | null>(null);
  const [ovDate, setOvDate] = useState('');
  const [ovReason, setOvReason] = useState('');

  const load = useCallback(() => {
    if (!seasonId) return;
    setLoading(true);
    setError(null);
    (async () => {
      const s = await getPoolSeason(seasonId);
      setSeason(s);
      const today = chicagoDateString(new Date(), s.timezone);
      const [members, allProofs] = await Promise.all([getPoolRoster(seasonId), getPoolProofs(seasonId)]);
      setRoster(members);
      setProofs(allProofs);
      setResult(computePoolStandings(s, members, allProofs, today));
      setOvDate(today);
    })()
      .catch((e) => setError(errorMessage(e, 'Could not load this season.')))
      .finally(() => setLoading(false));
  }, [seasonId]);

  useFocusEffect(useCallback(() => load(), [load]));

  async function run(fn: () => Promise<unknown>, failMsg: string) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      load();
    } catch (e) {
      setError(errorMessage(e, failMsg));
    } finally {
      setBusy(false);
    }
  }

  async function handleOverride(userId: string, outcome: 'hit' | 'miss') {
    if (!season) return;
    if (!ovReason.trim()) {
      setError('An override needs a written reason.');
      return;
    }
    await run(async () => {
      await overrideDay(season.id, userId, ovDate, outcome, ovReason.trim());
      setOverrideFor(null);
      setOvReason('');
    }, 'Could not override that day.');
  }

  function handleClose() {
    if (!season || !result) return;
    const eliminations = result.players
      .filter((p) => p.status === 'eliminated')
      .map((p) => ({
        user_id: p.userId,
        week: p.eliminatedWeek,
        eliminated_on: p.eliminatedOn,
        missed_days: p.missedDays,
        reason: p.reason,
      }));
    const payout = { pot_cents: result.potCents, why: result.why, splits: result.payoutCents };
    showAlert('Close this season?', 'This locks standings and records the payout. Players can no longer submit.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Close season',
        style: 'destructive',
        onPress: () => run(() => closeSeason(season.id, payout, eliminations), 'Could not close the season.'),
      },
    ]);
  }

  if (loading) {
    return (
      <ScreenContainer>
        <ActivityIndicator color={colors.primary} style={{ marginTop: spacing.xxl }} />
      </ScreenContainer>
    );
  }

  if (!season) {
    return (
      <ScreenContainer>
        <Text color={colors.danger}>{error ?? 'Season not found.'}</Text>
      </ScreenContainer>
    );
  }

  const pending = proofs.filter((p) => p.status === 'pending');
  const paidCount = roster.filter((m) => m.buyInPaid).length;
  const potCents = paidCount * season.buyInCents;
  const isClosed = season.status === 'closed';

  return (
    <ScreenContainer>
      <Text variant="title">Commissioner</Text>
      <Text variant="label">
        {season.name} · pool {formatCents(potCents)} · invite {season.inviteCode}
      </Text>
      {error ? <Text color={colors.danger}>{error}</Text> : null}

      {/* Roster + buy-ins */}
      <Text variant="heading">Roster & buy-ins</Text>
      {roster.map((m) => (
        <Card key={m.userId} style={{ gap: spacing.sm }}>
          <View style={styles.row}>
            <Avatar name={m.displayName} color={m.avatarColor} photoUrl={m.avatarUrl} size={40} />
            <View style={{ flex: 1 }}>
              <Text>{m.displayName}{m.isMe ? ' (you)' : ''}</Text>
              <Text variant="caption">joined {m.joinedOn}</Text>
            </View>
            <Pressable
              disabled={busy || isClosed}
              onPress={() => run(() => markBuyinPaid(season.id, m.userId, !m.buyInPaid), 'Could not update buy-in.')}
              style={[styles.pill, { backgroundColor: m.buyInPaid ? colors.secondary : colors.border }]}
            >
              <Text variant="caption" color={m.buyInPaid ? '#fff' : colors.textSecondary}>
                {m.buyInPaid ? 'PAID' : 'mark paid'}
              </Text>
            </Pressable>
          </View>

          {!isClosed ? (
            overrideFor === m.userId ? (
              <View style={{ gap: spacing.sm }}>
                <TextInput
                  value={ovDate}
                  onChangeText={setOvDate}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor={colors.textSecondary}
                  autoCapitalize="none"
                  style={styles.input}
                />
                <TextInput
                  value={ovReason}
                  onChangeText={setOvReason}
                  placeholder="Reason (required)"
                  placeholderTextColor={colors.textSecondary}
                  style={styles.input}
                />
                <View style={styles.row}>
                  <PrimaryButton label="Force HIT" variant="secondary" style={{ flex: 1 }} onPress={() => handleOverride(m.userId, 'hit')} />
                  <PrimaryButton label="Force MISS" style={{ flex: 1 }} onPress={() => handleOverride(m.userId, 'miss')} />
                </View>
                <PrimaryButton label="Cancel" variant="ghost" onPress={() => setOverrideFor(null)} />
              </View>
            ) : (
              <PrimaryButton label="Override a day" variant="ghost" onPress={() => setOverrideFor(m.userId)} />
            )
          ) : null}
        </Card>
      ))}

      {/* Proof queue */}
      <Text variant="heading">Proof to verify ({pending.length})</Text>
      {pending.length === 0 ? (
        <Card>
          <Text variant="caption">Nothing waiting.</Text>
        </Card>
      ) : (
        pending.map((p) => {
          const m = roster.find((r) => r.userId === p.userId);
          const hit = p.steps >= season.dailyTarget;
          return (
            <Card key={p.id} style={{ gap: spacing.sm }}>
              <Text>
                {m?.displayName ?? 'Player'} — {p.claimDate}
              </Text>
              <Text variant="caption" color={hit ? colors.secondary : colors.danger}>
                {p.steps.toLocaleString()} steps ({hit ? 'hit' : 'miss'}){p.screenshotPath ? ' · screenshot attached' : ''}
              </Text>
              <View style={styles.row}>
                <PrimaryButton label="Verify" variant="secondary" style={{ flex: 1 }} onPress={() => run(() => verifyProof(p.id, true), 'Could not verify.')} />
                <PrimaryButton label="Reject" style={{ flex: 1 }} onPress={() => run(() => verifyProof(p.id, false), 'Could not reject.')} />
              </View>
            </Card>
          );
        })
      )}

      {/* Payout / close */}
      <Text variant="heading">Payout</Text>
      <Card style={{ gap: spacing.sm }}>
        <Text variant="caption">{result?.why}</Text>
        {Object.entries(result?.payoutCents ?? {}).map(([userId, cents]) => {
          const m = roster.find((r) => r.userId === userId);
          return (
            <View key={userId} style={styles.row}>
              <Text style={{ flex: 1 }}>{m?.displayName ?? userId}</Text>
              <Text>{formatCents(cents)}</Text>
              {isClosed ? (
                <Pressable
                  disabled={busy}
                  onPress={() => run(() => markPayoutPaid(season.id, userId), 'Could not mark payout.')}
                  style={[styles.pill, { backgroundColor: colors.border }]}
                >
                  <Text variant="caption" color={colors.textSecondary}>mark paid</Text>
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </Card>

      {!isClosed ? (
        <PrimaryButton label="Close season & compute payout" onPress={handleClose} loading={busy} />
      ) : (
        <Text variant="label" color={colors.secondary}>Season closed. Pay survivors off-app, then mark each paid.</Text>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  pill: { paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radii.full },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontFamily: fontFamily.semibold,
    fontSize: fontSize.md,
    color: colors.textPrimary,
  },
});
