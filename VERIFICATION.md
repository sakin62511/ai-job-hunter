# AI Job Hunter (deployable build) — Verification Report

**Date:** 19 Dec 2026
**Location:** `~/workspace/ai-job-hunter/deploy/`
**What was verified here, and what was NOT.** Nothing in this report claims a
live test that did not happen.

## 1. Build — PASSES

- `npm install` — 113 packages, exit 0.
- `npm run build` (`tsc -b && vite build`) — **passes, exit 0** (478 modules).
  Two TypeScript errors found and fixed during the build:
  1. `App.tsx` — Supabase query-result cast needed `as unknown as …`.
  2. `VoiceButton.tsx` — `onReadTop` returns a `Promise<string>`, not `string`.
- Output: `dist/` 2.9 MB total (largest piece is the pdf.js worker, 1.37 MB —
  normal for client-side PDF text extraction).
- `vite preview` serves the app: `GET /` → **200**, main JS asset → **200**.
- Built bundle contains the app strings ("Job matches with proof",
  "probably skip") — the React app is in the bundle, not just a shell.

## 2. Engine smoke tests — ALL PASS (30/30)

Run: `esbuild scripts/smoke-test.ts --bundle … && node /tmp/smoke-test.mjs`
(kept in `scripts/smoke-test.ts` so it can be re-run after any change).

| Area | Assertions | Result |
|---|---|---|
| Scoring (deterministic, with reasons) | score 0–100; matching CV scores ≥60; React/TypeScript matched; Go/Kubernetes missing; reasons present; family detected; unrelated CV scores <50 ("probably skip") | 7/7 |
| Tailoring (never invents) | resume keeps real CV facts; no invented employer/skill; Go/Kubernetes flagged as unverified; cover letter present; ATS score in range; ATS missing keywords listed | 6/6 |
| Interview prep | 5 questions; STAR stories sourced from the CV | 2/2 |
| Salary | listed salary shown as "Listed"; no-salary job gets labelled "Market est." with a verification link; `$75k - $95k` parses to 75000–95000 | 3/3 |
| Posting age / sponsorship | "2 days ago"; "We do not offer visa sponsorship" detected as no-sponsorship (regex fixed after an initial failure) | 2/2 |
| PDF guards | Bangla chars counted as non-Latin; near-empty CV blocked; real CV passes without confirm; Bangla CV requires confirm | 4/4 |
| Voice intents | find jobs; tailor best; read top; "Gmail check করো"; "Referral খুঁজো"; unknown stays unknown | 6/6 |

One failure was found and fixed during testing: the sponsorship regex missed
"do not offer visa sponsorship". The regex now covers that phrasing.

## 3. Edge Functions — syntax-checked (not executed)

`esbuild --bundle --external:npm:*` passes for all four (Deno runtime is not
installed here, and no Supabase project exists yet, so they cannot be executed):

- `supabase/functions/fetch-jobs/index.ts` — OK
- `supabase/functions/gmail-sync/index.ts` — OK
- `supabase/functions/reset-password/index.ts` — OK
- `supabase/functions/tailor-ai/index.ts` — OK

Also verified live: `GET https://remotive.com/api/remote-jobs?limit=2` → **200**,
response shape matches the parser (`jobs[]` with id/title/company_name/tags/
salary/description/publication_date). Remotive's legal notice was read: link
back + mention Remotive, max ~4 requests/day, do not re-submit to third-party
job sites — all honoured in the code and README.

## 4. Feature checklist vs Space v7

