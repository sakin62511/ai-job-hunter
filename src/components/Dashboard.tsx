// Dashboard — the ranked match feed.
// Each job shows: score with reasons, matched/missing, salary (listed or
// "Market est."), posting age + stale flag, sponsorship signal, and the
// Remotive attribution link. Weak matches are labelled "probably skip".

import { useEffect, useState } from 'react';
import type { JobScore, MasterCv, Profile } from '../lib/types';
import { loadScores, refreshJobs, rescoreAll } from '../lib/data';
import { postingAge, sponsorshipSignal } from '../lib/scoring';
import { salaryInfo, formatSalary } from '../lib/salary';
import { tailorPacket, buildInterviewPrep } from '../lib/tailoring';
import { checkTailorLimits } from '../lib/data';
import { supabase } from '../lib/supabase';

type Filter = 'all' | 'strong' | 'skip' | 'dismissed';

interface Props {
  userId: string;
  profile: Profile;
  cv: MasterCv | null;
  onTailored: () => void;
  onOpenReferral: (jobId: string) => void;
  voiceSignal?: { kind: 'refresh' | 'tailor-best'; nonce: number } | null;
}

export default function Dashboard({ userId, profile, cv, onTailored, onOpenReferral, voiceSignal }: Props) {
  const [scores, setScores] = useState<JobScore[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [tailoringId, setTailoringId] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      setScores(await loadScores(userId));
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // Voice intents from the floating mic: refresh the feed, or tailor the
  // best match — both end in the review queue, never in an auto-submit.
  useEffect(() => {
    if (!voiceSignal) return;
    if (voiceSignal.kind === 'refresh') {
      handleRefresh();
    } else if (voiceSignal.kind === 'tailor-best') {
      const best = scores.filter((s) => !s.dismissed).sort((a, b) => b.score - a.score)[0];
      if (best) handleTailor(best);
      else setNotice('No matches to tailor yet — refresh jobs first.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceSignal?.nonce]);

  async function handleRefresh() {
    setRefreshing(true);
    setNotice(null);
    try {
      const res = await refreshJobs(userId, profile.target_roles);
      if (cv) await rescoreAll(userId, cv, profile.target_roles);
      await load();
      setNotice(`Fetched ${res.fetched} jobs and re-scored your matches.`);
    } catch (e) {
      setNotice(`Refresh failed: ${(e as Error).message}`);
    } finally {
      setRefreshing(false);
    }
  }

  async function handleTailor(score: JobScore) {
    if (!cv || !score.job) return;
    setTailoringId(score.job_id);
    setNotice(null);
    try {
      const limits = await checkTailorLimits(userId);
      if (!limits.allowed) {
        setNotice(
          limits.reason ??
            `Daily tailor limit reached (${limits.used_today}/${limits.daily_limit}). The cap is enforced server-side — try again tomorrow.`
        );
        return;
      }
      const packet = tailorPacket(cv, score.job, profile.target_roles);
      const { error } = await supabase.from('applications').upsert(
        {
          user_id: userId,
          job_id: score.job_id,
          stage: 'review',
          dismissed: false,
          resume_text: packet.resume_text,
          cover_letter: packet.cover_letter,
          flagged_claims: packet.flagged_claims,
          ats_score: packet.ats.score,
          ats_missing: packet.ats.missing_keywords,
          interview_prep: buildInterviewPrep(cv, score.job),
          notes: '',
        },
        { onConflict: 'user_id,job_id' }
      );
      if (error) throw new Error(error.message);
      setNotice(`Tailored packet created for ${score.job.title} — it is in your Review queue. Nothing is sent from the app.`);
      onTailored();
    } catch (e) {
      setNotice(`Tailoring failed: ${(e as Error).message}`);
    } finally {
      setTailoringId(null);
    }
  }

  async function handleDismiss(score: JobScore, dismiss: boolean) {
    await supabase.from('job_scores').update({ dismissed: dismiss }).eq('id', score.id);
    await load();
  }

  const visible = scores.filter((s) => {
    if (filter === 'strong') return !s.dismissed && s.score >= 70;
    if (filter === 'skip') return !s.dismissed && s.score < 50;
    if (filter === 'dismissed') return s.dismissed;
    return !s.dismissed;
  });

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <h2 className="text-xl font-bold mr-auto">Your matches</h2>
        {(['all', 'strong', 'skip', 'dismissed'] as Filter[]).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`px-3 py-1.5 rounded-lg text-sm font-semibold border ${filter === f ? 'tab-active border' : 'border-transparent text-dim'}`}
          >
            {f === 'all' ? 'All' : f === 'strong' ? 'Strong (70+)' : f === 'skip' ? 'Probably skip' : 'Dismissed'}
          </button>
        ))}
        <button className="btn-primary" disabled={refreshing} onClick={handleRefresh}>
          {refreshing ? 'Refreshing…' : 'Refresh jobs'}
        </button>
      </div>

      {notice && <p className="text-sm text-sky-200 bg-sky-500/10 border border-sky-400/30 rounded-xl p-3 mb-4">{notice}</p>}

      {!cv && (
        <div className="glass rounded-2xl p-4 mb-4 text-sm">
          No CV yet — add one in the <b>CV Builder</b> tab so matches can be scored. Jobs below are unscored until then.
        </div>
      )}

      {loading && <p className="text-dim">Loading matches…</p>}
      {!loading && visible.length === 0 && (
        <div className="glass rounded-2xl p-6 text-center">
          <p className="font-semibold">No matches in this view yet.</p>
          <p className="text-dim text-sm mt-1">
            {scores.length === 0
              ? 'Press “Refresh jobs” to fetch today’s remote jobs — they are scored against your CV automatically.'
              : 'Try another filter.'}
          </p>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {visible.map((s) => {
          const job = s.job!;
          const age = postingAge(job.published_at);
          const sponsor = sponsorshipSignal(job.description);
          const sal = salaryInfo(job);
          const band = s.score >= 70 ? 'strong' : s.score >= 50 ? 'moderate' : 'skip';
          return (
            <article key={s.id} className="glass rounded-2xl p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-bold text-lg leading-snug">{job.title}</h3>
                  <p className="text-dim text-sm">
                    {job.company} · {job.location || 'Location not listed'}
                    {job.remote ? ' · Remote' : ''}
                  </p>
                </div>
                <span className={`shrink-0 text-xs font-bold px-2.5 py-1 rounded-full border ${band === 'strong' ? 'badge-strong' : band === 'moderate' ? 'badge-moderate' : 'badge-skip'}`}>
                  {s.score}/100 · {band === 'strong' ? 'Strong' : band === 'moderate' ? 'Worth a look' : 'Probably skip'}
                </span>
              </div>

              <p className="text-sm mt-2">
                <span className="font-semibold">{formatSalary(sal)}</span>
                {sal.label === 'Market est.' && (
                  <>
                    {' '}
                    <a className="text-sky-300 underline text-xs" href={sal.source_url ?? undefined} target="_blank" rel="noreferrer">
                      verify on Levels.fyi
                    </a>
                  </>
                )}
                {' · '}
                <span className={age.stale ? 'text-amber-300' : ''}>{age.label}</span>
                {age.stale && ' — likely closed, apply only if it still excites you'}
              </p>
              {sponsor === 'no-sponsorship' && <p className="text-amber-300 text-xs mt-1">Posting states no sponsorship.</p>}
              {sponsor === 'mentions' && <p className="text-emerald-300 text-xs mt-1">Posting mentions sponsorship.</p>}

              <ul className="text-sm mt-3 space-y-1">
                {s.reasons.map((r, i) => (
                  <li key={i} className="text-dim">• {r}</li>
                ))}
              </ul>
              {s.matched.length > 0 && <p className="text-xs mt-2 text-emerald-300">Matched: {s.matched.join(', ')}</p>}
              {s.missing.length > 0 && <p className="text-xs mt-1 text-amber-300">Missing: {s.missing.join(', ')}</p>}

              <div className="flex flex-wrap gap-2 mt-4">
                <button className="btn-primary text-sm" disabled={tailoringId === s.job_id || !cv} onClick={() => handleTailor(s)}>
                  {tailoringId === s.job_id ? 'Tailoring…' : 'Tailor resume + cover letter'}
                </button>
                <a className="btn-ghost text-sm" href={job.url} target="_blank" rel="noreferrer">
                  View posting
                </a>
                <button className="btn-ghost text-sm" onClick={() => onOpenReferral(s.job_id)}>
                  Referral
                </button>
                {s.dismissed ? (
                  <button className="btn-ghost text-sm" onClick={() => handleDismiss(s, false)}>
                    Restore
                  </button>
                ) : (
                  <button className="btn-ghost text-sm" onClick={() => handleDismiss(s, true)}>
                    Dismiss
                  </button>
                )}
              </div>
              <p className="text-dim text-[11px] mt-3">
                Job via Remotive — <a className="underline" href={job.url} target="_blank" rel="noreferrer">view on Remotive</a>
              </p>
            </article>
          );
        })}
      </div>
    </div>
  );
}
