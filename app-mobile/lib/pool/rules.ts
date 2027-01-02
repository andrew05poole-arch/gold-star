// Commitment Pool rules engine — PURE, deterministic, no I/O.
//
// This is the single source of truth for who is eliminated and how the pot is
// split. It is never an LLM call and never a cron's opinion (OEOM doctrine):
// given the same evidence it always returns the same result, which is why it
// can be exhaustively unit-tested (see __tests__/rules.test.ts) and why the
// app can compute standings/graveyard/payout on read with no server round trip
// for the math. The database (0030_commitment_pool.sql) stores the evidence
// and snapshots this engine's output into the append-only ledger at close; it
// does not re-implement any of the logic below.
//
// Money is ALWAYS integer cents. No floats touch a payout.

export type Outcome = 'hit' | 'miss';

export interface DayCell {
  date: string; // 'YYYY-MM-DD', America/Chicago local date
  steps: number;
}

export interface WeekResult {
  status: 'alive' | 'eliminated';
  mulligansUsed: number;
  missedDays: string[];
  eliminatedOn: string | null;
  reason: string;
}

export interface SeasonPlayerInput {
  userId: string;
  weeks: DayCell[][]; // due day-cells grouped by week, in chronological order
}

export interface PlayerOutcome {
  userId: string;
  status: 'alive' | 'eliminated';
  eliminatedWeek: number | null; // 1-based
  eliminatedOn: string | null;
  missedDays: string[];
  totalMisses: number;
  totalSteps: number;
  reason: string;
}

export interface SeasonResult {
  potCents: number;
  players: PlayerOutcome[];
  survivors: string[];
  /** userId -> cents awarded. Survivors (or, if all out, the last standing). */
  payoutCents: Record<string, number>;
  why: string;
}

// --- Day ------------------------------------------------------------------

/** A day is a HIT iff steps meet or beat the target. 8000>=8000 hit; 7999 miss. */
export function evaluateDay(steps: number, target: number): Outcome {
  return steps >= target ? 'hit' : 'miss';
}

// --- Week -----------------------------------------------------------------

/**
 * Walk a week's due days in order. The first `mulligansAllowed` misses are
 * forgiven automatically; the next miss eliminates the player THAT day (not at
 * week's end). With the default 1 mulligan: 1st miss forgiven, 2nd miss is out.
 */
export function evaluateWeek(cells: DayCell[], target: number, mulligansAllowed: number): WeekResult {
  let misses = 0;
  let mulligansUsed = 0;
  const missedDays: string[] = [];

  for (const cell of cells) {
    if (evaluateDay(cell.steps, target) === 'miss') {
      misses += 1;
      missedDays.push(cell.date);
      if (misses <= mulligansAllowed) {
        mulligansUsed += 1;
        continue;
      }
      return {
        status: 'eliminated',
        mulligansUsed,
        missedDays,
        eliminatedOn: cell.date,
        reason: `Missed ${misses} days this week (mulligan covered ${mulligansAllowed}); eliminated on ${cell.date}.`,
      };
    }
  }

  return {
    status: 'alive',
    mulligansUsed,
    missedDays,
    eliminatedOn: null,
    reason: missedDays.length > 0 ? `Survived; used ${mulligansUsed} mulligan(s).` : 'Clean week.',
  };
}

// --- Season ---------------------------------------------------------------

/**
 * Evaluate every player across the season's weeks, then compute the payout.
 *
 * - Survivors split the pot equally; any leftover cents go to the highest-step
 *   survivor (so the books balance to the exact pot, in integer cents).
 * - If EVERYONE is eliminated, the "last person standing" takes the pot,
 *   decided by fewest total misses, then highest total steps. Genuine ties
 *   split the pot.
 */
