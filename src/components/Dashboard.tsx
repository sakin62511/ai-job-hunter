// Dashboard — the ranked match feed, redesigned v11 (26 Dec 2026).
// Patterns stolen, per research: Teal (command centre: overview + stages
// + follow-ups), LinkedIn Jobs (personalised feed + instant filters),
// Wellfound (salary / location / remote eligibility on the card),
// Jobscan (explain WHY a match or mismatch — never a bare percentage),
// Huntr (the Tracker owns the Kanban; this tab owns the feed).
// Style: premium LIGHT command centre — Fraunces headline, stat row with
// one hero number per block, solid-ink featured top match (no glass over
// data), Otta-style key-facts-first cards with green matched / grey
// missing chips. Nothing is ever auto-sent.
// Each job shows: score ring with reasons, matched/missing chips, salary
// (listed or "Market est."), posting age + stale flag + last-checked date,
// sponsorship signal, and the Remotive attribution link. Weak matches are
// sponsorship signal, and the per-source attribution link. Weak matches are
// labelled "probably skip". Nothing is ever auto-sent.

import { useEffect, useRef, useState } from 'react';
import type { JobScore, MasterCv, Profile } from '../lib/types';
import { sourceLabel } from '../lib/types';
import { loadScores, refreshJobs, rescoreAll, getJobsFreshness, checkTailorLimits } from '../lib/data';
import { postingAge, sponsorshipSignal } from '../lib/scoring';
import { salaryInfo, formatSalary } from '../lib/salary';
import { tailorPacket, buildInterviewPrep } from '../lib/tailoring';
import { supabase } from '../lib/supabase';

type Filter = 'all' | 'strong' | 'skip' | 'dismissed';

// Reload persistence (28 Dec reload-state fix): the filter, the two
// toggles and the last notice survive a reload — the old code reset them
// all to defaults, so a reload dropped the user's place in the feed.
// Notices expire after 24h so a stale message never haunts the feed.
const DASH_KEY = (userId: string) => `ajh-dashboard-${userId}`;
const NOTICE_TTL_MS = 24 * 60 * 60 * 1000;
interface DashPersist {
  filter?: Filter;
  remoteOnly?: boolean;
  hideStale?: boolean;
  notice?: { text: string; at: number } | null;
}
function readDashPersist(userId: string): DashPersist {
  try {
    return JSON.parse(localStorage.getItem(DASH_KEY(userId)) ?? '{}') as DashPersist;
  } catch {
    return {};
  }
}

interface Props {
  userId: string;
  profile: Profile;
  cv: MasterCv | null;
  onTailored: () => void;
  onOpenReferral: (jobId: string) => void;
  voiceSignal?: { kind: 'refresh' | 'tailor-best'; nonce: number } | null;
}

/** Score ring: coral owns the %, ring colour owns the band. Strong uses the
    theme accent (deep teal on the light canvas) — except on the solid-ink
    featured card, where the light teal reads on ink. */
