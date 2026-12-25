# Admin bootstrap — one-time, owner only

The admin lock in `supabase/schema.sql` is server-enforced, but one piece
cannot be done in SQL: putting `{"role": "admin"}` into the owner's
**app_metadata**. Only the service role can write it. Do this once, from
the owner's machine, with the Supabase **service_role** key (never the
anon key, never in frontend code).

## 1. Apply the SQL

In the Supabase dashboard → SQL editor, run the whole
`supabase/schema.sql` (or at least the "ADMIN LOCK" section at the end).
It is idempotent — safe to re-run.

What it does: adds `profiles.is_admin`, locks owner/admin to
`sakin62511@gmail.com` only (backfill + trigger + `ensure_profile`),
adds `is_admin()` (flag + email + app_metadata role), the
`admin_stats()` / `admin_users()` RPCs (admin + MFA gated), and the
"admins read profiles" RLS policy. It touches no email, CV, score or
application row.

## 2. Set the app_metadata role (needs the service_role key)

Find the owner's Auth user id first (dashboard → Authentication → Users →
sakin62511@gmail.com → copy the UUID), then:

```bash
# From the owner's machine. SERVICE_ROLE_KEY = Supabase service_role key.
# PROJECT_REF = xrbrbdenlbzlxfikqeji
curl -X PUT "https://xrbrbdenlbzlxfikqeji.supabase.co/auth/v1/admin/users/<OWNER_UUID>" \
  -H "apikey: $SERVICE_ROLE_KEY" \
  -H "Authorization: Bearer $SERVICE_ROLE_KEY" \
  -H "Content-Type: application/json" \
  -d '{"app_metadata": {"role": "admin"}}'
```

Expected: `200` with the user object showing
`"app_metadata": {"role": "admin"}`. Do **not** put the role in
`user_metadata` — users can edit their own `user_metadata`, so it
proves nothing.

## 3. Enroll MFA for the admin (in the app)

Sign in as the owner, open the **Admin** tab → **Security**. It enrolls a
TOTP authenticator (any authenticator app): scan the QR code, enter the
6-digit code, done. After that the admin's JWT carries `aal: "aal2"` and
`admin_stats()` / `admin_users()` start returning data.

Until steps 2–3 are done the admin panel stays locked and says exactly
why — that is the lock working, not a bug.

## 4. Verify the lock (negative tests)

1. Sign in with any other Gmail → no Admin tab, and calling the
   `admin_stats` RPC returns `ADMIN_FORBIDDEN`.
2. Sign in as the owner **before** MFA → Admin tab shows
   `ADMIN_MFA_REQUIRED` and no stats.
3. Sign in as the owner **after** MFA → stats + user list load.
4. No other Gmail can read another user's CV or applications: RLS on
   `master_cvs`, `job_scores`, `applications` is own-row only (unchanged
   by this change).

## 5. Redeploy the Edge Function too

The same deploy also redeploys `fetch-jobs` (it now accepts a signed-in
user's JWT, not only the cron secret — that is what fixes the in-app
"Refresh jobs" failure). From the repo:

```bash
cd deploy
supabase functions deploy fetch-jobs
```

(Requires `supabase login` + link — the owner's Supabase token. The
frontend itself deploys via Cloudflare Pages from GitHub as before.)
