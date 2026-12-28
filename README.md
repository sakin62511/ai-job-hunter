# AI Job Hunter — Deployable Build

**What this is:** a standalone, deployable rebuild of the AI Job Hunter web app
(the Muse Space `ai-job-hunter`, v7) for **free public hosting** — so real people
can sign up, save a CV, get scored job matches, and apply through the app's
review flow, and the founder can earn through it.

**What this is NOT:** a static demo. Accounts, CVs, scores, tailored packets and
the tracker all persist in Supabase. The direct Muse share failed (server-backed
artifacts cannot be shared) and a static rebuild was ruled out (it would lose
all saved state) — this is the real publish path.

**Status: code + guide only.** No account has been created, nothing has been
deployed, nothing is published. Accounts + the deploy step need the founder's
named go-ahead.

---

## 1. Stack (and why)

| Layer | Choice | Why |
|---|---|---|
| Frontend | **Vite + React 18 + TypeScript + Tailwind CSS 4** | The research plan suggested Next.js + Tailwind + shadcn, but Next.js SSR is wrong for Cloudflare Pages static hosting. Vite + React is the same component model as a static export: `npm run build` emits plain files in `dist/`, which Pages serves as-is. TypeScript catches the wiring mistakes that a 10-screen app invites; Tailwind 4 (via the Vite plugin) keeps the glass theme in one CSS file. No SSR, no server code in the frontend — all server-side enforcement lives in Supabase. |
| Backend / DB / Auth | **Supabase Free** (Postgres + Auth + Edge Functions) | Per the research: 500 MB Postgres, 50,000 MAU auth, commercial use allowed. Row Level Security + `SECURITY DEFINER` functions enforce the tailor caps, trial expiry, Gmail-sync owner rule and sign-in lockout — the frontend only *displays* what the server allows. |
| Job feed | **Remotive public API** (primary) + ATS public APIs (Greenhouse / Lever / Ashby / Workable) via the `fetch-jobs` Edge Function | Remotive is remote-only and free; the ATS APIs are the reliable spine for on-site/hybrid roles. JobSpy is a Python library and cannot run in the browser — the Edge Function does the equivalent job in Deno. |
| AI tailoring | **Built-in deterministic engine (default, no key)** + optional **Gemini free tier** via the `tailor-ai` Edge Function | The deterministic engine reorders/reframes only what the master CV already says and flags anything unprovable — it needs no API key, no account, and can never invent. Gemini is an optional polish layer behind the same never-invent guardrail. |
| Hosting | **Cloudflare Pages (free)** | Commercial use allowed on the free tier. Vercel Hobby is **personal/non-commercial only** — a paid product on Hobby risks suspension, so it is not used. |
| Scheduler | **GitHub Actions (free)** — `.github/workflows/daily-jobs.yml` | Calls `fetch-jobs` once a day and pings the Supabase REST endpoint as a heartbeat. Supabase Free projects **pause after 1 week without activity** — this keeps the project awake. Alternative with no GitHub: cron-job.org (free) on the same schedule. |
| PDF | **jsPDF (core fonts)** | ATS-friendly single-column PDF. Honest limit, carried over from v7: core fonts are WinAnsi, so non-Latin characters (e.g. Bangla) are dropped from the PDF — the app warns with a character count and asks for confirmation, and blocks near-empty CVs. |

**Free-only.** No paid service anywhere in this build. The only unavoidable
future spends (both need a separate budget decision): a custom domain (~$10–12/yr)
and Paddle/Lemon Squeezy verification before any real billing.

**Billing is NOT wired.** The Pricing page shows $12 Launch / $19 Pro / $29 Premium
with "first month free, no card", and states plainly that payments are not live
yet. No money-back or cancellation terms are promised for billing that does not
exist (this was a v7 fault that was fixed). Stripe is not directly available to
a Bangladesh founder — Paddle/Lemon Squeezy need verification before any launch
date is promised.

---

## 2. Accounts needed (create these — founder's named go-ahead required)

