// Dashboard — the ranked match feed, redesigned v10 (26 Dec 2026).
// Patterns stolen, per research: Teal (command centre: overview + stages
// + follow-ups), LinkedIn Jobs (personalised feed + instant filters),
// Wellfound (salary / location / remote eligibility on the card),
// Jobright (pale tinted canvas, vivid accent, pill controls, flat tonal
// surfaces, bento stat tiles), Jobscan (explain WHY a match or mismatch —
// never a bare percentage), Huntr (the Tracker owns the Kanban; this tab
// owns the feed). Style: pale mint canvas; the dark ink band holds the
// bento overview + the single top match as a glass showpiece.
// Each job shows: score ring with reasons, matched/missing chips, salary
// (listed or "Market est."), posting age + stale flag + last-checked date,
// sponsorship signal, and the Remotive attribution link. Weak matches are
// labelled "probably skip". Nothing is ever auto-sent.

import { useEffect, useState } from 'react';
import type { JobScore, MasterCv, Profile } from '../lib/types';
import { loadScores, refreshJobs, rescoreAll, getJobsFreshness, checkTailorLimits } from '../lib/data';
import { postingAge, sponsorshipSignal } from '../lib/scoring';
import { salaryInfo, formatSalary } from '../lib/salary';
import { tailorPacket, buildInterviewPrep } from '../lib/tailoring';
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

/** Score ring: coral owns the %, ring colour owns the band. Kinetic
 *  pop on mount; 72px so the number reads as the card's hero. */
function ScoreRing({ score, band }: { score: number; band: 'strong' | 'moderate' | 'skip' }) {
  const r = 30;
  const c = 2 * Math.PI * r;
  const ring = band === 'strong' ? '#00c389' : band === 'moderate' ? '#f5b041' : '#94a3b8';
  return (
    <span className="ring-pop relative inline-flex shrink-0 items-center justify-center" style={{ width: 72, height: 72 }} aria-label={`${score} out of 100`}>
      <svg width="72" height="72" viewBox="0 0 72 72" className="absolute inset-0 -rotate-90">
        <circle cx="36" cy="36" r={r} fill="none" stroke="rgba(148,163,184,0.3)" strokeWidth="6" />
        <circle
          cx="36" cy="36" r={r} fill="none" stroke={ring} strokeWidth="6" strokeLinecap="round"
          strokeDasharray={`${(score / 100) * c} ${c}`}
        />
      </svg>
      <span className="font-mono-num text-xl font-bold" style={{ color: 'var(--highlight)' }}>{score}</span>
    </span>
  );
}