function ScoreRing({ score, band, size = 64, onInk = false }: { score: number; band: 'strong' | 'moderate' | 'skip'; size?: number; onInk?: boolean }) {
  const r = (size / 2 - 6);
  const c = 2 * Math.PI * r;
  const ring = band === 'strong' ? (onInk ? '#2dd4bf' : 'var(--accent)') : band === 'moderate' ? '#f5b041' : '#94a3b8';
  const cx = size / 2;
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }} aria-label={`${score} out of 100`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="absolute inset-0 -rotate-90">
        <circle cx={cx} cy={cx} r={r} fill="none" stroke="rgba(148,163,184,0.3)" strokeWidth="5" />
        <circle
          cx={cx} cy={cx} r={r} fill="none" style={{ stroke: ring }} strokeWidth="5" strokeLinecap="round"
          strokeDasharray={`${(score / 100) * c} ${c}`}
        />
      </svg>
      <span className="font-mono-num font-bold" style={{ color: '#e4572e', fontSize: size >= 80 ? '1.5rem' : '1.125rem' }}>{score}</span>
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
  const [filter, setFilter] = useState<Filter>(() => {
    const f = readDashPersist(userId).filter;
    return f === 'strong' || f === 'skip' || f === 'dismissed' ? f : 'all';
  });
  const [remoteOnly, setRemoteOnly] = useState(() => readDashPersist(userId).remoteOnly ?? false);
  const [hideStale, setHideStale] = useState(() => readDashPersist(userId).hideStale ?? false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState<string | null>(() => {
    const n = readDashPersist(userId).notice;
    return n && Date.now() - n.at < NOTICE_TTL_MS ? n.text : null;
  });
  const [tailoringId, setTailoringId] = useState<string | null>(null);
  const [lastChecked, setLastChecked] = useState<string | null>(null);
  const [jobCount, setJobCount] = useState(0);

  // Persist filter / toggles / notice on every change; the notice keeps
  // its original timestamp so the 24h expiry is measured from when it
  // was set, not from the last render.
  const lastNoticeRef = useRef<string | null>(null);
  useEffect(() => {
    try {
      const prev = readDashPersist(userId);
      let noticeEntry = prev.notice ?? null;
      if (notice && notice !== lastNoticeRef.current) noticeEntry = { text: notice, at: Date.now() };
      else if (!notice) noticeEntry = null;
      lastNoticeRef.current = notice;
      localStorage.setItem(
        DASH_KEY(userId),
        JSON.stringify({ filter, remoteOnly, hideStale, notice: noticeEntry })
      );
    } catch {
      // Private mode / quota — the feed still works, state just doesn't
      // survive a reload.
    }
  }, [userId, filter, remoteOnly, hideStale, notice]);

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
      let rescoreNote = '';
      if (cv) {
        try {
          await rescoreAll(userId, cv, profile.target_roles);
        } catch (re) {
          // The fetch itself succeeded — don't report the whole refresh as
          // failed when only the re-score did. Matches may be stale until
          // the next refresh.
          rescoreNote = ` Re-score failed (${(re as Error).message}) — matches may be stale; try Refresh again.`;
        }
      }
      await load();
      setNotice(
        (res.fetched > 0
          ? `Fetched ${res.fetched} fresh jobs and re-scored your matches.`
          : res.errors.length > 0
            ? `Could not reach the job feeds (${res.errors.join('; ')}) — no new jobs this time. Your stored matches are still here; the daily refresh will retry.`
            : 'Feed is already fresh (Remotive allows ~4 fetches a day) — re-scored your matches against the stored jobs.') + rescoreNote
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
      // The 10/day cap counts NEW applications (the server trigger fires
      // on INSERT only). Re-tailoring a job that already has a packet is
      // an update, not a new application — it must not consume a slot or
      // get blocked once the cap is hit. (Tracker re-tailor already works
      // this way; the Dashboard used to check the cap unconditionally.)
      const { data: existingApp } = await supabase
        .from('applications')
        .select('id')
        .eq('user_id', userId)
        .eq('job_id', score.job_id)
        .maybeSingle();
      if (!existingApp) {
        const limits = await checkTailorLimits(userId);
        if (!limits.allowed) {
          setNotice(
            limits.reason ??
              `Daily tailor limit reached (${limits.used_today}/${limits.daily_limit}). The cap is enforced server-side — try again tomorrow.`
          );
          return;
        }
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
    const { error } = await supabase.from('job_scores').update({ dismissed: dismiss }).eq('id', score.id);
    if (error) {
      setNotice(`Could not ${dismiss ? 'dismiss' : 'restore'} that match: ${error.message}`);
      return;
    }
    await load();
  }

  const active = scores.filter((s) => !s.dismissed);
  // P0-2 (DeepSeek, 28 Dec user test): scores are only real when a CV
  // exists to score against. Without one the old code still showed the
  // stored rows — a flat 13/100 for every job — which looked like a real
  // personal score. Gate EVERYTHING on `cv`: no CV, no numbers.
  const scored = Boolean(cv);
  const strongCount = scored ? active.filter((s) => s.score >= 70).length : 0;
  const topMatch = scored && filter === 'all' && !remoteOnly && !hideStale
    ? [...active].sort((a, b) => b.score - a.score).find((s) => s.score >= 70) ?? null
    : null;

  const visible = scores.filter((s) => {
    if (topMatch && s.id === topMatch.id) return false;
    // Filter branch first, then the Remote-only / Hide-stale toggles apply
    // to EVERY branch (they used to be skipped for strong / skip /
    // dismissed, so the toggles silently did nothing there).
    if (filter === 'strong' && !(s.score >= 70 && !s.dismissed)) return false;
    if (filter === 'skip' && !(s.score < 50 && !s.dismissed)) return false;
    if (filter === 'dismissed' && !s.dismissed) return false;
    if (filter === 'all' && s.dismissed) return false;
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
    // Meta line: build from parts and normalise "·" spacing inside the
    // raw values — a posting with job_type "Full-time ·Remote" used to
    // render "Full-time ·Remote" with no space.
    const metaParts = [job.company, job.location, job.remote ? 'Remote' : null, job.job_type]
      .filter(Boolean)
      .map((p) => String(p).replace(/\s*·\s*/g, ' · ').trim());
    return (
      <article key={s.id} className={featured ? 'card-featured p-6 rise' : 'glass rounded-2xl p-5 glass-hover rise'}>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            {featured && <p className="eyebrow mb-2">Top match today</p>}
            <h3 className="font-bold text-[19px] leading-snug tracking-tight">
              <a href={job.url} target="_blank" rel="noreferrer" className="hover:underline" title="Open the employer posting">
                {job.title}
              </a>
            </h3>
            <p className="text-dim text-sm mt-0.5">{metaParts.join(' · ')}</p>
            {/* Key facts first (Otta): salary, age and sponsorship in one
                scannable strip, ahead of the reasons. */}
            <p className="fact-strip">
              <span className="font-bold text-[15px]">{formatSalary(sal)}</span>
              {sal.label === 'Market est.' && (
                <a className="underline text-xs" style={{ color: featured ? '#5eead4' : 'var(--accent)' }} href={sal.source_url ?? undefined} target="_blank" rel="noreferrer">
                  verify on Levels.fyi
                </a>
              )}
              <span className="fact-sep">·</span>
              <span className={age.stale ? 'font-semibold' : ''} style={age.stale ? { color: '#f5b041' } : undefined}>{age.label}</span>
              {age.stale && <span className="text-xs">— likely closed, apply only if it still excites you</span>}
              {sponsor === 'no-sponsorship' && (
                <>
                  <span className="fact-sep">·</span>
                  <span className="text-xs font-semibold" style={{ color: '#f5b041' }}>No sponsorship</span>
                </>
              )}
              {sponsor === 'mentions' && (
                <>
                  <span className="fact-sep">·</span>
                  <span className="text-xs font-semibold" style={{ color: '#4ade80' }}>Mentions sponsorship</span>
                </>
              )}
            </p>
          </div>
          <div className="flex flex-col items-center gap-1.5">
            {scored ? (
              <>
                <ScoreRing score={s.score} band={band} size={featured ? 80 : 64} onInk={featured} />
                <span className={`text-xs font-bold px-2.5 py-1 rounded-full border ${band === 'strong' ? 'badge-strong' : band === 'moderate' ? 'badge-moderate' : 'badge-skip'}`}>
                  {band === 'strong' ? 'Strong' : band === 'moderate' ? 'Worth a look' : 'Probably skip'}
                </span>
              </>
            ) : (
              // No CV = no score, shown honestly (P0-2): the old code
              // showed the stored number (a flat 13) as if it were a
              // personal match. Unscored jobs keep their facts, never a
              // fake percentage.
              <span className="text-xs font-bold px-2.5 py-1 rounded-full border" title="Add your CV to score this job">
                Unscored
              </span>
            )}
          </div>
        </div>

        <p className="text-dim text-xs mt-3">
          Checked {fmtDate(job.fetched_at)} · Source: {sourceLabel(job.source, job.company)} → employer career page
        </p>

        {scored ? (
          <>
            <div className="mt-3">
              <p className="eyebrow mb-1.5">Why this matches</p>
              <ul className="text-sm space-y-1">
                {s.reasons.map((r, i) => (
                  <li key={i} className="text-dim">• {r}</li>
                ))}
              </ul>
            </div>
            {/* Matched is ALWAYS shown (Gap 1, 28 Dec re-test): the old
                code hid this line when matched was empty, so a card whose
                CV shared no skill with the posting showed only "Missing: …"
                and the user could never tell whether matching had run at
                all. The honest empty state is the point — it proves the
                scorer ran and found nothing, instead of looking broken. */}
            <p className="text-xs mt-2.5 flex flex-wrap gap-1.5 items-center">
              <span className="font-bold" style={{ color: '#4ade80' }}>Matched:</span>
              {s.matched.length > 0 ? (
                s.matched.map((m) => (
                  <span key={m} className="chip-matched">✓ {m}</span>
                ))
              ) : (
                <span className="text-dim">No skills from this posting appear in your CV</span>
              )}
            </p>
            {s.missing.length > 0 && (
              <p className="text-xs mt-2 flex flex-wrap gap-1.5 items-center">
                <span className="font-bold text-dim">Missing:</span>
                {s.missing.map((m) => (
                  <span key={m} className="chip-missing">{m}</span>
                ))}
              </p>
            )}
          </>
        ) : (
          <p className="text-dim text-sm mt-3">
            Unscored — add your CV in the CV Builder tab and this job gets a real score with reasons.
          </p>
        )}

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
          Job via {sourceLabel(job.source, job.company)} — <a className="underline" href={job.url} target="_blank" rel="noreferrer">view on {sourceLabel(job.source, job.company)}</a>
        </p>
      </article>
    );
  }

  return (
    <div>
      {/* Overview — light command section (v11): Fraunces headline, one hero
          number per block in a stat row, then the solid-ink top match. The
          aurora band is gone — no glass over data. */}
      <section className="mb-6 rise">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="eyebrow mb-1.5">Dashboard</p>
            <h2 className="font-display text-[32px] leading-[1.05]">
              Your hunt, <em style={{ color: 'var(--accent)' }}>at a glance.</em>
            </h2>
            <p className="text-dim text-sm mt-1.5">
              {loading ? (
                'Loading your matches…'
              ) : (
                <>
                  Last checked {fmtDate(lastChecked)} · {jobCount} jobs in the feed ·{' '}
                  {lastChecked ? 'freshness verified against the posting date' : 'press Refresh jobs to fill the feed'}
                  {' · '}Alerts on for: {profile.target_roles.length > 0 ? profile.target_roles.join(', ') : 'no target roles yet — set them in Settings'}
                </>
              )}
            </p>
            <p className="text-dim text-xs mt-1">
              Jobs come from the Remotive feed — the same postings for every user. Remote OK jobs join after the next update. Scores are personal: they
              come only from your CV, never from the shared pool.
            </p>
          </div>
          <button className="btn-primary" disabled={refreshing} onClick={handleRefresh}>
            {refreshing ? 'Refreshing…' : 'Refresh jobs'}
          </button>
        </div>
        <div className="stat-row mt-5">
          <div className="stat-cell">
            <div className="stat-num stat-num-hero">{strongCount}</div>
            <div className="stat-label">Strong matches · 70+</div>
          </div>
          <div className="stat-cell">
            <div className="stat-num">{active.length}</div>
            <div className="stat-label">In your feed</div>
          </div>
          <div className="stat-cell">
            <div className="stat-num">{scores.filter((s) => s.dismissed).length}</div>
            <div className="stat-label">Dismissed</div>
          </div>
          <div className="stat-cell">
            <div className="stat-num" style={{ fontSize: 'clamp(0.85rem, 3.4vw, 1.1rem)', paddingTop: '0.35rem' }}>{fmtDate(lastChecked)}</div>
            <div className="stat-label">Last checked</div>
          </div>
        </div>
        {topMatch && <div className="mt-5">{jobCard(topMatch, true)}</div>}
      </section>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 mb-4">
        <h2 className="font-display text-[22px] mr-auto">Your matches</h2>
        {(['all', 'strong', 'skip', 'dismissed'] as Filter[]).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`nav-tab ${filter === f ? 'nav-tab-active' : ''}`}
          >
            {f === 'all' ? 'All' : f === 'strong' ? 'Strong (70+)' : f === 'skip' ? 'Probably skip' : 'Dismissed'}
          </button>
        ))}
        <button
          onClick={() => setRemoteOnly((v) => !v)}
          className={`nav-tab ${remoteOnly ? 'nav-tab-active' : ''}`}
        >
          Remote only
        </button>
        <button
          onClick={() => setHideStale((v) => !v)}
          className={`nav-tab ${hideStale ? 'nav-tab-active' : ''}`}
        >
          Hide stale (45+ days)
        </button>
      </div>

      {notice && (
        <div className="text-sm rounded-xl p-3 mb-4 break-words flex items-start gap-3" style={{ background: 'var(--tint)', border: '1px solid var(--border)' }}>
          <p className="flex-1">{notice}</p>
          <button className="btn-ghost text-xs shrink-0" onClick={() => setNotice(null)} aria-label="Dismiss notice">
            Dismiss
          </button>
        </div>
      )}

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
