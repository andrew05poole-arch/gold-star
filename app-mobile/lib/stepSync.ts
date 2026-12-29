/**
 * Shared step-sync store: one source of truth for "what are today's steps,
 * and did we manage to save them?" across every screen.
 *
 * Before this existed, each `useStepData()` caller ran its own one-shot
 * read + write-through on mount and kept the result in local state, so:
 *   - a failed write could only be retried by remounting the screen,
 *   - Home's "Sync failed" line and any other screen's status could disagree,
 *   - steps never refreshed while the app stayed open or came back from the
 *     background.
 *
 * `syncSteps()` reads a fresh snapshot from the active provider, writes
 * today's count through to Supabase (`upsertTodayStepRecord`), and publishes
 * the outcome to every subscriber. Concurrent calls share one in-flight run,
 * so a pull-to-refresh, a "Sync now" tap and an app-foreground event landing
 * together cost one provider read + one write, not three.
 *
 * Kept free of React so it can be unit-tested directly; `useStepData()`
 * (lib/useStepData.ts) is the hook wrapper screens use.
 */
import { upsertTodayStepRecord } from './api/stepRecords';
import type { StepSnapshot } from './types';
import type { StepDataProvider } from './useStepData';

export interface StepSyncState {
  /** Latest snapshot read from the provider; kept from the previous run if a later read fails. */
  data: StepSnapshot | null;
  /** True until the very first sync attempt settles (success or failure). */
  isLoading: boolean;
  /** True while any sync run is in flight (first load included). */
  isSyncing: boolean;
  /** When today's count was last successfully written through. */
  lastSyncedAt: Date | null;
  /** The most recent run failed — either reading steps or saving them. Cleared by the next successful run. */
  syncFailed: boolean;
}

const INITIAL_STATE: StepSyncState = {
  data: null,
  isLoading: true,
  isSyncing: false,
  lastSyncedAt: null,
  syncFailed: false,
};

let state: StepSyncState = INITIAL_STATE;
let inFlight: Promise<void> | null = null;
let hasStarted = false;
const listeners = new Set<() => void>();

function setState(patch: Partial<StepSyncState>) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

export function getStepSyncState(): StepSyncState {
  return state;
}

export function subscribeStepSync(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether any sync has been started since app launch (or since the last test reset). */
export function hasStepSyncStarted(): boolean {
  return hasStarted;
}

/**
 * Read + write-through once. Never rejects — failures land in
 * `state.syncFailed` so callers (buttons, pull-to-refresh, AppState
 * listeners) can fire-and-forget or `await` it purely to know when it's done.
 */
export function syncSteps(provider: StepDataProvider): Promise<void> {
  if (inFlight) return inFlight;
  hasStarted = true;
  setState({ isSyncing: true });

  inFlight = (async () => {
    try {
      const snapshot = await provider.getSnapshot();
      setState({ data: snapshot });
      // Best-effort write-through so streaks/leaderboard/rival operate on
      // real persisted rows. No-ops (resolves) if the user has no
      // session/profile yet — see upsertTodayStepRecord.
      await upsertTodayStepRecord(snapshot.todaySteps, snapshot.source);
      setState({ lastSyncedAt: new Date(), syncFailed: false });
    } catch {
      setState({ syncFailed: true });
    } finally {
      inFlight = null;
      setState({ isSyncing: false, isLoading: false });
    }
  })();

  return inFlight;
}

/** Test-only: wipe the module-level store between test cases. */
export function resetStepSyncForTests() {
  state = INITIAL_STATE;
  inFlight = null;
  hasStarted = false;
  listeners.clear();
}