function fmtDate(iso: string | null): string {
  if (!iso) return 'never';
  const d = new Date(iso);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay ? `today ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : d.toLocaleDateString();
}

export default function Dashboard({ userId, profile, cv, onTailored, onOpenReferral, voiceSignal }: Props) {
  const [scores, setScores] = useState<JobScore[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [remoteOnly, setRemoteOnly] = useState(false);
  const [hideStale, setHideStale] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [tailoringId, setTailoringId] = useState<string | null>(null);
  const [lastChecked, setLastChecked] = useState<string | null>(null);
  const [jobCount, setJobCount] = useState(0);

  async function load() {
    setLoading(true);
    try {
      setScores(await loadScores(userId));
      const fresh = await getJobsFreshness();
      setLastChecked(fresh.lastFetchedAt);
      setJobCount(fresh.jobCount);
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
      setNotice(
        res.fetched > 0
          ? `Fetched ${res.fetched} fresh jobs and re-scored your matches.`
          : 'Feed is already fresh (Remotive allows ~4 fetches a day) — re-scored your matches against the stored jobs.'
      );
    } catch (e) {
      setNotice(
        `Refresh failed: ${(e as Error).message} Your stored matches are still here — try again in a few minutes; the daily refresh also runs automatically.`
      );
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

  const active = scores.filter((s) => !s.dismissed);
  const strongCount = active.filter((s) => s.score >= 70).length;
  const topMatch = filter === 'all' && !remoteOnly && !hideStale
    ? [...active].sort((a, b) => b.score - a.score).find((s) => s.score >= 70) ?? null
    : null;

  const visible = scores.filter((s) => {
    if (topMatch && s.id === topMatch.id) return false;
    if (filter === 'strong') return !s.dismissed && s.score >= 70;
    if (filter === 'skip') return !s.dismissed && s.score < 50;
    if (filter === 'dismissed') return s.dismissed;
    if (s.dismissed) return false;
    if (remoteOnly && !s.job?.remote) return false;
    if (hideStale && postingAge(s.job?.published_at ?? null).stale) return false;
    return true;
  });

  function jobCard(s: JobScore, featured: boolean) {
    const job = s.job!;
    const age = postingAge(job.published_at);
    const sponsor = sponsorshipSignal(job.description);
    const sal = salaryInfo(job);
    const band = s.score >= 70 ? 'strong' : s.score >= 50 ? 'moderate' : 'skip';
    return (
      <article key={s.id} className={featured ? 'glass-match rounded-2xl p-5 rise' : 'glass rounded-2xl p-5 glass-hover rise'}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {featured && <p className="eyebrow mb-1" style={{ color: '#ff7a4d' }}>Top match today</p>}
            <h3 className="font-display font-bold text-lg leading-snug tracking-tight">{job.title}</h3>
            <p className="text-dim text-sm">
              {job.company} · {job.location || 'Location not listed'}
              {job.remote ? ' · Remote' : ''}
              {job.job_type ? ` · ${job.job_type}` : ''}
            </p>
          </div>
          <div className="flex flex-col items-center gap-1">
            <ScoreRing score={s.score} band={band} />
            <span className={`text-xs font-bold px-2.5 py-1 rounded-full border ${band === 'strong' ? 'badge-strong' : band === 'moderate' ? 'badge-moderate' : 'badge-skip'}`}>
              {band === 'strong' ? 'Strong' : band === 'moderate' ? 'Worth a look' : 'Probably skip'}
            </span>
          </div>
        </div>

        <p className="text-sm mt-2">
          <span className="font-semibold">{formatSalary(sal)}</span>
          {sal.label === 'Market est.' && (
            <>
              {' '}
              <a className="underline text-xs" style={{ color: '#38bdf8' }} href={sal.source_url ?? undefined} target="_blank" rel="noreferrer">
                verify on Levels.fyi
              </a>
            </>
          )}
          {' · '}
          <span className={age.stale ? 'font-semibold' : ''} style={age.stale ? { color: '#f5b041' } : undefined}>{age.label}</span>
          {age.stale && ' — likely closed, apply only if it still excites you'}
        </p>
        <p className="text-dim text-xs mt-1">
          Checked {fmtDate(job.fetched_at)} · Source: Remotive → employer career page
        </p>
        {sponsor === 'no-sponsorship' && <p className="text-xs mt-1 font-semibold" style={{ color: 'var(--amber)' }}>Posting states no sponsorship.</p>}
        {sponsor === 'mentions' && <p className="text-xs mt-1 font-semibold" style={{ color: 'var(--green)' }}>Posting mentions sponsorship.</p>}

        <div className="mt-3">
          <p className="eyebrow mb-1.5">Why this matches</p>
          <ul className="text-sm space-y-1">
            {s.reasons.map((r, i) => (
              <li key={i} className="text-dim">• {r}</li>
            ))}
          </ul>
        </div>
        {s.matched.length > 0 && (
          <p className="text-xs mt-2 flex flex-wrap gap-1.5 items-center">
            <span className="font-bold" style={{ color: 'var(--green)' }}>Matched:</span>
            {s.matched.map((m) => (
              <span key={m} className="stat-chip">{m}</span>
            ))}
          </p>
        )}
        {s.missing.length > 0 && (
          <p className="text-xs mt-2 flex flex-wrap gap-1.5 items-center">
            <span className="font-bold" style={{ color: 'var(--amber)' }}>Missing:</span>
            {s.missing.map((m) => (
              <span key={m} className="stat-chip">{m}</span>
            ))}
          </p>
        )}

        <div className="flex flex-wrap gap-2 mt-4">
          <button className="btn-mint text-sm" disabled={tailoringId === s.job_id || !cv} onClick={() => handleTailor(s)}>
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
  }

  return (
    <div>
      {/* Overview — command centre on the ink band: bento stat tiles. */}
      <section className="aurora-band aurora-scope p-5 sm:p-6 mb-5 rise">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="eyebrow mb-1" style={{ color: '#2dd4bf' }}>Command centre</p>
            <h2 className="font-display font-bold text-2xl sm:text-3xl leading-tight tracking-tight">Your hunt, <span className="font-serif-accent" style={{ color: '#2dd4bf' }}>at a glance.</span></h2>
            <p className="text-sm mt-1" style={{ color: '#b9c6bd' }}>
              Last checked {fmtDate(lastChecked)} · {jobCount} jobs in the feed ·{' '}
              {lastChecked ? 'freshness verified against the posting date' : 'press Refresh jobs to fill the feed'}
            </p>
          </div>
          <button className="btn-mint" disabled={refreshing} onClick={handleRefresh}>
            {refreshing ? 'Refreshing…' : 'Refresh jobs'}
          </button>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 mt-5">
          <div className="bento-tile">
            <p className="font-mono-num text-3xl font-bold" style={{ color: '#00c389' }}>
              <span className="live-dot inline-block w-2 h-2 rounded-full mr-2 align-middle" style={{ background: '#00c389' }} />
              {strongCount}
            </p>
            <p className="text-xs mt-1" style={{ color: '#b9c6bd' }}>strong {strongCount === 1 ? 'match' : 'matches'} (70+)</p>
          </div>
          <div className="bento-tile">
            <p className="font-mono-num text-3xl font-bold">{active.length}</p>
            <p className="text-xs mt-1" style={{ color: '#b9c6bd' }}>jobs in your feed</p>
          </div>
          <div className="bento-tile">
            <p className="font-mono-num text-3xl font-bold">{scores.filter((s) => s.dismissed).length}</p>
            <p className="text-xs mt-1" style={{ color: '#b9c6bd' }}>dismissed</p>
          </div>
          <div className="bento-tile">
            <p className="text-sm font-bold leading-snug pt-1.5">
              {profile.target_roles.length > 0 ? profile.target_roles.join(', ') : 'No target roles yet — set them in Settings'}
            </p>
            <p className="text-xs mt-1" style={{ color: '#b9c6bd' }}>alerts on for</p>
          </div>
        </div>
        {topMatch && <div className="mt-4">{jobCard(topMatch, true)}</div>}
      </section>

      <div className="flex flex-wrap items-center gap-2 mb-4">
        <h2 className="font-display text-xl font-bold tracking-tight mr-auto">Your matches</h2>
        {(['all', 'strong', 'skip', 'dismissed'] as Filter[]).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`px-3 py-1.5 rounded-full text-sm font-semibold border ${filter === f ? 'tab-active border' : 'border-transparent text-dim'}`}
          >
            {f === 'all' ? 'All' : f === 'strong' ? 'Strong (70+)' : f === 'skip' ? 'Probably skip' : 'Dismissed'}
          </button>
        ))}
        <button
          onClick={() => setRemoteOnly((v) => !v)}
          className={`px-3 py-1.5 rounded-full text-sm font-semibold border ${remoteOnly ? 'tab-active border' : 'border-transparent text-dim'}`}
        >
          Remote only
        </button>
        <button
          onClick={() => setHideStale((v) => !v)}
          className={`px-3 py-1.5 rounded-full text-sm font-semibold border ${hideStale ? 'tab-active border' : 'border-transparent text-dim'}`}
        >
          Hide stale (45+ days)
        </button>
      </div>

      {notice && <p className="text-sm rounded-xl p-3 mb-4" style={{ background: 'var(--tint)', border: '1px solid var(--border)' }}>{notice}</p>}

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
        {visible.map((s) => jobCard(s, false))}
      </div>
    </div>
  );
}
