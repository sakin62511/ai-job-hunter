// Data helpers: loading scores, re-scoring after a CV change (fault-fix:
// saving a changed CV RE-SCORES instead of blanking), and refreshing jobs.
// Scoring runs client-side (deterministic engine); rows are upserted so the
// dashboard never shows a stale or empty board after a CV edit.

import { supabase, callFunction } from './supabase';
import { scoreJob } from './scoring';
import { fetchRemotiveJobs, remotiveToJob } from './remotive';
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
 * Refresh jobs. Prefers the server Edge Function `fetch-jobs` (respects
 * Remotive's max ~4 calls/day and upserts server-side). Falls back to a
 * direct client fetch + upsert when the function is not deployed yet.
 */
export async function refreshJobs(userId: string, targetRoles: string[]): Promise<{ fetched: number; via: string }> {
  try {
    const res = await callFunction<{ fetched: number }>('fetch-jobs', { search: targetRoles[0] ?? '' });
    return { fetched: res.fetched ?? 0, via: 'server' };
  } catch {
    const raw = await fetchRemotiveJobs({ limit: 50, search: targetRoles[0] });
    const mapped = raw.map(remotiveToJob);
    const { error } = await supabase.from('jobs').upsert(mapped, { onConflict: 'external_id' });
    if (error) throw new Error(error.message);
    return { fetched: mapped.length, via: 'client-fallback' };
  }
}

/** Check the server-enforced tailoring limits before creating a packet. */
export async function checkTailorLimits(userId: string) {
  const { data, error } = await supabase.rpc('can_tailor', { p_uid: userId });
  if (error) throw new Error(error.message);
  return data as import('./types').TailorLimits;
}
