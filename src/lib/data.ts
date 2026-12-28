// Data helpers: loading scores, re-scoring after a CV change (fault-fix:
// saving a changed CV RE-SCORES instead of blanking), and refreshing jobs.
// Scoring runs client-side (deterministic engine); rows are upserted so the
// dashboard never shows a stale or empty board after a CV edit.

import { supabase, callFunction } from './supabase';
import { scoreJob } from './scoring';
import type { Job, JobScore, MasterCv } from './types';

export async function loadScores(userId: string): Promise<JobScore[]> {
  const { data, error } = await supabase
    .from('job_scores')
    .select('*, job:jobs(*)')
    .eq('user_id', userId)
    .order('score', { ascending: false });
  if (error) throw new Error(error.message);
  // Defence against stale-version duplicates: a CV save writes a new
  // cv_version, and older rows must never show the same job twice.
  return dedupeScores((data ?? []) as unknown as JobScore[]);
}

/**
 * Keep one score row per job — the highest cv_version wins (ties: the
 * first row, i.e. the highest score, since loadScores orders by score).
 * Pure helper, unit-tested in scripts/smoke-test.ts.
 */
export function dedupeScores(scores: JobScore[]): JobScore[] {
  const best = new Map<string, JobScore>();
  for (const s of scores) {
    const prev = best.get(s.job_id);
    if (!prev || s.cv_version > prev.cv_version) best.set(s.job_id, s);
  }
  return [...best.values()].sort((a, b) => b.score - a.score);
}

/**
 * Carry the user's dismiss/restore choices across a re-score: rows are
 * keyed by (user, job, cv_version), so a fresh version must not resurrect
 * a dismissed match. Pure helper, unit-tested in scripts/smoke-test.ts.
 */
export function mergeDismissed(
  rows: { job_id: string; dismissed: boolean }[],
  existing: { job_id: string; dismissed: boolean }[]
): { job_id: string; dismissed: boolean }[] {
  const dismissedByJob = new Map(existing.map((e) => [e.job_id, e.dismissed]));
  return rows.map((r) => ({ ...r, dismissed: dismissedByJob.get(r.job_id) ?? r.dismissed }));
}

/** Re-score every stored job against the current CV version. */
export async function rescoreAll(userId: string, cv: MasterCv, targetRoles: string[]): Promise<number> {
  const { data: jobs, error } = await supabase.from('jobs').select('*');
  if (error) throw new Error(error.message);
  // Preserve dismiss/restore choices made on earlier versions — a re-score
  // used to write dismissed:false for every row, silently resurrecting
  // dismissed matches on every Refresh / CV save.
  const { data: existing } = await supabase
    .from('job_scores')
    .select('job_id, dismissed')
    .eq('user_id', userId);
  const dismissedByJob = new Map(((existing ?? []) as { job_id: string; dismissed: boolean }[]).map((e) => [e.job_id, e.dismissed]));
  const rows = ((jobs ?? []) as Job[]).map((job) => {
    const s = scoreJob(cv.raw_text, job, targetRoles);
    return {
      user_id: userId,
      job_id: job.id,
      cv_version: cv.version,
      score: s.score,
      matched: s.matched,
      missing: s.missing,
      reasons: s.reasons,
      dismissed: dismissedByJob.get(job.id) ?? false,
    };
  });
  if (rows.length === 0) return 0;
  const { error: upErr } = await supabase.from('job_scores').upsert(rows, { onConflict: 'user_id,job_id,cv_version' });
  if (upErr) throw new Error(upErr.message);
  // Drop superseded versions: without this, every CV save (which bumps
  // cv.version) leaves the old rows behind and the dashboard shows each
  // job twice — once per version.
  const { error: delErr } = await supabase
    .from('job_scores')
    .delete()
    .eq('user_id', userId)
    .neq('cv_version', cv.version);
  if (delErr) throw new Error(delErr.message);
  return rows.length;
}

/**
 * Refresh jobs. Server-only: the `fetch-jobs` Edge Function upserts with
 * the service role (Remotive terms: max ~4 fetches/day, enforced by the
 * function's 6-hour skip). There is deliberately NO client-side fallback
 * that writes to `jobs` — authenticated users have no INSERT policy on
 * that table, so the old fallback always failed with
 * "permission denied for table jobs" and left the feed frozen. If the
 * function is unreachable, the error is surfaced honestly and the stored
 * jobs stay usable.
 */
export async function refreshJobs(userId: string, targetRoles: string[]): Promise<{ fetched: number; via: string; errors: string[] }> {
  const res = await callFunction<{ fetched: number; skipped?: string; errors?: string[] }>('fetch-jobs', { search: targetRoles[0] ?? '' });
  // The function returns `errors` (per-feed failures) alongside fetched: 0
  // — without them the Dashboard told the user the feed was "already
  // fresh" when both feeds had actually failed. Thread them through.
  return { fetched: res.fetched ?? 0, via: res.skipped ? `server (skipped: ${res.skipped})` : 'server', errors: res.errors ?? [] };
}

/** Feed freshness for the dashboard header: newest fetch + job count. */
export async function getJobsFreshness(): Promise<{ lastFetchedAt: string | null; jobCount: number }> {
  const { data, error } = await supabase
    .from('jobs')
    .select('fetched_at')
    .order('fetched_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const { count } = await supabase.from('jobs').select('id', { count: 'exact', head: true });
  return { lastFetchedAt: (data as { fetched_at: string } | null)?.fetched_at ?? null, jobCount: count ?? 0 };
}

/** Check the server-enforced tailoring limits before creating a packet. */
export async function checkTailorLimits(userId: string) {
  const { data, error } = await supabase.rpc('can_tailor', { p_uid: userId });
  if (error) throw new Error(error.message);
  // can_tailor returns NULL when the user has no profile/limits row yet —
  // the caller surfaces this as a notice, it must never crash on .allowed.
  if (!data) throw new Error('Tailor limit check returned no data. Try again in a moment.');
  return data as import('./types').TailorLimits;
}
