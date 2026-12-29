import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { colors, fontFamily, radii, spacing } from '@/lib/theme';
import { useAuth, signOut } from '@/lib/useAuth';
import {
  deleteAccount,
  getMyProfile,
  getMySocialCounts,
  updateBio,
  updateDisplayName,
  updateLocation,
  uploadAvatar,
} from '@/lib/api/profile';
import { getMyBadgeSummary } from '@/lib/api/badges';
import { errorMessage } from '@/lib/errorMessage';
import { showAlert } from '@/lib/alert';
import { formatSteps } from '@/lib/format';
import { ScreenContainer } from '@/components/ScreenContainer';
import { Avatar } from '@/components/Avatar';
import { HealthConnectionCard } from '@/components/HealthConnectionCard';
import { Card } from '@/components/Card';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Text } from '@/components/Text';
import { DailyGoalPicker } from '@/components/DailyGoalPicker';
import type { ChallengeBadgeSummary, SocialCounts, User } from '@/lib/types';

const BIO_MAX_LENGTH = 160;
const DISPLAY_NAME_MAX_LENGTH = 40;

export default function Profile() {
  const router = useRouter();
  const { session } = useAuth();
  const [profile, setProfile] = useState<User | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [displayNameInput, setDisplayNameInput] = useState('');
  const [savingDisplayName, setSavingDisplayName] = useState(false);
  const [displayNameError, setDisplayNameError] = useState<string | null>(null);
  const [displayNameSaved, setDisplayNameSaved] = useState(false);
  const [city, setCity] = useState('');
  const [region, setRegion] = useState('');
  const [country, setCountry] = useState('');
  const [savingLocation, setSavingLocation] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [locationSaved, setLocationSaved] = useState(false);
  const [bio, setBio] = useState('');
  const [savingBio, setSavingBio] = useState(false);
  const [bioError, setBioError] = useState<string | null>(null);
  const [bioSaved, setBioSaved] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [socialCounts, setSocialCounts] = useState<SocialCounts | null>(null);
  const [badges, setBadges] = useState<ChallengeBadgeSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    getMyProfile()
      .then((p) => {
        setProfile(p);
        setDisplayNameInput(p?.displayName ?? '');
        setCity(p?.city ?? '');
        setRegion(p?.region ?? '');
        setCountry(p?.country ?? '');
        setBio(p?.bio ?? '');
      })
      .catch(() => {});
    getMySocialCounts().then(setSocialCounts).catch(() => {});
    getMyBadgeSummary().then(setBadges).catch(() => {});
  }, []);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await signOut();
      // app/index.tsx is the only screen that watches the session and
      // redirects to /login — it only runs while mounted at "/", so
      // signing out from here (a tab screen) needs its own explicit
      // navigation back to "/" to actually leave the tabs, same pattern
      // login.tsx's handleVerify uses after a successful sign-in.
      router.replace('/');
    } catch (err) {
      setSigningOut(false);
      showAlert('Sign out failed', errorMessage(err, 'Please try again.'));
    }
  }

  function handleDeleteAccount() {
    showAlert(
      'Delete account?',
      "This permanently deletes your account and all your data — steps, streaks, challenges, friends, and badges. This can't be undone.",
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setDeleting(true);
            try {
              await deleteAccount();
              router.replace('/');
            } catch (err) {
              setDeleting(false);
              showAlert('Could not delete account', errorMessage(err, 'Please try again.'));
            }
          },
        },
      ],
    );
  }

  async function handleSaveLocation() {
    setLocationError(null);
    setLocationSaved(false);
    setSavingLocation(true);
    try {
      const updated = await updateLocation(city, region, country);
      setProfile(updated);
      setLocationSaved(true);
    } catch (err) {
      setLocationError(errorMessage(err, 'Could not save your location.'));
    } finally {
      setSavingLocation(false);
    }
  }

  async function handleSaveDisplayName() {
    setDisplayNameError(null);
    setDisplayNameSaved(false);
    const trimmed = displayNameInput.trim();
    if (trimmed.length === 0) {
      setDisplayNameError('Display name cannot be empty.');
      return;
    }
    setSavingDisplayName(true);
    try {
      const updated = await updateDisplayName(trimmed);
      setProfile(updated);
      setDisplayNameInput(updated.displayName);
      setDisplayNameSaved(true);
    } catch (err) {
      setDisplayNameError(errorMessage(err, 'Could not save your display name.'));
    } finally {
      setSavingDisplayName(false);
    }
  }

  async function handleSaveBio() {
    setBioError(null);
    setBioSaved(false);
    setSavingBio(true);
    try {
      const updated = await updateBio(bio);
      setProfile(updated);
      setBioSaved(true);
    } catch (err) {
      setBioError(errorMessage(err, 'Could not save your bio.'));
    } finally {
      setSavingBio(false);
    }
  }

  async function handlePickPhoto() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      showAlert('Photo access needed', 'Enable photo access from Settings to set a profile picture.');
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.7,
    });
    if (result.canceled || !result.assets[0]) return;

    const asset = result.assets[0];
    setUploadingPhoto(true);
    try {
      const avatarUrl = await uploadAvatar(asset.uri, asset.mimeType ?? 'image/jpeg');
      setProfile((prev) => (prev ? { ...prev, avatarUrl } : prev));
    } catch (err) {
      showAlert('Could not upload photo', errorMessage(err, 'Please try again.'));
    } finally {
      setUploadingPhoto(false);
    }
  }

  const displayName = profile?.displayName ?? 'Runner';
  const email = session?.user?.email ?? '';

  return (
    <ScreenContainer>
      <View style={styles.header}>
        <Text style={styles.title}>Profile</Text>
      </View>

      <Card style={styles.accountCard}>
        <Pressable onPress={handlePickPhoto} disabled={uploadingPhoto} style={styles.avatarWrap}>
          <Avatar name={displayName} color={profile?.avatarColor ?? colors.primary} photoUrl={profile?.avatarUrl} size={64} />
          <View style={styles.avatarBadge}>
            {uploadingPhoto ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Ionicons name="camera" size={14} color="#FFFFFF" />
            )}
          </View>
        </Pressable>
        <View style={styles.accountInfo}>
          <Text style={styles.name}>{displayName}</Text>
          {!!email && <Text style={styles.email}>{email}</Text>}
        </View>
      </Card>

      {socialCounts && (
        <Card style={styles.statsCard}>
          <View style={styles.statItem}>
            <Text style={styles.statValue}>{socialCounts.friends}</Text>
            <Text variant="caption">{socialCounts.friends === 1 ? 'Friend' : 'Friends'}</Text>
          </View>
          <View style={styles.statItem}>
            <Text style={styles.statValue}>{socialCounts.followers}</Text>
            <Text variant="caption">{socialCounts.followers === 1 ? 'Follower' : 'Followers'}</Text>
          </View>
          <View style={styles.statItem}>
            <Text style={styles.statValue}>{socialCounts.following}</Text>
            <Text variant="caption">Following</Text>
          </View>
        </Card>
      )}

      {badges && (
        <Card style={styles.badgesCard}>
          <View style={styles.medalsRow}>
            <View style={styles.medalItem}>
              <Text style={styles.medalEmoji}>🥇</Text>
              <Text style={styles.statValue}>{badges.gold}</Text>
            </View>
            <View style={styles.medalItem}>
              <Text style={styles.medalEmoji}>🥈</Text>
              <Text style={styles.statValue}>{badges.silver}</Text>
            </View>
            <View style={styles.medalItem}>
              <Text style={styles.medalEmoji}>🥉</Text>
              <Text style={styles.statValue}>{badges.bronze}</Text>
            </View>
          </View>
          <Text style={styles.badgesSummaryText}>
            {badges.competed} {badges.competed === 1 ? 'challenge' : 'challenges'} competed · {badges.totalPoints} pts ·{' '}
            {badges.worldRank != null ? `World Rank #${badges.worldRank}` : 'Unranked'}
          </Text>
        </Card>
      )}

      <HealthConnectionCard />

      {profile && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Daily goal</Text>
          <Card style={styles.goalCard}>
            <Text style={styles.hint}>How many steps you're aiming for each day.</Text>
            <Text style={styles.goalValue}>{formatSteps(profile.dailyGoal)} steps</Text>
            <DailyGoalPicker
              dailyGoal={profile.dailyGoal}
              onChange={(dailyGoal) => setProfile((prev) => (prev ? { ...prev, dailyGoal } : prev))}
            />
          </Card>
        </View>
      )}

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Display name</Text>
        <Card style={styles.aboutCard}>
          <Text style={styles.hint}>The name shown on your profile, leaderboards, and challenges.</Text>
          <TextInput
            value={displayNameInput}
            onChangeText={setDisplayNameInput}
            placeholder="e.g. Alex"
            placeholderTextColor={colors.textSecondary}
            style={styles.input}
            maxLength={DISPLAY_NAME_MAX_LENGTH}
          />
          <Text variant="caption" style={styles.bioCount}>
            {displayNameInput.length}/{DISPLAY_NAME_MAX_LENGTH}
          </Text>

          {displayNameError && <Text style={styles.locationError}>{displayNameError}</Text>}
          {displayNameSaved && !displayNameError && <Text style={styles.locationSaved}>Saved.</Text>}

          <PrimaryButton
            label="Save"
            onPress={handleSaveDisplayName}
            loading={savingDisplayName}
            style={styles.saveButton}
          />
        </Card>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>About</Text>
        <Card style={styles.aboutCard}>
          <Text style={styles.hint}>Optional — a short line others see on your public profile.</Text>
          <TextInput
            value={bio}
            onChangeText={setBio}
            placeholder="e.g. Chasing a 30-day streak."
            placeholderTextColor={colors.textSecondary}
            style={[styles.input, styles.bioInput]}
            multiline
            maxLength={BIO_MAX_LENGTH}
          />
          <Text variant="caption" style={styles.bioCount}>
            {bio.length}/{BIO_MAX_LENGTH}
          </Text>

          {bioError && <Text style={styles.locationError}>{bioError}</Text>}
          {bioSaved && !bioError && <Text style={styles.locationSaved}>Saved.</Text>}

          <PrimaryButton label="Save" onPress={handleSaveBio} loading={savingBio} style={styles.saveButton} />
        </Card>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Location</Text>
        <Card style={styles.locationCard}>
          <Text style={styles.hint}>
            Optional — used for city, national, and global leaderboards. Skip if you'd rather not share.
          </Text>

          <Text variant="label">CITY</Text>
          <TextInput
            value={city}
            onChangeText={setCity}
            placeholder="e.g. Austin"
            placeholderTextColor={colors.textSecondary}
            style={styles.input}
          />

          <Text variant="label" style={styles.fieldLabel}>REGION / STATE</Text>
          <TextInput
            value={region}
            onChangeText={setRegion}
            placeholder="e.g. Texas"
            placeholderTextColor={colors.textSecondary}
            style={styles.input}
          />

          <Text variant="label" style={styles.fieldLabel}>COUNTRY</Text>
          <TextInput
            value={country}
            onChangeText={setCountry}
            placeholder="e.g. USA"
            placeholderTextColor={colors.textSecondary}
            style={styles.input}
          />

          {locationError && <Text style={styles.locationError}>{locationError}</Text>}
          {locationSaved && !locationError && <Text style={styles.locationSaved}>Saved.</Text>}

          <PrimaryButton
            label="Save"
            onPress={handleSaveLocation}
            loading={savingLocation}
            style={styles.saveButton}
          />
        </Card>
      </View>

      <PrimaryButton
        label="Sign out"
        onPress={handleSignOut}
        loading={signingOut}
        style={styles.signOutButton}
      />

      <PrimaryButton
        label="Delete account"
        variant="ghost"
        onPress={handleDeleteAccount}
        loading={deleting}
        style={styles.deleteButton}
      />

      <Pressable onPress={() => router.push('/privacy')} style={styles.privacyLinkWrap}>
        <Text style={styles.privacyLink}>Privacy policy</Text>
      </Pressable>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: spacing.sm },
  title: { fontFamily: fontFamily.extraBold, fontSize: 28, color: colors.textPrimary },
  accountCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  avatarWrap: { position: 'relative' },
  avatarBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 22,
    height: 22,
    borderRadius: radii.full,
    backgroundColor: colors.primary,
    borderWidth: 2,
    borderColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountInfo: { gap: spacing.xs },
  name: { fontFamily: fontFamily.extraBold, fontSize: 18, color: colors.textPrimary },
  email: { fontFamily: fontFamily.semibold, fontSize: 14, color: colors.textSecondary },
  statsCard: { flexDirection: 'row' },
  statItem: { flex: 1, alignItems: 'center', gap: 2 },
  statValue: { fontFamily: fontFamily.extraBold, fontSize: 20, color: colors.textPrimary },
  badgesCard: { gap: spacing.sm },
  medalsRow: { flexDirection: 'row' },
  medalItem: { flex: 1, alignItems: 'center', gap: 2 },
  medalEmoji: { fontSize: 24 },
  badgesSummaryText: {
    textAlign: 'center',
    fontFamily: fontFamily.semibold,
    fontSize: 12,
    color: colors.textSecondary,
  },
  section: { gap: spacing.sm, marginTop: spacing.md },
  sectionTitle: { fontFamily: fontFamily.extraBold, fontSize: 18, color: colors.textPrimary },
  goalCard: { gap: spacing.xs },
  goalValue: { fontFamily: fontFamily.extraBold, fontSize: 22, color: colors.primary, marginBottom: spacing.xs },
  aboutCard: { gap: spacing.xs },
  locationCard: { gap: spacing.xs },
  hint: { fontFamily: fontFamily.semibold, fontSize: 12, color: colors.textSecondary, marginBottom: spacing.xs },
  fieldLabel: { marginTop: spacing.sm },
  input: {
    height: 48,
    borderRadius: radii.md,
    borderWidth: 2,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    fontFamily: fontFamily.semibold,
    fontSize: 14,
    color: colors.textPrimary,
  },
  bioInput: { height: 72, paddingTop: spacing.sm, textAlignVertical: 'top' },
  bioCount: { textAlign: 'right' },
  locationError: { fontFamily: fontFamily.bold, fontSize: 12, color: colors.danger, marginTop: spacing.xs },
  locationSaved: { fontFamily: fontFamily.bold, fontSize: 12, color: colors.textSecondary, marginTop: spacing.xs },
  saveButton: { marginTop: spacing.sm },
  signOutButton: { backgroundColor: colors.danger, marginTop: spacing.md },
  deleteButton: { marginTop: spacing.sm, borderColor: colors.danger },
  privacyLinkWrap: { alignItems: 'center', marginTop: spacing.md },
  privacyLink: { fontFamily: fontFamily.bold, fontSize: 13, color: colors.textSecondary },
});