1. **Supabase** (free): https://supabase.com — new project (any region; Singapore is closest to Bangladesh). Note the project URL + anon key + service_role key.
2. **Cloudflare** (free): https://dash.cloudflare.com — Pages project. No card needed for Pages free.
3. **GitHub** (free, optional but recommended): holds this folder so Cloudflare Pages auto-deploys on push and the daily-jobs Action runs. Alternative: `wrangler pages deploy dist` from the CLI (see §5).
4. **Google Cloud OAuth client** (free, only for Gmail sync): needed for the Google provider in Supabase Auth with the `gmail.readonly` scope. Without it, Gmail sync stays disabled with an honest explanation. No cost.
5. **Google AI Studio key** (free tier, optional): only if you want the Gemini polish layer in `tailor-ai`. The app works fully without it.

Do NOT create a Vercel account for this (Hobby is non-commercial), and do NOT
create Paddle/Lemon Squeezy yet (verification is a separate step).

---

## 3. Supabase setup (exact steps)

```bash
# Install the Supabase CLI once (local machine or this VM):
npm install -g supabase
supabase login
supabase link --project-ref YOUR-PROJECT-REF
```

1. **Run the schema** — Supabase dashboard → SQL Editor → paste
   `supabase/schema.sql` → Run. This creates all tables, RLS policies, and the
   server-side functions (`ensure_profile`, `check_lockout`,
   `record_failed_attempt`, `store_recovery_code`, `can_tailor`,
   `tailor_allowed`, `enforce_tailor_cap` trigger, `trial_active`, `plan_of`).
2. **Deploy the Edge Functions:**
   ```bash
   supabase functions deploy fetch-jobs
   supabase functions deploy gmail-sync
   supabase functions deploy reset-password
   supabase functions deploy tailor-ai   # optional; needs GEMINI_API_KEY to do anything
   ```
3. **Set Edge Function secrets** (dashboard → Edge Functions → Secrets, or CLI):
   ```bash
   supabase secrets set CRON_SECRET="$(openssl rand -hex 32)"
   # optional:
   supabase secrets set GEMINI_API_KEY="your-google-ai-studio-key"
   ```
   `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are injected automatically
   by Supabase into every function — do not set them by hand, and never put
   the service_role key in the frontend.
4. **Auth settings** — dashboard → Authentication → Providers → Email: enable
   email sign-ups. (Email confirmation: leave ON for production; the app
   handles the "check your inbox" case by showing the sign-up error if no user
   is returned. For the very first test, you may turn confirmation OFF to
   avoid the email round-trip — turn it back ON before launch.)
   For Gmail sync: enable the **Google** provider with a Google Cloud OAuth
   client, and add the `https://www.googleapis.com/auth/gmail.readonly` scope
   in the provider's "Additional scopes" / allowed scopes field.
5. **(Optional) ATS job sources** — to pull on-site/hybrid roles, add rows:
   ```sql
   insert into public.job_sources (type, identifier) values
     ('greenhouse', 'acme'), ('lever', 'acme'), ('ashby', 'acme');
   ```
   `identifier` is the company's board/site slug on that ATS. Remotive needs
   no row — it is the default feed.

---

## 4. Frontend environment variables

Copy `.env.example` to `.env` for local dev. In **Cloudflare Pages**:
Settings → Environment variables → Production:

| Variable | Value |
|---|---|
| `VITE_SUPABASE_URL` | `https://YOUR-PROJECT-REF.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | your anon key (public-safe; RLS enforces access) |

The anon key is safe to ship in the bundle by design — every table is behind
Row Level Security. The **service_role key must never appear** in the frontend,
in `.env`, or in git.

---

## 5. Deploy to Cloudflare Pages

**Option A — Git (recommended, auto-deploys + runs the daily Action):**
1. Push this `deploy/` folder to a GitHub repo.
2. Cloudflare dashboard → Workers & Pages → Create → Pages → Connect to Git →
   select the repo → Framework preset: **Vite** → Build command: `npm run build` →
   Build output directory: `dist` → add the two `VITE_` variables → Save and Deploy.
3. Add the GitHub Action secrets (`SUPABASE_URL`, `SUPABASE_ANON_KEY`,
   `CRON_SECRET`) — see `.github/workflows/daily-jobs.yml`.

**Option B — CLI (no GitHub):**
```bash
npm install && npm run build
npx wrangler pages deploy dist --project-name ai-job-hunter
```
Then set the `VITE_` variables in the Pages dashboard and redeploy. For the
daily refresh without GitHub, create a free cron-job.org job hitting:
- `POST https://YOUR-PROJECT-REF.supabase.co/functions/v1/fetch-jobs`
  with headers `Authorization: Bearer <ANON_KEY>` and `x-cron-secret: <CRON_SECRET>`