export function evaluateSeason(
  players: SeasonPlayerInput[],
  opts: { target: number; mulligansPerWeek: number; potCents: number },
): SeasonResult {
  const { target, mulligansPerWeek, potCents } = opts;

  const outcomes: PlayerOutcome[] = players.map((p) => {
    let totalMisses = 0;
    let totalSteps = 0;
    let status: 'alive' | 'eliminated' = 'alive';
    let eliminatedWeek: number | null = null;
    let eliminatedOn: string | null = null;
    let missedDays: string[] = [];
    let reason = 'Survived the season.';

    for (let wi = 0; wi < p.weeks.length; wi += 1) {
      const cells = p.weeks[wi] ?? [];
      const wr = evaluateWeek(cells, target, mulligansPerWeek);
      // Accumulate this week's evidence for the all-eliminated tiebreak, but
      // stop at the elimination day — days after you're out don't count.
      for (const cell of cells) {
        totalSteps += cell.steps;
        if (evaluateDay(cell.steps, target) === 'miss') totalMisses += 1;
        if (wr.eliminatedOn && cell.date === wr.eliminatedOn) break;
      }
      if (wr.status === 'eliminated') {
        status = 'eliminated';
        eliminatedWeek = wi + 1;
        eliminatedOn = wr.eliminatedOn;
        missedDays = wr.missedDays;
        reason = wr.reason;
        break; // once out, later weeks don't count
      }
    }

    return { userId: p.userId, status, eliminatedWeek, eliminatedOn, missedDays, totalMisses, totalSteps, reason };
  });

  const survivors = outcomes.filter((o) => o.status === 'alive');

  let recipients: PlayerOutcome[];
  let why: string;

  if (survivors.length > 0) {
    recipients = survivors;
    why =
      survivors.length === 1
        ? `1 survivor takes the whole pot.`
        : `${survivors.length} survivors split the pot equally.`;
  } else {
    // Everyone out: last person standing = fewest misses, then most steps.
    const best = [...outcomes].sort(
      (a, b) => a.totalMisses - b.totalMisses || b.totalSteps - a.totalSteps,
    )[0];
    recipients = outcomes.filter(
      (o) => o.totalMisses === best.totalMisses && o.totalSteps === best.totalSteps,
    );
    why =
      recipients.length === 1
        ? `Everyone was eliminated; last standing (fewest misses, then most steps) takes the pot.`
        : `Everyone was eliminated and ${recipients.length} tied on misses and steps; the pot is split.`;
  }

  const payoutCents = splitPotCents(potCents, recipients);

  return {
    potCents,
    players: outcomes,
    survivors: survivors.map((s) => s.userId),
    payoutCents,
    why,
  };
}

/**
 * Split a pot of integer cents equally among recipients, giving any remainder
 * (0..n-1 cents) to the highest-step recipient (ties broken by userId for
 * determinism). Guarantees the awarded cents sum exactly to potCents.
 */
export function splitPotCents(
  potCents: number,
  recipients: { userId: string; totalSteps: number }[],
): Record<string, number> {
  const out: Record<string, number> = {};
  const n = recipients.length;
  if (n === 0) return out;

  const base = Math.floor(potCents / n);
  let remainder = potCents - base * n;
  for (const r of recipients) out[r.userId] = base;

  if (remainder > 0) {
    const top = [...recipients].sort(
      (a, b) => b.totalSteps - a.totalSteps || (a.userId < b.userId ? -1 : 1),
    )[0];
    out[top.userId] += remainder;
  }
  return out;
}

// --- Date / week helpers (pure) -------------------------------------------

/** 'YYYY-MM-DD' for a Date in a given IANA timezone (default America/Chicago). */
export function chicagoDateString(d: Date = new Date(), timeZone = 'America/Chicago'): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

/** Add n days to a 'YYYY-MM-DD' date string, staying in UTC to avoid tz drift. */
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Inclusive list of 'YYYY-MM-DD' dates from start to end. */
export function datesBetween(start: string, end: string): string[] {
  const out: string[] = [];
  let cur = start;
  while (cur <= end) {
    out.push(cur);
    cur = addDays(cur, 1);
  }
  return out;
}

/** Zero-based 7-day week bucket of a date relative to the season start. */
export function weekIndex(startsOn: string, date: string): number {
  const ms = new Date(`${date}T00:00:00Z`).getTime() - new Date(`${startsOn}T00:00:00Z`).getTime();
  return Math.floor(ms / (7 * 24 * 60 * 60 * 1000));
}

/**
 * Turn one player's verified-proof steps into due day-cells grouped by week.
 * Pure given `today` (the America/Chicago date string "now"):
 *  - days before the player joined are skipped (no retro-penalty);
 *  - a day is "due" once it is in the past (date < today). A due day with no
 *    verified proof counts as a miss with 0 steps — silence is a miss;
 *  - a day that is today or future counts only if it already has a verified
 *    proof (an early, approved submission). This is the lazy evaluation that
 *    replaces a cron, and it never resurrects an eliminated player.
 */
export function buildPlayerWeeks(
  season: { startsOn: string; endsOn: string },
  joinedOn: string,
  verifiedStepsByDate: Map<string, number>,
  today: string,
): DayCell[][] {
  const weeks: DayCell[][] = [];
  for (const date of datesBetween(season.startsOn, season.endsOn)) {
    if (date < joinedOn) continue;
    const hasProof = verifiedStepsByDate.has(date);
    const due = date < today;
    if (!due && !hasProof) continue;
    const steps = hasProof ? (verifiedStepsByDate.get(date) as number) : 0;
    const wi = weekIndex(season.startsOn, date);
    (weeks[wi] ||= []).push({ date, steps });
  }
  // Normalize any gaps (e.g. an empty week) to empty arrays.
  for (let i = 0; i < weeks.length; i += 1) weeks[i] ||= [];
  return weeks;
}

export function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}
