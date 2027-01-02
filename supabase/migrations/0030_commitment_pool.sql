-- StepLeague Commitment Pool — the first real-money-stake League World season.
-- ONE new World mechanic (not a platform rebuild): a private, invite-only
-- friends-and-family pool. Small buy-in, daily step target, miss too often and
-- you're out, survivors split the pool. No payment processing — money moves by
-- Venmo/Zelle outside the app and the commissioner marks paid/payout here.
--
-- Doctrine this migration respects:
--   * Deterministic rules live in ONE place — the pure TypeScript engine at
--     app-mobile/lib/pool/rules.ts (fully unit-tested). SQL here does storage,
--     permissions, and the append-only audit ledger. It deliberately does NOT
--     re-implement elimination/payout math (that would be a second, untested
--     source of truth). close_season snapshots the engine's output into the
--     ledger so every consequential decision has its recorded "why".
--   * pool_ledger is append-only: members get a SELECT policy only; every write
--     goes through a security-definer RPC (mirrors points_transactions in
--     0026_challenge_placements_and_points.sql).
--   * No cron exists in this repo (confirmed in 0026). Standings/eliminations
--     are derived lazily on read by the TS engine from verified proofs — a late
--     watch sync never silently resurrects an eliminated player; it only adds a
--     pending proof for the commissioner to review.
--
-- Run once in the Supabase SQL editor (or via `supabase db push`) after
-- 0029_report_block.sql.

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

-- A season is configurable per run (a form, not a deploy): dates, target,
-- buy-in and the mulligan rule are all columns, not constants.
create table public.pool_seasons (
  id uuid primary key default gen_random_uuid(),
  commissioner_id uuid not null references public.profiles (id) on delete cascade,
  name text not null,
  starts_on date not null,
  ends_on date not null,
  daily_target integer not null default 8000 check (daily_target > 0),
  buy_in_cents integer not null default 1000 check (buy_in_cents >= 0),
  mulligans_per_week integer not null default 1 check (mulligans_per_week >= 0),
  timezone text not null default 'America/Chicago',
  invite_code text not null unique,
  status text not null default 'active' check (status in ('draft', 'active', 'closed')),
  created_at timestamptz not null default now(),
  constraint pool_seasons_dates check (ends_on >= starts_on)
);

alter table public.pool_seasons enable row level security;

