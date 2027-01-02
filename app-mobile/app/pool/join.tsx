import { useState } from 'react';
import { StyleSheet, TextInput } from 'react-native';
import { useRouter } from 'expo-router';
import { colors, fontFamily, radii, spacing } from '@/lib/theme';
import { joinPoolSeason } from '@/lib/api/pool';
import { errorMessage } from '@/lib/errorMessage';
import { ScreenContainer } from '@/components/ScreenContainer';
import { Card } from '@/components/Card';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Text } from '@/components/Text';

export default function JoinPoolScreen() {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleJoin() {
    setError(null);
    if (!code.trim()) return setError('Enter the invite code you were given.');
    setJoining(true);
    try {
      await joinPoolSeason(code.trim().toUpperCase());
      router.replace('/pool');
    } catch (e) {
      setError(errorMessage(e, 'Could not join the pool.'));
    } finally {
      setJoining(false);
    }
  }

  return (
    <ScreenContainer>
      <Text variant="title">Join a pool</Text>
      <Text variant="label">Ask the commissioner for the 6-character invite code.</Text>

      <Card>
        <TextInput
          value={code}
          onChangeText={setCode}
          placeholder="ABC123"
          placeholderTextColor={colors.textSecondary}
          autoCapitalize="characters"
          autoCorrect={false}
          style={styles.input}
        />
      </Card>

      {error ? <Text color={colors.danger}>{error}</Text> : null}

      <PrimaryButton label="Join" onPress={handleJoin} loading={joining} />
      <PrimaryButton label="Cancel" variant="ghost" onPress={() => router.back()} />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  input: {
    fontFamily: fontFamily.extraBold,
    fontSize: 28,
    letterSpacing: 4,
    textAlign: 'center',
    color: colors.textPrimary,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
  },
});
