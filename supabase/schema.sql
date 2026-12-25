-- AI Job Hunter — Supabase schema (Postgres)
-- Run this in the Supabase SQL editor (or `supabase db push` if you use the CLI).
-- FREE TIER NOTE: Supabase Free projects pause after 1 week without activity.
-- The GitHub Action in .github/workflows/daily-jobs.yml pings the project
-- daily (job refresh + heartbeat) so it stays awake. No backups on free —
-- export your data regularly from Settings.
--
-- ENFORCEMENT LIVES HERE, not in the frontend:
--  * 10 tailored applications/day (Pro/trial) and 5/month (free plan) are
--    enforced by a BEFORE INSERT trigger on applications.
--  * The 30-day free month is computed from profiles.trial_ends_at.
--  * Gmail sync is owner-only: RLS + the Edge Function both check is_owner.
--  * Sign-in lockout (5 fails / 15 min) is tracked in auth_attempts.
--  * Recovery codes are stored only as SHA-256 hashes.

-- ============ Tables ============

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text,
  is_owner boolean not null default false,
  plan text not null default 'free' check (plan in ('free', 'pro', 'premium')),
  trial_started_at timestamptz,
  trial_ends_at timestamptz,
  target_roles text[] not null default '{}',
  target_locations text[] not null default '{}',
  salary_floor integer,
  onboarding_done boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.master_cvs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  raw_text text not null default '',
  sections jsonb not null default '[]'::jsonb,
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  unique (user_id)
);

create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  source text not null default 'remotive' check (source in ('remotive', 'greenhouse', 'lever', 'ashby', 'workable', 'manual')),
  external_id text not null unique,
  title text not null,
  company text not null,
  company_logo_url text,
  location text,
  remote boolean not null default true,
  category text,
  job_type text,
  salary_raw text,
  salary_min integer,
  salary_max integer,
  salary_currency text,
  url text not null,
  description text not null default '',
  tags text[] not null default '{}',
  published_at timestamptz,
  fetched_at timestamptz not null default now()
);

create table if not exists public.job_scores (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  job_id uuid not null references public.jobs (id) on delete cascade,
  cv_version integer not null default 1,
  score integer not null check (score >= 0 and score <= 100),
  matched text[] not null default '{}',
  missing text[] not null default '{}',
  reasons text[] not null default '{}',
  dismissed boolean not null default false,
  created_at timestamptz not null default now(),
  unique (user_id, job_id, cv_version)
);

create table if not exists public.applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  job_id uuid not null references public.jobs (id) on delete cascade,
  stage text not null default 'review'
    check (stage in ('review', 'applied', 'screening', 'interview', 'offer', 'rejected')),
  dismissed boolean not null default false,
  resume_text text not null default '',
  cover_letter text not null default '',
  flagged_claims text[] not null default '{}',
  ats_score integer check (ats_score is null or (ats_score >= 0 and ats_score <= 100)),
  ats_missing text[] not null default '{}',
  interview_prep jsonb,
  notes text not null default '',
  applied_at timestamptz,
  follow_up_due timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, job_id)
);

create table if not exists public.gmail_sync (
  user_id uuid primary key references auth.users (id) on delete cascade,
  enabled boolean not null default false,
  last_checked_at timestamptz,
  last_status text,
  last_result jsonb,
  updated_at timestamptz not null default now()
);

-- Sign-in lockout tracking. No RLS policies for authenticated users:
-- only SECURITY DEFINER functions touch this table.
create table if not exists public.auth_attempts (
  email text primary key,
  failed_count integer not null default 0,
  locked_until timestamptz,
  last_attempt_at timestamptz not null default now()
);

-- Recovery codes: SHA-256 hashes only, one-time use. Same as above —
-- no client access; the reset-password Edge Function uses the service role.
create table if not exists public.recovery_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  code_hash text not null,
  used boolean not null default false,
  created_at timestamptz not null default now()
);

-- ATS job-board sources for the fetch-jobs Edge Function (Greenhouse,
-- Lever, Ashby, Workable). Remotive needs no row — it is the default feed.
-- Add rows here to enable a board, e.g.:
--   insert into public.job_sources (type, identifier) values ('greenhouse', 'acme');
create table if not exists public.job_sources (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('greenhouse', 'lever', 'ashby', 'workable')),
  identifier text not null,
  enabled boolean not null default true,
  unique (type, identifier)
);

-- ============ Indexes ============

create index if not exists idx_job_scores_user_score on public.job_scores (user_id, score desc);
create index if not exists idx_applications_user_stage on public.applications (user_id, stage);
create index if not exists idx_applications_user_created on public.applications (user_id, created_at desc);
create index if not exists idx_jobs_published on public.jobs (published_at desc);

