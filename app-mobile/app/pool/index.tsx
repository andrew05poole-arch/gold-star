import { useCallback, useState } from 'react';
import { ActivityIndicator, StyleSheet, TextInput, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { colors, fontFamily, fontSize, radii, spacing } from '@/lib/theme';
import {
  computePoolStandings,
  getActivePoolSeason,
  getPoolProofs,
  getPoolRoster,
  submitProof,
  uploadProofScreenshot,
} from '@/lib/api/pool';
import { chicagoDateString, formatCents, type SeasonResult } from '@/lib/pool/rules';
import { useStepData } from '@/lib/useStepData';
import { errorMessage } from '@/lib/errorMessage';
import { showAlert } from '@/lib/alert';
import { ScreenContainer } from '@/components/ScreenContainer';
import { Avatar } from '@/components/Avatar';
import { Card } from '@/components/Card';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Text } from '@/components/Text';
import type { PoolMember, PoolProof, PoolSeason } from '@/lib/types';

export default function PoolHomeScreen() {
  const router = useRouter();
  const { data: stepData } = useStepData();
  const [season, setSeason] = useState<PoolSeason | null>(null);
  const [roster, setRoster] = useState<PoolMember[]>([]);
  const [proofs, setProofs] = useState<PoolProof[]>([]);
  const [result, setResult] = useState<SeasonResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [steps, setSteps] = useState('');
  const [screenshotUri, setScreenshotUri] = useState<string | null>(null);
  const [screenshotType, setScreenshotType] = useState<string>('image/jpeg');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    getActivePoolSeason()
      .then(async (s) => {
        setSeason(s);
        if (!s) return;
        const today = chicagoDateString(new Date(), s.timezone);
        const [members, allProofs] = await Promise.all([getPoolRoster(s.id), getPoolProofs(s.id)]);
        setRoster(members);
        setProofs(allProofs);
        setResult(computePoolStandings(s, members, allProofs, today));

        const me = members.find((m) => m.isMe);
        const mine = allProofs.find((p) => p.userId === me?.userId && p.claimDate === today);
        setSteps(String(mine?.steps ?? stepData?.todaySteps ?? ''));
      })
      .catch((e) => setError(errorMessage(e, 'Could not load your pool.')))
      .finally(() => setLoading(false));
  }, [stepData?.todaySteps]);

  useFocusEffect(useCallback(() => load(), [load]));

  async function pickScreenshot() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      showAlert('Photo access needed', 'Enable photo access to attach a screenshot.');
      return;
    }
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.6,
    });
    if (res.canceled || !res.assets[0]) return;
    setScreenshotUri(res.assets[0].uri);
    setScreenshotType(res.assets[0].mimeType ?? 'image/jpeg');
  }

  async function handleSubmit() {
    if (!season) return;
    const n = parseInt(steps, 10);
    if (!Number.isFinite(n) || n < 0) {
      setError('Enter your step count for today.');
      return;
    }
    const today = chicagoDateString(new Date(), season.timezone);
    setSubmitting(true);
    setError(null);
    try {
      let path: string | null = null;
      if (screenshotUri) path = await uploadProofScreenshot(season.id, today, screenshotUri, screenshotType);
      await submitProof(season.id, today, n, path);
      setScreenshotUri(null);
      showAlert('Submitted', 'Your steps are in. The commissioner will verify them.');
      load();
    } catch (e) {
      setError(errorMessage(e, 'Could not submit your steps.'));
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <ScreenContainer>
        <ActivityIndicator color={colors.primary} style={{ marginTop: spacing.xxl }} />
      </ScreenContainer>
    );
  }

  // Empty state — no pool yet.
  if (!season) {
    return (
      <ScreenContainer>
        <Text variant="title">Commitment Pool</Text>
        <Text variant="label">
          Put a few dollars on the line, hit your daily steps, and outlast your friends. The survivors split the pot.
        </Text>
        <Card style={{ gap: spacing.md }}>
          <Text>You're not in a pool yet.</Text>
          <PrimaryButton label="Create a pool" onPress={() => router.push('/pool/create')} />
          <PrimaryButton label="Join with a code" variant="secondary" onPress={() => router.push('/pool/join')} />
        </Card>
        <Text variant="caption">A private pool among people who know each other — not a gambling product.</Text>
      </ScreenContainer>
    );
  }

  const me = roster.find((m) => m.isMe);
  const myOutcome = result?.players.find((p) => p.userId === me?.userId);
  const paidCount = roster.filter((m) => m.buyInPaid).length;
  const potCents = paidCount * season.buyInCents;
  const alive = (result?.players ?? []).filter((p) => p.status === 'alive');
  const eliminatedCount = (result?.players ?? []).length - alive.length;
  const projectedSplit = alive.length > 0 ? Math.floor(potCents / alive.length) : potCents;
  const today = chicagoDateString(new Date(), season.timezone);
  const withinWindow = today >= season.startsOn && today <= season.endsOn;
  const amEliminated = myOutcome?.status === 'eliminated';

  return (
    <ScreenContainer>
      <Text variant="title">{season.name}</Text>
      <Card style={{ gap: spacing.xs }}>
        <Row label="Status" value={season.status === 'closed' ? 'Closed' : withinWindow ? 'In progress' : 'Scheduled'} />
        <Row label="Dates" value={`${season.startsOn} → ${season.endsOn}`} />
        <Row label="Daily target" value={`${season.dailyTarget.toLocaleString()} steps`} />
        <Row label="Pool" value={`${formatCents(potCents)} (${paidCount} paid in)`} />
        <Row label="Still alive" value={`${alive.length} of ${roster.length}`} />
        <Row label="Projected split" value={alive.length > 0 ? `${formatCents(projectedSplit)} each` : '—'} />
        {me ? (
          <Text color={amEliminated ? colors.danger : colors.secondary} style={{ marginTop: spacing.sm }}>
            {amEliminated ? `You're out — eliminated in week ${myOutcome?.eliminatedWeek}.` : "You're still in it."}
          </Text>
        ) : null}
      </Card>

      {/* Today's proof */}
      {season.status !== 'closed' && withinWindow && !amEliminated ? (
        <Card style={{ gap: spacing.md }}>
          <Text variant="heading">Tonight's proof</Text>
          <Text variant="label">
            Submit today's steps by 11:59 PM ({season.timezone.replace('_', ' ')}). Prefilled from your phone when
            available — edit if needed.
          </Text>
          <View style={styles.field}>
            <Text variant="label">Steps today</Text>
            <TextInput
              value={steps}
              onChangeText={setSteps}
              keyboardType="number-pad"
              placeholder="0"
              placeholderTextColor={colors.textSecondary}
              style={styles.input}
            />
          </View>
          <PrimaryButton
            label={screenshotUri ? 'Screenshot attached ✓' : 'Attach screenshot (optional)'}
            variant="ghost"
            onPress={pickScreenshot}
          />
          <PrimaryButton label="Submit steps" onPress={handleSubmit} loading={submitting} />
        </Card>
      ) : null}

      {error ? <Text color={colors.danger}>{error}</Text> : null}

      {/* Standings */}
      <Text variant="heading">Standings</Text>
      {alive.map((p) => {
        const m = roster.find((r) => r.userId === p.userId);
        if (!m) return null;
        return (
          <Card key={p.userId} style={styles.standRow}>
            <Avatar name={m.displayName} color={m.avatarColor} photoUrl={m.avatarUrl} size={40} />
            <View style={{ flex: 1 }}>
              <Text>{m.displayName}{m.isMe ? ' (you)' : ''}</Text>
              <Text variant="caption">
                {p.totalSteps.toLocaleString()} steps · {p.totalMisses} miss{p.totalMisses === 1 ? '' : 'es'}
              </Text>
            </View>
            {!m.buyInPaid ? <Text variant="caption" color={colors.danger}>unpaid</Text> : null}
          </Card>
        );
      })}

      <PrimaryButton
        label={`Graveyard (${eliminatedCount} out)`}
        variant="secondary"
        onPress={() => router.push(`/pool/graveyard?seasonId=${season.id}`)}
      />
      {season.isCommissioner ? (
        <PrimaryButton
          label="Commissioner tools"
          variant="ghost"
          onPress={() => router.push(`/pool/commissioner?seasonId=${season.id}`)}
        />
      ) : null}

      <Card style={{ gap: spacing.xs }}>
        <View style={styles.noteRow}>
          <Ionicons name="lock-closed" size={14} color={colors.textSecondary} />
          <Text variant="caption">Invite code: {season.inviteCode}</Text>
        </View>
        <Text variant="caption">A private pool among people who know each other — not a gambling product.</Text>
      </Card>
    </ScreenContainer>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text variant="label">{label}</Text>
      <Text>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  field: { gap: spacing.xs },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontFamily: fontFamily.extraBold,
    fontSize: fontSize.xl,
    color: colors.textPrimary,
  },
  standRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md },
  noteRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
});
