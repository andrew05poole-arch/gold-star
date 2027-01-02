import { supabase } from '../supabase';
import {
  buildPlayerWeeks,
  evaluateSeason,
  chicagoDateString,
  type SeasonResult,
} from '../pool/rules';
import type {
  PoolLedgerEntry,
  PoolMember,
  PoolProof,
  PoolSeason,
  PoolSeasonStatus,
} from '../types';

// Row shapes as returned by the DB (snake_case). Kept local — the exported
// camelCase types in ../types are what the app consumes.
interface SeasonRow {
  id: string;
  commissioner_id: string;
  name: string;
  starts_on: string;
  ends_on: string;
  daily_target: number;
  buy_in_cents: number;
  mulligans_per_week: number;
  timezone: string;
  invite_code: string;
  status: PoolSeasonStatus;
}

interface MemberRow {
  season_id: string;
  user_id: string;
  joined_on: string;
  buy_in_paid: boolean;
}

interface ProofRow {
  id: string;
  user_id: string;
  claim_date: string;
  steps: number;
  screenshot_path: string | null;
  status: PoolProof['status'];
  submitted_at: string;
}

async function currentUserId(): Promise<string> {
  const { data } = await supabase.auth.getUser();
  if (!data.user) throw new Error('Not signed in');
  return data.user.id;
}

function toSeason(row: SeasonRow, me: string): PoolSeason {
  return {
    id: row.id,
    name: row.name,
    commissionerId: row.commissioner_id,
    isCommissioner: row.commissioner_id === me,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    dailyTarget: row.daily_target,
    buyInCents: row.buy_in_cents,
    mulligansPerWeek: row.mulligans_per_week,
    timezone: row.timezone,
    inviteCode: row.invite_code,
    status: row.status,
  };
}

/** Every season the signed-in user belongs to (RLS restricts this to theirs). */
export async function getMyPoolSeasons(): Promise<PoolSeason[]> {
  const me = await currentUserId();
  const { data, error } = await supabase
    .from('pool_seasons')
    .select('*')
    .order('starts_on', { ascending: false });
  if (error) throw error;
  return ((data as SeasonRow[] | null) ?? []).map((r) => toSeason(r, me));
}

/** The caller's most relevant season: an active one if any, else the latest. */
export async function getActivePoolSeason(): Promise<PoolSeason | null> {
  const seasons = await getMyPoolSeasons();
  return seasons.find((s) => s.status === 'active') ?? seasons[0] ?? null;
}

export async function getPoolSeason(seasonId: string): Promise<PoolSeason> {
  const me = await currentUserId();
  const { data, error } = await supabase.from('pool_seasons').select('*').eq('id', seasonId).single();
  if (error) throw error;
  return toSeason(data as SeasonRow, me);
}

/** Roster with display names (members can read each other via RLS). */
export async function getPoolRoster(seasonId: string): Promise<PoolMember[]> {
  const me = await currentUserId();
  const { data: memberRows, error } = await supabase
    .from('pool_members')
    .select('season_id, user_id, joined_on, buy_in_paid')
    .eq('season_id', seasonId);
  if (error) throw error;
  const members = (memberRows as MemberRow[] | null) ?? [];

  const ids = members.map((m) => m.user_id);
  let nameById = new Map<string, { display_name: string; avatar_color: string; avatar_url: string | null }>();
  if (ids.length > 0) {
    const { data: profiles, error: pErr } = await supabase
      .from('profiles')
      .select('id, display_name, avatar_color, avatar_url')
      .in('id', ids);
    if (pErr) throw pErr;
    nameById = new Map(
      ((profiles as { id: string; display_name: string; avatar_color: string; avatar_url: string | null }[] | null) ?? []).map(
        (p) => [p.id, p],
      ),
    );
  }

  return members.map((m) => {
    const p = nameById.get(m.user_id);
    return {
      userId: m.user_id,
      displayName: p?.display_name ?? 'Unknown',
      avatarColor: p?.avatar_color ?? '#888',
      avatarUrl: p?.avatar_url ?? undefined,
      joinedOn: m.joined_on,
      buyInPaid: m.buy_in_paid,
      isMe: m.user_id === me,
    };
  });
}

export async function getPoolProofs(seasonId: string): Promise<PoolProof[]> {
  const { data, error } = await supabase
    .from('pool_proofs')
    .select('id, user_id, claim_date, steps, screenshot_path, status, submitted_at')
    .eq('season_id', seasonId)
    .order('claim_date', { ascending: true });
  if (error) throw error;
  return ((data as ProofRow[] | null) ?? []).map((r) => ({
    id: r.id,
    userId: r.user_id,
    claimDate: r.claim_date,
    steps: r.steps,
    screenshotPath: r.screenshot_path,
    status: r.status,
    submittedAt: r.submitted_at,
  }));
}

