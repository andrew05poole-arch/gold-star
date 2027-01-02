import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { colors, fontFamily, fontSize, radii, spacing } from '@/lib/theme';
import { createPoolSeason } from '@/lib/api/pool';
import { addDays, chicagoDateString } from '@/lib/pool/rules';
import { errorMessage } from '@/lib/errorMessage';
import { showAlert } from '@/lib/alert';
import { ScreenContainer } from '@/components/ScreenContainer';
import { Card } from '@/components/Card';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Text } from '@/components/Text';

// Default to the next 4-week (Mon–Sun) block so the form opens with a sensible
// season rather than empty fields. Editable — dates are a form, not a deploy.
function nextMonday(): string {
  let d = chicagoDateString();
  for (let i = 0; i < 7; i += 1) {
    const dow = new Date(`${d}T00:00:00Z`).getUTCDay(); // 1 = Monday
    if (dow === 1) break;
    d = addDays(d, 1);
  }
  return d;
}

export default function CreatePoolScreen() {
  const router = useRouter();
  const start = nextMonday();
  const [name, setName] = useState('');
  const [startsOn, setStartsOn] = useState(start);
  const [endsOn, setEndsOn] = useState(addDays(start, 27)); // 4 weeks
  const [target, setTarget] = useState('8000');
  const [buyIn, setBuyIn] = useState('10'); // dollars
  const [mulligans, setMulligans] = useState('1');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCreate() {
    setError(null);
    const dailyTarget = parseInt(target, 10);
    const buyInCents = Math.round(parseFloat(buyIn || '0') * 100);
    const mulligansPerWeek = parseInt(mulligans, 10);
    if (!name.trim()) return setError('Give your pool a name.');
    if (!Number.isFinite(dailyTarget) || dailyTarget <= 0) return setError('Daily target must be a positive number.');
    if (!Number.isFinite(buyInCents) || buyInCents < 0) return setError('Buy-in looks off.');
    if (!Number.isFinite(mulligansPerWeek) || mulligansPerWeek < 0) return setError('Mulligans must be zero or more.');
    if (endsOn < startsOn) return setError('End date must be on or after the start date.');

    setSaving(true);
    try {
      const { inviteCode } = await createPoolSeason({
        name: name.trim(),
        startsOn,
        endsOn,
        dailyTarget,
        buyInCents,
        mulligansPerWeek,
      });
      showAlert('Pool created', `Share this invite code with your friends:\n\n${inviteCode}`, [
        { text: 'Done', onPress: () => router.replace('/pool') },
      ]);
    } catch (e) {
      setError(errorMessage(e, 'Could not create the pool.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScreenContainer>
      <Text variant="title">New commitment pool</Text>
      <Text variant="label">A private pool among people who know each other — not a gambling product.</Text>

      <Card style={styles.form}>
        <Field label="Pool name" value={name} onChangeText={setName} placeholder="e.g. January Step Pool" />
        <Field label="Starts on (YYYY-MM-DD)" value={startsOn} onChangeText={setStartsOn} />
        <Field label="Ends on (YYYY-MM-DD)" value={endsOn} onChangeText={setEndsOn} />
        <Field label="Daily step target" value={target} onChangeText={setTarget} keyboardType="number-pad" />
        <Field label="Buy-in (USD)" value={buyIn} onChangeText={setBuyIn} keyboardType="decimal-pad" />
        <Field label="Mulligans per week" value={mulligans} onChangeText={setMulligans} keyboardType="number-pad" />
      </Card>

      {error ? <Text color={colors.danger}>{error}</Text> : null}

      <PrimaryButton label="Create pool" onPress={handleCreate} loading={saving} />
      <PrimaryButton label="Cancel" variant="ghost" onPress={() => router.back()} />
    </ScreenContainer>
  );
}

function Field({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType,
}: {
  label: string;
  value: string;
  onChangeText: (t: string) => void;
  placeholder?: string;
  keyboardType?: 'number-pad' | 'decimal-pad';
}) {
  return (
    <View style={styles.field}>
      <Text variant="label">{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.textSecondary}
        keyboardType={keyboardType}
        autoCapitalize="none"
        style={styles.input}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.md },
  field: { gap: spacing.xs },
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