- `GET https://YOUR-PROJECT-REF.supabase.co/rest/v1/jobs?select=id&limit=1`
  with headers `apikey: <ANON_KEY>` and `Authorization: Bearer <ANON_KEY>`
  once a day (~08:07 Dhaka).

---

## 6. First-run checklist (after deploy)

1. Open the Pages URL → Create account → **save the recovery code** (shown once;
   there is no email reset) → tick "I saved this code" → continue.
2. Guided first-run: paste CV → target roles → "Find my matches" (fetches
   Remotive jobs, scores them, lands on the ranked feed).
3. Tailor a strong match → check the Review queue → open the employer posting →
   apply there → "I've submitted on the employer posting — mark applied".
4. Settings → Export JSON/CSV works (downloads your applications and scores for your own records).
5. Check the daily-jobs Action ran (or the cron-job.org log) and new jobs appear.

---

## 7. What is enforced where (so nobody "fixes" it in the wrong place)

| Rule | Enforced in |
|---|---|
| 10 tailored/day (Pro/trial), 5/month (free) | Postgres `BEFORE INSERT` trigger on `applications` + `can_tailor()` RPC (UI pre-check only) |
| 30-day free month → free plan after | `profiles.trial_ends_at`, computed by `trial_active()` / `plan_of()` |
| Gmail sync owner-only | RLS policy on `gmail_sync` + owner check inside the `gmail-sync` function |
| 5 failed sign-ins → 15-min lockout | `auth_attempts` table + `check_lockout` / `record_failed_attempt` RPCs |
| Recovery-code reset (no email sender) | `recovery_codes` (SHA-256 hashes) + `reset-password` Edge Function (service role) |
| Per-account data scoping | RLS on every table (`auth.uid() = user_id`); signed-out users see only the sign-in screen |
| Nothing auto-submits | By design: no code path submits an application anywhere; the button only flips a stage |
| Never invents | Deterministic tailoring uses only CV text; Gemini path re-checks every bullet against the CV and drops unprovable ones |

---

## 8. Remotive terms (must be honoured)

- Link back to the Remotive job URL and mention Remotive as the source on every
  listing (the Dashboard does this on every card).
- Do NOT submit Remotive jobs to third-party job sites.
- Do NOT request data more than ~4×/day (the function skips re-fetches within 6h;
  the scheduler runs once a day).
- Jobs are delayed 24h by Remotive. Do not display them to collect sign-ups
  just to show a listing — the product is the matching/tailoring, not the feed.

---

## 9. Known limits of this build (honest list)

- **Not live-tested against a real Supabase project** — no account exists yet.
  Auth, lockout, caps, trial expiry, RLS and the Edge Functions are verified by
  code review + build + unit smoke tests only (see VERIFICATION.md).
- **Gmail sync is not proven end-to-end** — same caveat as v7: no real employer
  reply exists to test against. First real sync runs when the owner enables it.
- **ATS fetchers are best-effort**: Greenhouse/Lever/Ashby/Workable APIs are
  implemented from their public docs but untested against live boards (no
  `job_sources` rows are seeded — Remotive is the only live feed until rows
  are added).
- **Referral finder has no verified-email source** (those are paid). It gives
  public LinkedIn search links + an editable draft; it never invents a name.
- **Salary "Market est." ranges are broad planning ranges**, always labelled,
  with a Levels.fyi verification link — never presented as a verified offer.
- **Voice commands need Chrome/Edge for the mic** (Web Speech API); other
  browsers get the typed fallback. "Auto-detect" uses the browser language.
- **PDF drops non-Latin characters** (jsPDF core fonts are WinAnsi) — warned
  with a character count + confirm, never silently.
- **No backups on Supabase Free** — export data regularly from Settings.
- **The 6 legacy jobs from the Muse Space do NOT carry over** — the rebuild
  starts with an empty job store and re-fetches from Remotive on first run.
  The Space itself is untouched and stays the founder's private tool.

---

## 26 Dec 2026 — admin lock, inside redesign, PWA, three test fixes