export async function getPoolLedger(seasonId: string): Promise<PoolLedgerEntry[]> {
  const { data, error } = await supabase
    .from('pool_ledger')
    .select('id, user_id, event_type, data, created_at')
    .eq('season_id', seasonId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (
    (data as { id: string; user_id: string | null; event_type: PoolLedgerEntry['eventType']; data: Record<string, unknown>; created_at: string }[] | null) ??
    []
  ).map((r) => ({
    id: r.id,
    userId: r.user_id,
    eventType: r.event_type,
    data: r.data ?? {},
    createdAt: r.created_at,
  }));
}

/**
 * Upload an optional proof screenshot to the private "pool-proofs" bucket at
 * `{seasonId}/{userId}/{claimDate}.<ext>` and return the storage path (not a
 * public URL — the bucket is private; league members read it via RLS). Mirrors
 * uploadAvatar in profile.ts.
 */
export async function uploadProofScreenshot(
  seasonId: string,
  claimDate: string,
  localUri: string,
  contentType: string,
): Promise<string> {
  const me = await currentUserId();
  const response = await fetch(localUri);
  const arrayBuffer = await response.arrayBuffer();
  const extension = contentType.split('/')[1] ?? 'jpg';
  const path = `${seasonId}/${me}/${claimDate}.${extension}`;
  const { error } = await supabase.storage
    .from('pool-proofs')
    .upload(path, arrayBuffer, { contentType, upsert: true });
  if (error) throw error;
  return path;
}

// --- Writes (all via security-definer RPCs) -------------------------------

export async function createPoolSeason(input: {
  name: string;
  startsOn: string;
  endsOn: string;
  dailyTarget: number;
  buyInCents: number;
  mulligansPerWeek: number;
}): Promise<{ id: string; inviteCode: string }> {
  const { data, error } = await supabase.rpc('create_pool_season', {
    p_name: input.name,
    p_starts_on: input.startsOn,
    p_ends_on: input.endsOn,
    p_daily_target: input.dailyTarget,
    p_buy_in_cents: input.buyInCents,
    p_mulligans_per_week: input.mulligansPerWeek,
  });
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as { id: string; invite_code: string };
  return { id: row.id, inviteCode: row.invite_code };
}

export async function joinPoolSeason(inviteCode: string): Promise<string> {
  const { data, error } = await supabase.rpc('join_pool_season', { p_invite_code: inviteCode });
  if (error) throw error;
  return data as string;
}

export async function markBuyinPaid(seasonId: string, userId: string, paid: boolean): Promise<void> {
  const { error } = await supabase.rpc('mark_buyin_paid', {
    p_season_id: seasonId,
    p_user_id: userId,
    p_paid: paid,
  });
  if (error) throw error;
}

export async function submitProof(
  seasonId: string,
  claimDate: string,
  steps: number,
  screenshotPath?: string | null,
): Promise<string> {
  const { data, error } = await supabase.rpc('submit_proof', {
    p_season_id: seasonId,
    p_claim_date: claimDate,
    p_steps: steps,
    ...(screenshotPath ? { p_screenshot_path: screenshotPath } : {}),
  });
  if (error) throw error;
  return data as string;
}

export async function verifyProof(proofId: string, approve: boolean, reason?: string): Promise<void> {
  const { error } = await supabase.rpc('verify_proof', {
    p_proof_id: proofId,
    p_approve: approve,
    ...(reason ? { p_reason: reason } : {}),
  });
  if (error) throw error;
}

export async function overrideDay(
  seasonId: string,
  userId: string,
  claimDate: string,
  outcome: 'hit' | 'miss',
  reason: string,
): Promise<void> {
  const { error } = await supabase.rpc('override_day', {
    p_season_id: seasonId,
    p_user_id: userId,
    p_claim_date: claimDate,
    p_outcome: outcome,
    p_reason: reason,
  });
  if (error) throw error;
}

export async function closeSeason(
  seasonId: string,
  payout: Record<string, unknown>,
  eliminations: Record<string, unknown>[],
): Promise<void> {
  const { error } = await supabase.rpc('close_season', {
    p_season_id: seasonId,
    p_payout: payout,
    p_eliminations: eliminations,
  });
  if (error) throw error;
}

export async function markPayoutPaid(seasonId: string, userId: string): Promise<void> {
  const { error } = await supabase.rpc('mark_payout_paid', { p_season_id: seasonId, p_user_id: userId });
  if (error) throw error;
}

// --- Derived standings (runs the pure engine over the evidence) -----------

/**
 * Compute standings/eliminations/payout for a season from its roster and
 * verified proofs, using the single source of truth in lib/pool/rules.ts.
 * The pot is the sum of PAID buy-ins. `today` defaults to the season's local
 * (Chicago) date so evaluation is lazy and needs no cron.
 */
export function computePoolStandings(
  season: PoolSeason,
  members: PoolMember[],
  proofs: PoolProof[],
  today: string = chicagoDateString(new Date(), season.timezone),
): SeasonResult {
  const players = members.map((m) => {
    const verifiedByDate = new Map<string, number>();
    for (const p of proofs) {
      if (p.userId === m.userId && p.status === 'verified') verifiedByDate.set(p.claimDate, p.steps);
    }
    return {
      userId: m.userId,
      weeks: buildPlayerWeeks(
        { startsOn: season.startsOn, endsOn: season.endsOn },
        m.joinedOn,
        verifiedByDate,
        today,
      ),
    };
  });

  const potCents = members.filter((m) => m.buyInPaid).length * season.buyInCents;
  return evaluateSeason(players, {
    target: season.dailyTarget,
    mulligansPerWeek: season.mulligansPerWeek,
    potCents,
  });
}