| v7 feature (incl. 19 Dec fault fixes) | Rebuilt? | Notes |
|---|---|---|
| Email/password accounts, per-account scoping | ✅ | Supabase Auth + RLS on every table; signed-out sees only sign-in |
| 5 failed attempts → 15-min lockout, visible unlock time + countdown | ✅ | `auth_attempts` + RPCs; AuthPanel shows lock + countdown |
| Recovery-code reset (no email sender), code shown once, "I saved this code" gate | ✅ | SHA-256 hash stored via RPC; `reset-password` Edge Function verifies + marks used |
| Guided first-run (CV → roles → auto refresh + score → scored matches) | ✅ | Onboarding wizard; lands on ranked feed |
| CV save re-scores instead of blanking | ✅ | `rescoreAll()` on every CV save (CVBuilder + Onboarding) |
| CV builder: experience/education/skills/links/summary, 3 templates, live preview, PDF | ✅ | Classic/Modern/Compact; jsPDF export |
| PDF non-Latin warning with char count + confirm; blocks near-empty CVs | ✅ | `checkPdf()`; Bangla chars counted, never silently dropped |
| Real remote jobs daily (Remotive) | ✅ | `fetch-jobs` Edge Function + client fallback; daily GitHub Action |
| Per-job match score with matched/missing reasons; weak = "probably skip" | ✅ | Deterministic engine; bands 70+/50–69/<50 |
| Tailoring only from real experience; unverified claims flagged, never invented | ✅ | Deterministic engine + optional Gemini path with the same guardrail |
| Review-before-send; button "I've submitted on the employer posting — mark applied" | ✅ | No code path submits anything; button only flips a stage |
| Tracker review → applied → screening → interview → offer (+ rejected) + interview prep | ✅ | Kanban + JD-derived prep + STAR stories from the CV |
| Dismissed list with Restore | ✅ | Job scores + applications both support dismiss/restore |
| Re-tailor demote confirm | ✅ | Confirm dialog; demotes to Review |
| Referral finder | ✅ | Public LinkedIn search links + editable draft; honest empty state for obscure companies; **no invented names** (see §5) |
| ATS check (heuristic, labelled) | ✅ | Keyword coverage + parse notes; shown as a heuristic everywhere |
| Salary: listed, or "Market est." with source link | ✅ | Broad ranges, always labelled, Levels.fyi link |
| Gmail sync owner-only + server-enforced, honest UI states | ✅ | RLS + Edge Function owner check; toggle disabled with reason for non-owners; last-checked status for owner |
| Voice commands, 47 languages + auto-detect, review-before-send holds | ✅ | Web Speech API + typed fallback; 47-language picker |
| 10 tailored/day + 30-day free-month expiry, server-enforced | ✅ | Postgres trigger + `can_tailor()`; trial → free plan (5/month) after expiry |
| Pricing: first month free, no card; $12/$19/$29 | ✅ | Copy corrected: no money-back/cancel claims for billing that doesn't exist |
| Design: deep trust blue + frosted glass, light + dark mode | ✅ | #00123C → #003A9B → #0A66C2 gradient; glass cards; theme toggle |
| Export JSON/CSV (extension sync path) | ✅ | Settings → Export; extension reads these files |
| Daily job refresh | ✅ | GitHub Action 02:07 UTC + heartbeat (Supabase Free pauses after 1 week idle) |

## 5. What could NOT be reproduced faithfully (honest gaps)

1. **Referral finder "real named contacts":** v7 showed named contacts (in the
   Space, likely via its built-in AI). Without a paid email-verification
   service and without an LLM key configured, this build cannot produce real
   names — and inventing them would be worse than omitting them. It gives
   public LinkedIn people-search deep links + an editable draft instead. The
   optional Gemini path could enrich this later (documented in README §9).
2. **Live Gmail reply detection:** implemented end-to-end in code (OAuth scope,
   Edge Function matching, forward-only stage moves), but — same as v7 — not
   proven against a real employer reply. First real sync is the test.
3. **ATS public-API fetchers (Greenhouse/Lever/Ashby/Workable):** implemented
   from public docs, untested against live boards; no `job_sources` rows are
   seeded. Remotive is the only verified live feed.
4. **The 6 legacy jobs** from the Space do not carry over (by design — the
   Space is untouched; the rebuild starts empty and re-fetches).

## 6. NOT yet live-tested (needs accounts + deploy)

- No Supabase project exists: **auth, lockout, recovery-code reset, RLS,
  tailor-cap trigger, trial expiry, and all four Edge Functions have never
  run.** They are verified by code review + build + smoke tests only.
- No Cloudflare Pages deploy: the production URL does not exist yet.
- No browser render test: no Chrome binary on this VM, so the React UI has
  never been rendered in a browser — only built and served. First load in a
  real browser is still an untested step.
- PDF upload parsing (pdf.js worker) is bundled but never exercised in a
  browser; paste + .txt/.md upload paths are the safe fallback.
- The 10/day cap and the 30-day expiry moment have never been hit live
  (same as v7's own caveat).

## 7. Files delivered

```
deploy/
  package.json, vite.config.ts, tsconfig.json, index.html
  .env.example, .gitignore, wrangler.toml
  README.md                  ← deployment guide (this report's companion)
  VERIFICATION.md            ← this file
  public/favicon.svg
  scripts/smoke-test.ts      ← 30-assertion engine test
  src/                       ← React app (App, 9 components, 14 lib modules)
  supabase/schema.sql        ← tables, RLS, server-side enforcement
  supabase/functions/{fetch-jobs,gmail-sync,reset-password,tailor-ai}/index.ts
  .github/workflows/daily-jobs.yml   ← daily refresh + heartbeat
  dist/                      ← production build output (rebuilt; safe to deploy)
```