-- ============ Row Level Security ============

alter table public.profiles enable row level security;
alter table public.master_cvs enable row level security;
alter table public.jobs enable row level security;
alter table public.job_scores enable row level security;
alter table public.applications enable row level security;
alter table public.gmail_sync enable row level security;
alter table public.auth_attempts enable row level security;
alter table public.recovery_codes enable row level security;
alter table public.job_sources enable row level security;

-- Profiles: own row only. (Creation happens in ensure_profile, SECURITY DEFINER.)
drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles
  for all using (auth.uid() = id) with check (auth.uid() = id);

-- Master CVs: own only.
drop policy if exists "own cv" on public.master_cvs;
create policy "own cv" on public.master_cvs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Jobs: readable by any signed-in user; writable only by the service role
-- (Edge Function). No INSERT/UPDATE/DELETE policy for authenticated users.
drop policy if exists "jobs readable" on public.jobs;
create policy "jobs readable" on public.jobs
  for select using (auth.role() = 'authenticated');

-- Job scores: own only.
drop policy if exists "own scores" on public.job_scores;
create policy "own scores" on public.job_scores
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Applications: own only.
drop policy if exists "own applications" on public.applications;
create policy "own applications" on public.applications
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Gmail sync: owner only (RLS AND the Edge Function both enforce this).
drop policy if exists "owner gmail sync" on public.gmail_sync;
create policy "owner gmail sync" on public.gmail_sync
  for all using (
    auth.uid() = user_id
    and exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_owner)
  )
  with check (
    auth.uid() = user_id
    and exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_owner)
  );

-- Job sources: readable by all signed-in users; no client writes.
drop policy if exists "sources readable" on public.job_sources;
create policy "sources readable" on public.job_sources
  for select using (auth.role() = 'authenticated');

-- auth_attempts / recovery_codes: intentionally NO policies — deny all for
-- authenticated users. SECURITY DEFINER functions + service role only.

-- ============ Functions ============

-- Is this user the workspace owner?
create or replace function public.is_owner(p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_owner from public.profiles where id = p_uid), false);
$$;

-- Bootstrap a profile at first sign-in. First-ever user becomes the owner.
-- Trial: 30-day free month starting now.
create or replace function public.ensure_profile(p_email text, p_full_name text)
returns public.profiles language plpgsql security definer set search_path = public as $$
declare
  v_profile public.profiles;
  v_owner_exists boolean;
begin
  select exists (select 1 from public.profiles where is_owner) into v_owner_exists;
  insert into public.profiles (id, email, full_name, is_owner, trial_started_at, trial_ends_at)
  values (
    auth.uid(),
    lower(p_email),
    nullif(p_full_name, ''),
    not v_owner_exists,
    now(),
    now() + interval '30 days'
  )
  on conflict (id) do update set email = excluded.email
  returning * into v_profile;
  return v_profile;
end;
$$;

-- Is the free-month trial still active for this user?
create or replace function public.trial_active(p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select trial_ends_at > now() from public.profiles where id = p_uid), false);
$$;

-- Effective plan: trial = pro features; else the stored plan (free until
-- billing exists; premium only by manual grant for now).
create or replace function public.plan_of(p_uid uuid)
returns text language sql stable security definer set search_path = public as $$
  select case
    when public.trial_active(p_uid) then 'pro'
    else coalesce((select plan from public.profiles where id = p_uid), 'free')
  end;
$$;

