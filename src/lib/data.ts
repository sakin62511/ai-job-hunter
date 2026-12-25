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
  return (data ?? []) as unknown as JobScore[];
}

/** Re-score every stored job against the current CV version. */
export async function rescoreAll(userId: string, cv: MasterCv, targetRoles: string[]): Promise<number> {
  const { data: jobs, error } = await supabase.from('jobs').select('*');
  if (error) throw new Error(error.message);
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
      dismissed: false,
    };
  });
  if (rows.length === 0) return 0;
  const { error: upErr } = await supabase.from('job_scores').upsert(rows, { onConflict: 'user_id,job_id,cv_version' });
  if (upErr) throw new Error(upErr.message);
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
export async function refreshJobs(userId: string, targetRoles: string[]): Promise<{ fetched: number; via: string }> {
  const res = await callFunction<{ fetched: number; skipped?: string }>('fetch-jobs', { search: targetRoles[0] ?? '' });
  return { fetched: res.fetched ?? 0, via: res.skipped ? `server (skipped: ${res.skipped})` : 'server' };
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
