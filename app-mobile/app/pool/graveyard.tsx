import { useCallback, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { colors, spacing } from '@/lib/theme';
import { computePoolStandings, getPoolProofs, getPoolRoster, getPoolSeason } from '@/lib/api/pool';
import { chicagoDateString } from '@/lib/pool/rules';
import { errorMessage } from '@/lib/errorMessage';
import { ScreenContainer } from '@/components/ScreenContainer';
import { Avatar } from '@/components/Avatar';
import { Card } from '@/components/Card';
import { Text } from '@/components/Text';
import type { PoolMember } from '@/lib/types';
import type { PlayerOutcome } from '@/lib/pool/rules';

export default function GraveyardScreen() {
  const { seasonId } = useLocalSearchParams<{ seasonId: string }>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [eliminated, setEliminated] = useState<{ outcome: PlayerOutcome; member: PoolMember }[]>([]);

  const load = useCallback(() => {
    if (!seasonId) return;
    setLoading(true);
    setError(null);
    (async () => {
      const season = await getPoolSeason(seasonId);
      const today = chicagoDateString(new Date(), season.timezone);
      const [roster, proofs] = await Promise.all([getPoolRoster(seasonId), getPoolProofs(seasonId)]);
      const result = computePoolStandings(season, roster, proofs, today);
      const out = result.players
        .filter((p) => p.status === 'eliminated')
        .map((outcome) => ({ outcome, member: roster.find((m) => m.userId === outcome.userId)! }))
        .filter((x) => x.member)
        .sort((a, b) => (a.outcome.eliminatedOn ?? '').localeCompare(b.outcome.eliminatedOn ?? ''));
      setEliminated(out);
    })()
      .catch((e) => setError(errorMessage(e, 'Could not load the graveyard.')))
      .finally(() => setLoading(false));
  }, [seasonId]);

  useFocusEffect(useCallback(() => load(), [load]));

  if (loading) {
    return (
      <ScreenContainer>
        <ActivityIndicator color={colors.primary} style={{ marginTop: spacing.xxl }} />
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer>
      <Text variant="title">⚰️ Graveyard</Text>
      <Text variant="label">Who's out, which week got them, and the exact days they missed.</Text>
      {error ? <Text color={colors.danger}>{error}</Text> : null}
      {eliminated.length === 0 ? (
        <Card>
          <Text>Nobody's out yet. Keep walking.</Text>
        </Card>
      ) : (
        eliminated.map(({ outcome, member }) => (
          <Card key={outcome.userId} style={styles.row}>
            <Avatar name={member.displayName} color={member.avatarColor} photoUrl={member.avatarUrl} size={44} />
            <View style={{ flex: 1, gap: spacing.xs }}>
              <Text>{member.displayName}</Text>
              <Text variant="caption" color={colors.danger}>
                Out in week {outcome.eliminatedWeek} · eliminated {outcome.eliminatedOn}
              </Text>
              {outcome.missedDays.length > 0 ? (
                <Text variant="caption">Missed: {outcome.missedDays.join(', ')}</Text>
              ) : null}
            </View>
          </Card>
        ))
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
});