-- Server-side tailor limits. Pro/trial: 10 tailored/day. Free: 5/month.
-- Returns jsonb so the UI can show exact numbers.
create or replace function public.can_tailor(p_uid uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_plan text;
  v_trial boolean;
  v_used_today integer;
  v_used_month integer;
  v_daily integer;
  v_monthly integer;
  v_allowed boolean;
  v_reason text;
begin
  -- Read-only limits lookup, but only for your own account: without this,
  -- anyone could read any user's plan + usage counts from their UUID.
  if auth.uid() is null or auth.uid() <> p_uid then
    raise exception 'Not authorized.';
  end if;
  v_plan := public.plan_of(p_uid);
  v_trial := public.trial_active(p_uid);
  select count(*) into v_used_today from public.applications
    where user_id = p_uid and created_at >= date_trunc('day', now());
  select count(*) into v_used_month from public.applications
    where user_id = p_uid and created_at >= date_trunc('month', now());

  if v_plan = 'premium' then
    v_daily := 25; v_monthly := null;
  elsif v_plan = 'pro' then
    v_daily := 10; v_monthly := null;
  else
    v_daily := 5; v_monthly := 5;
  end if;

  v_allowed := v_used_today < v_daily and (v_monthly is null or v_used_month < v_monthly);
  if not v_allowed then
    v_reason := case
      when v_monthly is not null and v_used_month >= v_monthly
        then 'Free-plan limit reached: 5 tailored applications this month. Your free month gives 10/day — it has ended.'
      else 'Daily tailor limit reached (' || v_used_today || '/' || v_daily || '). Try again tomorrow.'
    end;
  end if;

  return jsonb_build_object(
    'allowed', v_allowed,
    'reason', v_reason,
    'plan', v_plan,
    'trial_active', v_trial,
    'used_today', v_used_today,
    'daily_limit', v_daily,
    'used_this_month', v_used_month,
    'monthly_limit', v_monthly
  );
end;
$$;

-- Boolean form used by the trigger.
create or replace function public.tailor_allowed(p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select (public.can_tailor(p_uid) ->> 'allowed')::boolean;
$$;

-- Trigger: enforce the cap on INSERT, so no client can bypass it.
create or replace function public.enforce_tailor_cap()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not public.tailor_allowed(new.user_id) then
    raise exception 'Tailor limit reached for this account (server-enforced).';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_enforce_tailor_cap on public.applications;
create trigger trg_enforce_tailor_cap
  before insert on public.applications
  for each row execute function public.enforce_tailor_cap();

-- ---- Sign-in lockout (5 failed attempts -> 15-minute lock) ----

create or replace function public.check_lockout(p_email text)
returns jsonb language sql stable security definer set search_path = public as $$
  -- Aggregate (no GROUP BY) so a missing row still returns one object.
  select jsonb_build_object(
    'locked', coalesce(bool_or(locked_until > now()), false),
    'locked_until', max(locked_until),
    'failed_count', coalesce(max(failed_count), 0)
  )
  from public.auth_attempts where email = lower(p_email);
$$;

create or replace function public.record_failed_attempt(p_email text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
begin
  insert into public.auth_attempts (email, failed_count, last_attempt_at)
  values (lower(p_email), 1, now())
  on conflict (email) do update
    set failed_count = public.auth_attempts.failed_count + 1,
        last_attempt_at = now()
  returning failed_count into v_count;

  if v_count >= 5 then
    update public.auth_attempts
    set locked_until = now() + interval '15 minutes', failed_count = 0
    where email = lower(p_email);
  end if;
end;
$$;

create or replace function public.reset_failed_attempts(p_email text)
returns void language sql security definer set search_path = public as $$
  delete from public.auth_attempts where email = lower(p_email);
$$;

-- Store a recovery-code hash (client sends only the SHA-256 hex, never the code).
create or replace function public.store_recovery_code(p_user_id uuid, p_code_hash text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user_id <> auth.uid() then
    raise exception 'Cannot store a recovery code for another user.';
  end if;
  -- One live code per user. The auth check above is NULL-blind: auth.uid()
  -- is null right after sign-up, before any session exists, and the app's
  -- own signup flow depends on that — so without this cap, anyone who
  -- knows a user id could plant their own recovery code and take over the
  -- account via reset-password, which accepts ANY unused code for the user.
  if exists (select 1 from public.recovery_codes where user_id = p_user_id and used = false) then
    raise exception 'A recovery code already exists for this user.';
  end if;
  insert into public.recovery_codes (user_id, code_hash) values (p_user_id, p_code_hash);
end;
$$;

-- Enforce the one-live-code cap even under races / direct inserts.
-- Cleanup first: keep only the newest unused code per user, so the index
-- builds on databases that already hold duplicates (e.g. double sign-ups).
update public.recovery_codes c set used = true
where used = false and exists (
  select 1 from public.recovery_codes c2
  where c2.user_id = c.user_id and c2.used = false and c2.created_at > c.created_at
);
create unique index if not exists recovery_codes_one_live_per_user
  on public.recovery_codes (user_id) where (used = false);

-- ============ ADMIN LOCK (26 Dec 2026) ============
-- One immutable admin identity: Wakthi Anam Sakin <sakin62511@gmail.com>,
-- display name "Sakin". Enforcement is SERVER-SIDE, never UI-only:
--  * profiles.is_admin + is_owner are true ONLY for that email (column,
--    backfill, ensure_profile, and a trigger all enforce it).
--  * is_admin() ALSO requires the Supabase Auth UUID to be the profile id
--    (profiles.id IS the auth UUID) AND {"role":"admin"} in the user's
--    app_metadata — so nobody can inherit admin by changing an email.
--    app_metadata is set by the owner with the service role, see
--    supabase/admin-bootstrap.md. (user_metadata is NOT trusted: users
--    can edit their own.)
--  * Admin reads go through SECURITY DEFINER RPCs that check is_admin()
--    AND MFA (AAL2) — the RLS policy below only lets an admin list
--    profiles; every other user-data table keeps its own-row policy.
--  * RLS is enabled on EVERY user-data table (see the RLS section above).
--  * Service-role keys live only as Supabase Edge Function secrets /
--    GitHub secrets — never in frontend code or .env.
-- Run this whole file in the Supabase SQL editor to apply. Nothing here
-- touches any user's email, CV, scores or applications.

alter table public.profiles add column if not exists is_admin boolean not null default false;

-- The lock, applied to existing rows: only the owner's Gmail keeps
-- owner/admin. Any other account that somehow holds the flags loses them.
update public.profiles
set is_owner = (lower(email) = 'sakin62511@gmail.com'),
    is_admin = (lower(email) = 'sakin62511@gmail.com');

-- Defense in depth: no INSERT/UPDATE can ever grant owner/admin to any
-- other email, whatever the client sends.
create or replace function public.enforce_admin_lock()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if lower(new.email) <> 'sakin62511@gmail.com' then
    new.is_owner := false;
    new.is_admin := false;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_enforce_admin_lock on public.profiles;
create trigger trg_enforce_admin_lock
  before insert or update on public.profiles
  for each row execute function public.enforce_admin_lock();

-- Bootstrap a profile at first sign-in. Admin/owner ONLY for the owner's
-- Gmail; everyone else is a plain user. A new admin profile with no name
-- displays as "Sakin".
create or replace function public.ensure_profile(p_email text, p_full_name text)
returns public.profiles language plpgsql security definer set search_path = public as $$
declare
  v_profile public.profiles;
  v_is_admin boolean;
begin
  v_is_admin := lower(p_email) = 'sakin62511@gmail.com';
  insert into public.profiles (id, email, full_name, is_owner, is_admin, trial_started_at, trial_ends_at)
  values (
    auth.uid(),
    lower(p_email),
    case when v_is_admin and nullif(p_full_name, '') is null then 'Sakin' else nullif(p_full_name, '') end,
    v_is_admin,
    v_is_admin,
    now(),
    now() + interval '30 days'
  )
  on conflict (id) do update set email = excluded.email
  returning * into v_profile;
  return v_profile;
end;
$$;

-- Is this user the admin? Requires ALL THREE: the profiles flag, the
-- owner's Gmail, and {"role":"admin"} in app_metadata (set with the
-- service role — see admin-bootstrap.md). The JWT check means a
-- profiles-row edit alone can never mint an admin.
create or replace function public.is_admin(p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select p.is_admin
      and lower(p.email) = 'sakin62511@gmail.com'
      and (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
    from public.profiles p where p.id = p_uid
  ), false);
$$;

-- Admin workspace stats (read-only counts, no user content). Requires
-- admin AND MFA (AAL2). Distinct errors so the UI can say exactly why.
create or replace function public.admin_stats()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_aal text;
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'ADMIN_FORBIDDEN: admin role required.';
  end if;
  v_aal := auth.jwt() ->> 'aal';
  if v_aal is distinct from 'aal2' then
    raise exception 'ADMIN_MFA_REQUIRED: admin access requires MFA (authenticator app). Enroll it in Admin → Security first.';
  end if;
  return jsonb_build_object(
    'users', (select count(*) from public.profiles),
    'admins', (select count(*) from public.profiles where is_admin),
    'cvs', (select count(*) from public.master_cvs),
    'jobs', (select count(*) from public.jobs),
    'scores', (select count(*) from public.job_scores),
    'applications', (select count(*) from public.applications),
    'by_stage', (select coalesce(jsonb_object_agg(stage, n), '{}'::jsonb)
                  from (select stage, count(*) as n from public.applications group by stage) s),
    'last_job_fetch', (select max(fetched_at) from public.jobs)
  );
end;
$$;

-- Admin user list (email + plan + dates only — no CVs, scores or
-- applications). Same admin + MFA gates as admin_stats().
create or replace function public.admin_users()
returns table (id uuid, email text, full_name text, plan text, is_admin boolean, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.id, p.email, p.full_name, p.plan, p.is_admin, p.created_at
  from public.profiles p
  where public.is_admin(auth.uid())
    and (auth.jwt() ->> 'aal') = 'aal2'
  order by p.created_at asc;
$$;

-- Admins may list profiles (for the admin panel). All other tables keep
-- their own-row policies; the RPCs above are the only admin read path
-- for aggregate data.
drop policy if exists "admins read profiles" on public.profiles;
create policy "admins read profiles" on public.profiles
  for select using (public.is_admin(auth.uid()));
