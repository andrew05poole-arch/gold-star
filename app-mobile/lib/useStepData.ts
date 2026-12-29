/**
 * Step data hook over a swappable provider.
 *
 * Ships `mockStepProvider` (fake data + simulated async + stub permission) as
 * the default, and a real `healthStepProvider` (Apple HealthKit / Google Fit
 * Health Connect, see `./healthStepProvider.ts`) behind the
 * `USE_REAL_HEALTH_PROVIDER` flag below. No consuming component needs to
 * change regardless of which is active — both implement `StepDataProvider`.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { currentUser } from './mockData';
import { normalizeSteps } from './normalize';
import { buildInclusiveLocalDateRange, localDateKey } from './dateRange';
import { getStepSyncState, hasStepSyncStarted, subscribeStepSync, syncSteps } from './stepSync';
import type { HistoricalStepQuery, PermissionStatus, StepDay, StepSnapshot } from './types';

export interface StepDataProvider {
  requestPermission(): Promise<PermissionStatus>;
  getSnapshot(): Promise<StepSnapshot>;
  /**
   * Normalized calendar-day totals for `query`'s inclusive local-date range,
   * oldest-first, at most one entry per date — see lib/dateRange.ts for the
   * exact date/timezone rules. A day with no underlying data is OMITTED
   * (never a synthetic zero-steps entry) so callers (see
   * lib/stepHistorySummary.ts) can tell "no data" apart from "genuinely zero
   * steps that day".
   */
  getHistoricalDailySteps(query: HistoricalStepQuery): Promise<StepDay[]>;
}

const REFERENCE_STRIDE_CM = 71;

function seededWeeklyHistory(): StepDay[] {
  // Stable per module-load fake week (most-recent-last).
  const base = [9200, 11850, 7600, 4200, 12400, 13980, 8420];
  const today = new Date();
  return base.map((rawSteps, i) => {
    const d = new Date(today);
    d.setDate(today.getDate() - (base.length - 1 - i));
    return {
      date: d.toISOString().slice(0, 10),
      rawSteps,
      normalizedSteps: normalizeSteps(rawSteps, currentUser, REFERENCE_STRIDE_CM),
    };
  });
}

/**
 * Deterministic (never `Math.random`) pseudo-random value in [0, 1) derived
 * purely from a string. Same input -> same output always, so the same mock
 * user + date range + salt reproduces identical results across runs — tests
 * for the historical-import flow stay non-flaky, and re-running an import
 * for the same range is stable rather than generating different fake data
 * each time.
 */
function pseudoRandomFor(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return (Math.abs(hash) % 10_000) / 10_000;
}

/**
 * One deterministic mock day of raw steps, or `null` for a simulated missing
 * day (health app not synced that day, phone off, etc.) — about 1 in 12 days
 * — so the historical-import feature's "sparse history" handling has
 * something real to exercise. Never negative; bounded to a realistic max.
 */
function generateMockHistoricalDay(dateKey: string, isWeekend: boolean): number | null {
  const missingRoll = pseudoRandomFor(dateKey);
  if (missingRoll < 1 / 12) return null;

  const base = isWeekend ? 6800 : 8200;
  const spread = isWeekend ? 4200 : 3600;
  const magnitudeRoll = pseudoRandomFor(`${dateKey}#magnitude`);
  const steps = Math.round(base + (magnitudeRoll - 0.5) * 2 * spread);
  return Math.max(0, steps);
}

const mockStepProvider: StepDataProvider = {
  async requestPermission() {
    await delay(600);
    return 'granted';
  },
  async getSnapshot() {
    await delay(450);
    const weeklyHistory = seededWeeklyHistory();
    const today = weeklyHistory[weeklyHistory.length - 1];
    return {
      todaySteps: today.rawSteps,
      dailyGoal: currentUser.dailyGoal,
      streakDays: 6,
      source: 'mock',
      weeklyHistory,
    };
  },
  async getHistoricalDailySteps(query) {
    await delay(600);
    const days = buildInclusiveLocalDateRange(query.startDate, query.endDate);
    const records: StepDay[] = [];
    for (const d of days) {
      const dateKey = localDateKey(d);
      const dow = d.getDay(); // 0 Sun .. 6 Sat, local
      const rawSteps = generateMockHistoricalDay(dateKey, dow === 0 || dow === 6);
      if (rawSteps === null) continue;
      records.push({
        date: dateKey,
        rawSteps,
        normalizedSteps: normalizeSteps(rawSteps, currentUser, REFERENCE_STRIDE_CM),
      });
    }
    return records;
  },
};