-- The roster. The commissioner is also inserted as a member on create.
create table public.pool_members (
  season_id uuid not null references public.pool_seasons (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  joined_on date not null default current_date,
  buy_in_paid boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (season_id, user_id)
);

alter table public.pool_members enable row level security;

-- Nightly proof. One current row per (season, user, day): a re-submission
-- replaces a pending/rejected row (and both submissions are logged in the
-- ledger); a VERIFIED row can only change via a commissioner override.
create table public.pool_proofs (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references public.pool_seasons (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  claim_date date not null,
  steps integer not null check (steps >= 0),
  screenshot_path text,
  status text not null default 'pending' check (status in ('pending', 'verified', 'rejected')),
  submitted_at timestamptz not null default now(),
  verified_by uuid references public.profiles (id),
  verified_at timestamptz,
  unique (season_id, user_id, claim_date)
);

alter table public.pool_proofs enable row level security;

-- Append-only audit ledger. user_id null = a season-level event (e.g. the
-- payout computation). No UPDATE/DELETE policy exists, so clients can never
-- mutate history; inserts happen only inside the security-definer RPCs below.
create table public.pool_ledger (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references public.pool_seasons (id) on delete cascade,
  user_id uuid references public.profiles (id) on delete set null,
  event_type text not null check (event_type in (
    'joined', 'buyin_paid', 'proof_submitted', 'proof_verified', 'proof_rejected',
    'mulligan_consumed', 'eliminated', 'override', 'payout_computed', 'payout_paid'
  )),
  data jsonb not null default '{}'::jsonb,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

alter table public.pool_ledger enable row level security;

-- ---------------------------------------------------------------------------
-- 2. Membership helper — security definer so the pool_members SELECT policy
--    can call it without recursing through its own RLS (same trick as
--    is_fellow_participant in 0025).
-- ---------------------------------------------------------------------------
create or replace function public.is_pool_member(p_season_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.pool_members
    where season_id = p_season_id and user_id = auth.uid()
  );
$$;

-- ---------------------------------------------------------------------------
-- 3. RLS — members read everything in their own season; nobody writes directly
--    (all writes go through the RPCs, which run as definer and bypass RLS).
-- ---------------------------------------------------------------------------
create policy "members read their seasons"
  on public.pool_seasons for select
  to authenticated
  using (commissioner_id = auth.uid() or public.is_pool_member(id));

create policy "members read their season roster"
  on public.pool_members for select
  to authenticated
  using (public.is_pool_member(season_id));

create policy "members read their season proofs"
  on public.pool_proofs for select
  to authenticated
  using (public.is_pool_member(season_id));

create policy "members read their season ledger"
  on public.pool_ledger for select
  to authenticated
  using (public.is_pool_member(season_id));

-- ---------------------------------------------------------------------------
-- 4. Invite-code generator — same safe alphabet + retry-for-uniqueness idea as
--    generate_referral_code (0005), but checks pool_seasons.
-- ---------------------------------------------------------------------------
create or replace function public.generate_pool_invite_code()
returns text
language plpgsql
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code text;
  v_exists boolean;
begin
  loop
    v_code := '';
    for i in 1..6 loop
      v_code := v_code || substr(v_alphabet, floor(random() * length(v_alphabet) + 1)::int, 1);
    end loop;
    select exists(select 1 from public.pool_seasons where invite_code = v_code) into v_exists;
    exit when not v_exists;
  end loop;
  return v_code;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. RPCs — the only write path. Each is security definer, scoped to
--    auth.uid(), and (where it changes league state) commissioner-gated.
-- ---------------------------------------------------------------------------

-- Create a season; caller becomes commissioner and first member.
create or replace function public.create_pool_season(
  p_name text,
  p_starts_on date,
  p_ends_on date,
  p_daily_target integer default 8000,
  p_buy_in_cents integer default 1000,
  p_mulligans_per_week integer default 1
)
returns table (id uuid, invite_code text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_self uuid := auth.uid();
  v_season_id uuid;
  v_code text;
begin
  if v_self is null then
    raise exception 'Not signed in';
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'Season name is required';
  end if;
  if p_starts_on is null or p_ends_on is null or p_ends_on < p_starts_on then
    raise exception 'Season must end on or after it starts';
  end if;
  if p_daily_target is null or p_daily_target <= 0 then
    raise exception 'Daily target must be greater than zero';
  end if;
  if p_buy_in_cents is null or p_buy_in_cents < 0 then
    raise exception 'Buy-in cannot be negative';
  end if;
  if p_mulligans_per_week is null or p_mulligans_per_week < 0 then
    raise exception 'Mulligans cannot be negative';
  end if;

  v_code := public.generate_pool_invite_code();

  insert into public.pool_seasons (
    commissioner_id, name, starts_on, ends_on, daily_target, buy_in_cents, mulligans_per_week, invite_code, status
  ) values (
    v_self, trim(p_name), p_starts_on, p_ends_on, p_daily_target, p_buy_in_cents, p_mulligans_per_week, v_code, 'active'
  ) returning pool_seasons.id into v_season_id;

  insert into public.pool_members (season_id, user_id, joined_on)
    values (v_season_id, v_self, current_date);

  insert into public.pool_ledger (season_id, user_id, event_type, created_by)
    values (v_season_id, v_self, 'joined', v_self);

  return query select v_season_id, v_code;
end;
$$;

grant execute on function public.create_pool_season(text, date, date, integer, integer, integer) to authenticated;

-- Join by invite code. Allowed only through the end of the first week — the
-- earliest a first elimination can occur is the last day of week 1, so this is
-- a safe, server-knowable proxy for the brief's "only before the first
-- elimination" without duplicating the TS elimination engine in SQL. Days
-- before the member's joined_on are treated as hits by the engine (the joiner
-- had no chance to act), so a mid-week-1 joiner is not retro-penalized.
create or replace function public.join_pool_season(p_invite_code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_self uuid := auth.uid();
  v_season public.pool_seasons;
begin
  if v_self is null then
    raise exception 'Not signed in';
  end if;

  select * into v_season from public.pool_seasons
    where invite_code = upper(trim(p_invite_code));
  if v_season.id is null then
    raise exception 'No pool found with that invite code';
  end if;

  if exists (select 1 from public.pool_members where season_id = v_season.id and user_id = v_self) then
    return v_season.id; -- already a member; idempotent
  end if;

  if v_season.status <> 'active' then
    raise exception 'This pool is not open to join';
  end if;
  if current_date > v_season.starts_on + 6 then
    raise exception 'This pool is past its first week — joining is closed';
  end if;

  insert into public.pool_members (season_id, user_id, joined_on)
    values (v_season.id, v_self, current_date);

  insert into public.pool_ledger (season_id, user_id, event_type, created_by)
    values (v_season.id, v_self, 'joined', v_self);

  return v_season.id;
end;
$$;

grant execute on function public.join_pool_season(text) to authenticated;

-- Commissioner marks a member's buy-in paid/unpaid (money moves off-app).
create or replace function public.mark_buyin_paid(p_season_id uuid, p_user_id uuid, p_paid boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_self uuid := auth.uid();
begin
  if not exists (select 1 from public.pool_seasons where id = p_season_id and commissioner_id = v_self) then
    raise exception 'Only the commissioner can do that';
  end if;

  update public.pool_members set buy_in_paid = p_paid
    where season_id = p_season_id and user_id = p_user_id;
  if not found then
    raise exception 'That player is not in this pool';
  end if;

  insert into public.pool_ledger (season_id, user_id, event_type, data, created_by)
    values (p_season_id, p_user_id, 'buyin_paid', jsonb_build_object('paid', p_paid), v_self);
end;
$$;

grant execute on function public.mark_buyin_paid(uuid, uuid, boolean) to authenticated;

-- Submit (or re-submit) a day's proof. Replaces a pending/rejected row; a
-- verified row is protected (must go through override). Always logs the
-- submission, so a replaced proof leaves an audit trail of both.
create or replace function public.submit_proof(
  p_season_id uuid,
  p_claim_date date,
  p_steps integer,
  p_screenshot_path text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_self uuid := auth.uid();
  v_season public.pool_seasons;
  v_existing public.pool_proofs;
  v_proof_id uuid;
begin
  if v_self is null then
    raise exception 'Not signed in';
  end if;
  if not exists (select 1 from public.pool_members where season_id = p_season_id and user_id = v_self) then
    raise exception 'You are not in this pool';
  end if;

  select * into v_season from public.pool_seasons where id = p_season_id;
  if v_season.status = 'closed' then
    raise exception 'This season is closed';
  end if;
  if p_steps is null or p_steps < 0 then
    raise exception 'Step count must be zero or more';
  end if;
  if p_claim_date < v_season.starts_on or p_claim_date > v_season.ends_on then
    raise exception 'That date is outside the season';
  end if;
  if p_claim_date > current_date then
    raise exception 'You cannot submit for a future day';
  end if;

  select * into v_existing from public.pool_proofs
    where season_id = p_season_id and user_id = v_self and claim_date = p_claim_date;

  if v_existing.id is not null and v_existing.status = 'verified' then
    raise exception 'That day is already verified — ask the commissioner to override it';
  end if;

  insert into public.pool_proofs (season_id, user_id, claim_date, steps, screenshot_path, status, submitted_at)
    values (p_season_id, v_self, p_claim_date, p_steps, p_screenshot_path, 'pending', now())
  on conflict (season_id, user_id, claim_date) do update
    set steps = excluded.steps,
        screenshot_path = excluded.screenshot_path,
        status = 'pending',
        submitted_at = now(),
        verified_by = null,
        verified_at = null
  returning id into v_proof_id;

  insert into public.pool_ledger (season_id, user_id, event_type, data, created_by)
    values (p_season_id, v_self, 'proof_submitted',
      jsonb_build_object('claim_date', p_claim_date, 'steps', p_steps, 'has_screenshot', p_screenshot_path is not null),
      v_self);

  return v_proof_id;
end;
$$;

grant execute on function public.submit_proof(uuid, date, integer, text) to authenticated;

-- Commissioner verifies or rejects a submitted proof.
create or replace function public.verify_proof(p_proof_id uuid, p_approve boolean, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_self uuid := auth.uid();
  v_proof public.pool_proofs;
begin
  select * into v_proof from public.pool_proofs where id = p_proof_id;
  if v_proof.id is null then
    raise exception 'Proof not found';
  end if;
  if not exists (select 1 from public.pool_seasons where id = v_proof.season_id and commissioner_id = v_self) then
    raise exception 'Only the commissioner can verify proof';
  end if;

  update public.pool_proofs
    set status = case when p_approve then 'verified' else 'rejected' end,
        verified_by = v_self,
        verified_at = now()
    where id = p_proof_id;

  insert into public.pool_ledger (season_id, user_id, event_type, data, created_by)
    values (v_proof.season_id, v_proof.user_id,
      case when p_approve then 'proof_verified' else 'proof_rejected' end,
      jsonb_build_object('proof_id', p_proof_id, 'claim_date', v_proof.claim_date, 'reason', p_reason),
      v_self);
end;
$$;

grant execute on function public.verify_proof(uuid, boolean, text) to authenticated;

-- Commissioner forces a day's outcome with a written reason. Materializes the
-- decision as a verified proof (steps = target for a hit, 0 for a miss) so the
-- TS engine's evidence model stays uniform, and records the reason.
create or replace function public.override_day(
  p_season_id uuid,
  p_user_id uuid,
  p_claim_date date,
  p_outcome text,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_self uuid := auth.uid();
  v_season public.pool_seasons;
begin
  select * into v_season from public.pool_seasons where id = p_season_id;
  if v_season.id is null or v_season.commissioner_id <> v_self then
    raise exception 'Only the commissioner can override a day';
  end if;
  if p_outcome not in ('hit', 'miss') then
    raise exception 'Outcome must be hit or miss';
  end if;
  if p_reason is null or length(trim(p_reason)) = 0 then
    raise exception 'A written reason is required for an override';
  end if;

  insert into public.pool_proofs (season_id, user_id, claim_date, steps, status, verified_by, verified_at)
    values (p_season_id, p_user_id, p_claim_date,
      case when p_outcome = 'hit' then v_season.daily_target else 0 end,
      'verified', v_self, now())
  on conflict (season_id, user_id, claim_date) do update
    set steps = case when p_outcome = 'hit' then v_season.daily_target else 0 end,
        status = 'verified',
        verified_by = v_self,
        verified_at = now();

  insert into public.pool_ledger (season_id, user_id, event_type, data, created_by)
    values (p_season_id, p_user_id, 'override',
      jsonb_build_object('claim_date', p_claim_date, 'outcome', p_outcome, 'reason', trim(p_reason)),
      v_self);
end;
$$;

grant execute on function public.override_day(uuid, uuid, date, text, text) to authenticated;

-- Close the season. The TS engine (the single source of truth) computes the
-- survivors, the payout split and each elimination's "why"; the commissioner's
-- client passes that result in and this snapshots it into the append-only
-- ledger. Money is paid off-app, so no server-trust issue — the determinism
-- guarantee lives in the tested engine, not a duplicate SQL implementation.
create or replace function public.close_season(
  p_season_id uuid,
  p_payout jsonb default '{}'::jsonb,
  p_eliminations jsonb default '[]'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_self uuid := auth.uid();
  v_elim jsonb;
begin
  if not exists (select 1 from public.pool_seasons where id = p_season_id and commissioner_id = v_self) then
    raise exception 'Only the commissioner can close the season';
  end if;

  update public.pool_seasons set status = 'closed' where id = p_season_id;

  for v_elim in select * from jsonb_array_elements(coalesce(p_eliminations, '[]'::jsonb)) loop
    insert into public.pool_ledger (season_id, user_id, event_type, data, created_by)
      values (p_season_id, (v_elim->>'user_id')::uuid, 'eliminated', v_elim, v_self);
  end loop;

  insert into public.pool_ledger (season_id, user_id, event_type, data, created_by)
    values (p_season_id, null, 'payout_computed', coalesce(p_payout, '{}'::jsonb), v_self);
end;
$$;

grant execute on function public.close_season(uuid, jsonb, jsonb) to authenticated;

-- Commissioner marks a survivor's payout as paid out (off-app).
create or replace function public.mark_payout_paid(p_season_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_self uuid := auth.uid();
begin
  if not exists (select 1 from public.pool_seasons where id = p_season_id and commissioner_id = v_self) then
    raise exception 'Only the commissioner can mark a payout paid';
  end if;

  insert into public.pool_ledger (season_id, user_id, event_type, created_by)
    values (p_season_id, p_user_id, 'payout_paid', v_self);
end;
$$;

grant execute on function public.mark_payout_paid(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Storage: a private "pool-proofs" bucket for optional nightly screenshots.
--    Private (not public like avatars) — proof images are league-internal.
--    Object paths are `{season_id}/{user_id}/{claim_date}.jpg`. Members of a
--    season may read its folder; a user may write only their own subfolder.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
  values ('pool-proofs', 'pool-proofs', false)
  on conflict (id) do nothing;

create policy "pool members read proof images in their season"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'pool-proofs'
    and public.is_pool_member(((storage.foldername(name))[1])::uuid)
  );

create policy "users upload their own proof images"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'pool-proofs'
    and (storage.foldername(name))[2] = auth.uid()::text
  );

create policy "users replace their own proof images"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'pool-proofs' and (storage.foldername(name))[2] = auth.uid()::text)
  with check (bucket_id = 'pool-proofs' and (storage.foldername(name))[2] = auth.uid()::text);
