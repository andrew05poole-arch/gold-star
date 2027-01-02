# StepLeague Commitment Pool

The first real-money-stake League World: a private, invite-only friends-and-family
season. Put a small buy-in on the line, hit a daily step target, and outlast
everyone. Miss too often and you're out — and your money stays in the pot for the
survivors. Loss aversion is the retention engine.

This is **one World mechanic**, not a platform rebuild. It reuses the existing
users, profiles, and health step provider, and adds its own season/roster/proof/
ledger tables.

## How it works (rules as implemented)

- **Season** — configurable per run (a form, not a deploy): name, start/end dates,
  daily step target (default 8,000), buy-in (default $10), mulligans per week
  (default 1), timezone (default America/Chicago).
- **A "day"** is the America/Chicago local date. A day is a **hit** iff steps ≥
  target (8,000 = hit, 7,999 = miss — no rounding).
- **Mulligan** — the first miss each week is forgiven automatically.
- **Elimination** — the next miss in the same week (2nd miss with 1 mulligan)
  eliminates you **that night**, not at week's end. A day with no verified proof,
  once its midnight deadline has passed, counts as a miss — silence is a miss.
- **Proof** — each night submit your step count (auto-prefilled from the phone's
  health data when available, but editable), optionally with a screenshot. The
  **manual number is the source of truth**; the commissioner verifies each
  submission. A re-submission replaces a pending/rejected one; a verified day can
  only change via a commissioner override (with a written reason).
- **Payout** — at close, survivors split the pot (paid buy-ins) equally in whole
  cents; any leftover cents go to the highest-step survivor. If everyone is
  eliminated, the last person standing (fewest total misses, then highest total
  steps) takes it; a genuine tie splits. The app computes and displays the split;
  money moves off-app (Venmo/Zelle) and the commissioner marks it paid.
- **Graveyard** — a league-visible list of who's out, which week got them, and the
  exact days they missed.
- **Ledger** — every consequential decision (joined, buy-in paid, proof submitted/
  verified/rejected, override, eliminated, payout computed/paid) is written to an
  append-only ledger. Standings are derived from the evidence, never hand-edited.

### Judgment calls made

- **Mid-season join** — allowed only through the end of week 1 (a safe,
  server-knowable proxy for the brief's "before the first elimination", since the
  earliest possible elimination is the last day of week 1). Days before you joined
  are not counted against you.
- **Determinism lives in one place** — the elimination/payout logic is a pure,
  fully unit-tested TypeScript engine (`app-mobile/lib/pool/rules.ts`). The
  database stores evidence, enforces permissions, and keeps the append-only
  ledger; it does **not** re-implement the math. `close_season` snapshots the
  engine's output into the ledger. Because money is marked/paid by a human
  off-app, there is no server-trust issue in computing the split client-side.
- **Lazy evaluation, no cron** — standings/eliminations are computed on read from
  verified proofs (this repo has no cron). A late watch sync never silently
  resurrects an eliminated player; it only creates a pending proof for the
  commissioner to review.
- **Money is integer cents everywhere.** No floats touch a payout.

## Surfaces

- `app/pool/index.tsx` — player home: today's target + submit, standings, links.
- `app/pool/create.tsx` — commissioner creates a season (and gets the invite code).
- `app/pool/join.tsx` — join with a 6-character invite code.
- `app/pool/commissioner.tsx` — roster & buy-ins, proof verify/reject queue,
  override-a-day, close season + payout table + mark-paid.
- `app/pool/graveyard.tsx` — the eliminated, with the week and days that got them.
- Entry point: a "Commitment Pool" card on the Home tab.

## Code map

- Schema + RPCs: `supabase/migrations/0030_commitment_pool.sql`
- Rules engine (pure): `app-mobile/lib/pool/rules.ts` (tests: `lib/pool/__tests__/rules.test.ts`)
- API wrappers: `app-mobile/lib/api/pool.ts`
- Types: `app-mobile/lib/types.ts` (Pool* interfaces)

## How to run / try it

1. Apply `supabase/migrations/0030_commitment_pool.sql` to the Supabase project
   (SQL editor or `supabase db push`). Migrations `0028` and `0029` must be applied
   first if they aren't already.
2. Start the app: `cd app-mobile && npm install && npx expo start`.
3. On Home, tap **Commitment Pool** → **Create a pool** (fill the form; you get an
   invite code) → share the code → a second account taps **Join with a code**.
4. As commissioner: mark buy-ins paid, verify nightly proofs, override a day if
   needed, then **Close season & compute payout** and mark each survivor paid.

Run the rules tests: `cd app-mobile && npx jest lib/pool`.

## Deliberately NOT built (v1)

- No payment processing / Stripe / any money rail — buy-ins and payouts move
  off-app and are marked by the commissioner.
- No public pools, discovery, or rake — private invite-only only.
- No new Worlds, no new platform abstractions, no social-feed changes.
- No push-notification system — a nightly reminder is a documented TODO, not a
  subsystem.
- No device-verified automatic health capture — the app prefills from health data
  when available, but manual entry is the source of truth, so this does **not**
  clear the Production Completion Gate.

## Riskiest assumptions to verify before inviting real people

1. **Timezone edges** — "a day is America/Chicago" and "silence past midnight is a
   miss" must behave exactly right around midnight for players in other zones.
   Worth a live walkthrough across a real midnight boundary.
2. **Proof trust** — the commissioner eyeballing a number (optionally a
   screenshot) is the only anti-cheat. For real money, confirm that's acceptable
   to the group, or require screenshots.
3. **Pot = paid buy-ins** — the payout splits the sum of buy-ins marked paid. If
   the commissioner forgets to mark someone paid, the displayed split is wrong
   until they do. Verify the roster is fully reconciled before closing.