/**
 * Gates the real `healthStepProvider` (react-native-health /
 * react-native-health-connect). Defaults to `false` — those libraries have
 * native modules that only exist in a custom EAS dev-client build; Expo Go
 * and CI/test environments do not have them linked, so leaving this on by
 * default would break `npm start`/Expo Go for every contributor and crash
 * Jest. A human should flip this only after building a dev client and
 * manually verifying the flow on a real device (see the checklist in
 * `healthStepProvider.ts`).
 *
 * Toggle via `EXPO_PUBLIC_USE_REAL_HEALTH_PROVIDER=true` (in `.env` or the
 * shell) once that verification is done, or flip the fallback below.
 */
export const USE_REAL_HEALTH_PROVIDER =
  process.env.EXPO_PUBLIC_USE_REAL_HEALTH_PROVIDER === 'true';

function resolveProvider(): StepDataProvider {
  if (USE_REAL_HEALTH_PROVIDER) {
    // Lazy require so `mockStepProvider` (and therefore Expo Go / Jest) never
    // pays the cost of importing native-module-backed libraries that aren't
    // linked in those environments.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { healthStepProvider } = require('./healthStepProvider') as typeof import('./healthStepProvider');
    return healthStepProvider;
  }
  return mockStepProvider;
}

/** Exported so lib/historicalStepImport.ts (a plain async service, not a hook) can call it directly. */
export const activeProvider: StepDataProvider = resolveProvider();

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Re-read steps from the provider and write today's count through to the
 * server, right now. Shared by Home's pull-to-refresh and Profile's
 * "Sync now" button; safe to call while a sync is already running (it joins
 * the in-flight one). Never rejects — check `syncFailed` afterwards.
 */
export function syncNow(): Promise<void> {
  return syncSteps(activeProvider);
}

/**
 * Today's steps + sync status, shared across every screen (see
 * lib/stepSync.ts). Syncs:
 *   - once, the first time any screen mounts this hook after launch (and
 *     again on a later mount if the last attempt failed);
 *   - again every time the app returns to the foreground (#80), so steps
 *     walked while the app was in the background show up on resume;
 *   - on demand via the returned `syncNow` (pull-to-refresh, "Sync now").
 *
 * True background sync (expo-task-manager / BackgroundFetch while the app
 * isn't open) is a separate, larger follow-up — it needs native config and
 * device testing.
 */
export function useStepData() {
  const sync = useSyncExternalStore(subscribeStepSync, getStepSyncState, getStepSyncState);
  const [permissionStatus, setPermissionStatus] = useState<PermissionStatus>('undetermined');
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    // First screen to mount after launch kicks off the initial sync. A
    // screen mounting after a *failed* run retries too — e.g. onboarding's
    // early attempt can fail before the profile row exists, and Home
    // shouldn't inherit that stale failure.
    if (!hasStepSyncStarted() || getStepSyncState().syncFailed) syncNow();

    let previousAppState: AppStateStatus = AppState.currentState;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active' && previousAppState !== 'active') syncNow();
      previousAppState = next;
    });

    return () => {
      mounted.current = false;
      subscription.remove();
    };
  }, []);

  async function requestPermission(): Promise<PermissionStatus> {
    const status = await activeProvider.requestPermission();
    if (mounted.current) setPermissionStatus(status);
    return status;
  }

  return {
    data: sync.data,
    permissionStatus,
    isLoading: sync.isLoading,
    isSyncing: sync.isSyncing,
    requestPermission,
    lastSyncedAt: sync.lastSyncedAt,
    syncFailed: sync.syncFailed,
    syncNow,
  };
}