Branch: `admin-lock-redesign-pwa` (not deployed — see below).

### Admin lock (server-enforced, never UI-only)
- One admin: **Sakin <sakin62511@gmail.com>**. `profiles.is_admin` + `is_owner`
  are true only for that Gmail — enforced by the column default, a backfill,
  `ensure_profile`, and a `BEFORE INSERT OR UPDATE` trigger, so no client
  can grant admin to another email.
- `is_admin()` additionally requires the profile id to be the Supabase Auth
  UUID **and** `{"role": "admin"}` in **app_metadata** (never `user_metadata` —
  users can edit their own). Admin reads go through the `admin_stats()` /
  `admin_users()` SECURITY DEFINER RPCs, which require admin **and MFA
  (AAL2)**. The Admin tab in the UI is cosmetic; the RPCs are the lock.
- The Admin panel (Admin tab, visible only to the admin) shows read-only
  workspace stats + user list and enrolls a TOTP authenticator in-app.
- **Owner step (not done by code):** `supabase/admin-bootstrap.md` — set the
  app_metadata role with the service_role key, enroll MFA, verify the lock
  with the negative tests, redeploy `fetch-jobs`. Until then the panel says
  exactly which step is missing.

### Inside redesign (premium LIGHT first)
- v9 glass language: warm cream canvas, near-black ink, one teal accent,
  coral owns the match %, Manrope / Newsreader italic / JetBrains Mono.
  Dark mode is the option now, not the default. Glass is a component: the
  dark aurora overview band, the top-match glass card, the floating pill
  nav, the frosted tracker modal. Body copy and forms stay solid.
- Dashboard (Teal / LinkedIn / Wellfound / Jobscan patterns): overview strip
  with counts + last-checked + job alerts (target roles), score rings,
  "Why this matches" first with matched/missing chips, salary / location /
  remote on the card, posted-age + last-checked date per job, Remote-only
  and Hide-stale filters.
- Tracker: Kanban **and** table views. CV Builder and Onboarding parse a
  pasted CV into real sections (headings + skill lexicon) instead of dumping
  it into Summary + Experience.

### PWA (free — no store accounts, no payment)
- `public/manifest.webmanifest`, `sw.js`, `offline.html`, `icons/` (192 /
  512 / maskable / apple-touch-icon). Installable standalone on
  Android/desktop; iPhone via Share → Add to Home Screen. The service
  worker caches the app shell + static assets only — never private CVs or
  authenticated responses.

### Three end-to-end test failures fixed
1. **"Refresh jobs" failed with "permission denied for table jobs"** — the
   client fell back to a direct insert into `jobs`, which RLS forbids, and
   the Edge Function only accepted the cron secret (so every in-app tap
   401'd). Fixed both ends: the client no longer writes to `jobs` at all,
   and `fetch-jobs` now also accepts a signed-in user's JWT (still 6h
   rate-limited; writes stay service-role, server-side). Needs the
   function redeployed to take effect live.
2. **Onboarding Step 1 CV was not saved** — it was only saved at finish,
   and lost entirely when the user opened the CV builder (which only
   flipped local state). Now saved the moment Step 1 is left, parsed into
   real sections, and the builder path persists `onboarding_done` in the DB.
3. **"Continue to the app" dropped back to sign-in** — it called the app
   without checking for a session (no session exists when email
   confirmation is ON). Now it verifies the session, signs in with the
   just-created credentials if needed, and shows the exact reason inline.

### What still needs the owner's Supabase token (not done here)
1. Apply `supabase/schema.sql` (ADMIN LOCK section) in the Supabase SQL editor.
2. Set `{"role": "admin"}` in the owner's app_metadata — see
   `supabase/admin-bootstrap.md` (service_role key).
3. Enroll MFA as the owner (Admin tab → Security) so the admin RPCs unlock.
4. Redeploy the `fetch-jobs` Edge Function (`supabase functions deploy fetch-jobs`).
5. Deploy the frontend via Cloudflare Pages from GitHub (merge the branch
   and push — the branch was deliberately **not** pushed, so nothing went
   live from this work).
6. Re-run the end-to-end user test after 1–5: fresh signup → CV saved →
   refresh works → admin tab appears for the owner only.
