// Tracker — review queue + kanban (review → applied → screening →
// interview → offer) + interview prep + follow-up reminders + Dismissed
// list with Restore. Review-before-send is the rule: the app NEVER submits
// anything. The button reads "I've submitted on the employer posting —
// mark applied" and only moves the stage. Re-tailoring an applied packet
// asks for confirmation first and demotes it back to review.

import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import type { Application, ApplicationStage, MasterCv, Profile } from '../lib/types';
import { tailorPacket } from '../lib/tailoring';

const STAGES: { id: ApplicationStage; label: string }[] = [
  { id: 'review', label: 'Review' },
  { id: 'applied', label: 'Applied' },
  { id: 'screening', label: 'Screening' },
  { id: 'interview', label: 'Interview' },
  { id: 'offer', label: 'Offer' },
  { id: 'rejected', label: 'Rejected' },
];

interface Props {
  userId: string;
  profile: Profile;
  cv: MasterCv | null;
  refreshKey: number;
}

export default function Tracker({ userId, profile, cv, refreshKey }: Props) {
  const [apps, setApps] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Application | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showDismissed, setShowDismissed] = useState(false);
  const [view, setView] = useState<'kanban' | 'table'>('kanban');

  async function load() {
    setLoading(true);
    const { data, error } = await supabase
      .from('applications')
      .select('*, job:jobs(*)')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    if (error) setNotice(error.message);
    else setApps((data ?? []) as unknown as Application[]);
    setLoading(false);
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, refreshKey]);

  async function moveStage(app: Application, stage: ApplicationStage) {
    const patch: Record<string, unknown> = { stage };
    if (stage === 'applied' && !app.applied_at) patch.applied_at = new Date().toISOString();
    if (stage === 'applied') {
      // Day-7 follow-up reminder, set at apply time.
      patch.follow_up_due = new Date(Date.now() + 7 * 86_400_000).toISOString();
    }
    const { error } = await supabase.from('applications').update(patch).eq('id', app.id);
    if (error) setNotice(error.message);
    else {
      setNotice(stage === 'applied' ? 'Marked applied. Follow-up reminder set for 7 days from now.' : `Moved to ${stage}.`);
      setSelected((s) => (s ? { ...s, stage, applied_at: (patch.applied_at as string) ?? s.applied_at, follow_up_due: (patch.follow_up_due as string) ?? s.follow_up_due } : s));
      load();
    }
  }

  async function reTailor(app: Application) {
    if (!cv || !app.job) return;
    if (app.stage !== 'review') {
      const ok = window.confirm(
        'This packet is already past review. Re-tailoring will demote it back to Review — the tailored resume and cover letter will be replaced. Continue?'
      );
      if (!ok) return;
    }
    const packet = tailorPacket(cv, app.job, profile.target_roles);
    const { error } = await supabase
      .from('applications')
      .update({
        resume_text: packet.resume_text,
        cover_letter: packet.cover_letter,
        flagged_claims: packet.flagged_claims,
        ats_score: packet.ats.score,
        ats_missing: packet.ats.missing_keywords,
        stage: 'review',
      })
      .eq('id', app.id);
    if (error) setNotice(error.message);
    else {
      setNotice('Re-tailored from your current CV and moved back to Review.');
      load();
    }
  }

  async function setDismissed(app: Application, dismissed: boolean) {
    const { error } = await supabase.from('applications').update({ dismissed }).eq('id', app.id);
    if (error) {
      setNotice(`Could not ${dismissed ? 'dismiss' : 'restore'} that application: ${error.message}`);
      return;
    }
    load();
  }

  const active = apps.filter((a) => !a.dismissed);
  const dismissed = apps.filter((a) => a.dismissed);
  const dueFollowUps = active.filter((a) => a.follow_up_due && new Date(a.follow_up_due) <= new Date() && a.stage === 'applied');

  return (
    <div>
      <p className="eyebrow mb-1.5">Your pipeline</p>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <h2 className="font-display text-[28px] mr-auto">Tracker</h2>
        <span className="text-dim text-sm hidden sm:inline">
          {active.length} active · {dueFollowUps.length} follow-up{dueFollowUps.length === 1 ? '' : 's'} due
        </span>
        {(['kanban', 'table'] as const).map((v) => (
          <button
            key={v}
            onClick={() => setView(v)}
            className={`px-3 py-1.5 rounded-full text-sm font-semibold border ${view === v ? 'tab-active border' : 'border-transparent text-dim'}`}
          >
            {v === 'kanban' ? 'Kanban' : 'Table'}
          </button>
        ))}
      </div>
      {notice && <p className="text-sm rounded-xl p-3 mb-4" style={{ background: 'var(--tint)', border: '1px solid var(--border)' }}>{notice}</p>}

      {dueFollowUps.length > 0 && (
        <div className="glass rounded-2xl p-4 mb-4 text-sm">
          <b>Follow-up due:</b>{' '}
          {dueFollowUps.map((a) => a.job?.title).join(', ')} — 7 days since applying. A draft is in the application detail; you send it from your Gmail.
        </div>
      )}

      {loading && <p className="text-dim">Loading tracker…</p>}
      {!loading && active.length === 0 && (
        <div className="glass rounded-2xl p-6 text-center">
          <p className="font-semibold">Nothing in the tracker yet.</p>
          <p className="text-dim text-sm mt-1">Tailor a match from the Dashboard and it lands here in Review.</p>
        </div>
      )}

      {view === 'table' && active.length > 0 && (
        <div className="glass rounded-2xl p-2 overflow-x-auto">
          <table className="w-full text-sm min-w-[640px]">
            <thead>
              <tr className="text-left text-dim text-xs">
                <th className="px-3 py-2 font-semibold">Job</th>
                <th className="px-3 py-2 font-semibold">Company</th>
                <th className="px-3 py-2 font-semibold">Stage</th>
                <th className="px-3 py-2 font-semibold">ATS</th>
                <th className="px-3 py-2 font-semibold">Follow-up</th>
              </tr>
            </thead>
            <tbody>
              {active.map((a) => (
                <tr key={a.id} className="border-t border-[var(--border)] hover:bg-[var(--surface-2)] cursor-pointer" onClick={() => setSelected(a)}>
                  <td className="px-3 py-2.5 font-semibold">{a.job?.title}</td>
                  <td className="px-3 py-2.5 text-dim">{a.job?.company}</td>
                  <td className="px-3 py-2.5"><span className="stat-chip">{STAGES.find((s) => s.id === a.stage)?.label}</span></td>
                  <td className="px-3 py-2.5 font-mono-num">{a.ats_score ?? '—'}/100</td>
                  <td className="px-3 py-2.5 text-dim">{a.follow_up_due ? new Date(a.follow_up_due).toLocaleDateString() : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {view === 'kanban' && (
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {STAGES.map((stage) => {
          // Every stage renders, even when empty — a pipeline reads as a
          // pipeline (Huntr/Teal pattern). Empty columns get a quiet dashed
          // slot instead of vanishing and leaving a holey grid.
          const list = active.filter((a) => a.stage === stage.id);
          return (
            <section key={stage.id} className="glass rounded-2xl p-4">
              <h3 className="font-bold mb-3">
                {stage.label} <span className="text-dim text-sm">({list.length})</span>
              </h3>
              {list.length === 0 ? (
                <p className="text-dim text-xs rounded-xl p-3 border border-dashed border-[var(--border)]">
                  No applications here yet.
                </p>
              ) : (
              <div className="space-y-2">
                {list.map((a) => (
                  <button key={a.id} onClick={() => setSelected(a)} className="w-full text-left rounded-xl p-3 border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--tint)]">
                    <p className="font-semibold text-sm">{a.job?.title}</p>
                    <p className="text-dim text-xs">
                      {a.job?.company} · ATS {a.ats_score ?? '—'}/100 (heuristic)
                    </p>
                    {a.flagged_claims.length > 0 && <p className="text-xs mt-1 font-semibold" style={{ color: 'var(--amber)' }}>{a.flagged_claims.length} unverified claim(s) flagged</p>}
                  </button>
                ))}
              </div>
              )}
            </section>
          );
        })}
      </div>
      )}

      <button className="btn-ghost text-sm mt-4" onClick={() => setShowDismissed((v) => !v)}>
        {showDismissed ? 'Hide dismissed' : `Dismissed (${dismissed.length})`}
      </button>
      {showDismissed && (
        <div className="glass rounded-2xl p-4 mt-3">
          {dismissed.length === 0 && <p className="text-dim text-sm">Nothing dismissed.</p>}
          {dismissed.map((a) => (
            <div key={a.id} className="flex items-center justify-between py-2 border-b border-[var(--border)] last:border-0">
              <span className="text-sm">
                {a.job?.title} · {a.job?.company}
              </span>
              <button className="btn-ghost text-xs" onClick={() => setDismissed(a, false)}>
                Restore
              </button>
            </div>
          ))}
        </div>
      )}

      {selected && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-start justify-center p-4 overflow-y-auto z-50" onClick={() => setSelected(null)}>
          <div className="glass-sheet rounded-2xl p-6 max-w-2xl w-full my-8" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-start">
              <div>
                <h3 className="text-lg font-bold">{selected.job?.title}</h3>
                <p className="text-dim text-sm">
                  {selected.job?.company} · Stage: <b>{selected.stage}</b>
                  {selected.follow_up_due && ` · Follow-up due ${new Date(selected.follow_up_due).toLocaleDateString()}`}
                </p>
              </div>
              <button className="btn-ghost text-sm" onClick={() => setSelected(null)}>
                Close
              </button>
            </div>

            <h4 className="font-semibold mt-5 mb-2">Tailored resume (from your real experience only)</h4>
            <pre className="whitespace-pre-wrap text-xs rounded-xl p-3 max-h-56 overflow-y-auto" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>{selected.resume_text}</pre>

            <h4 className="font-semibold mt-5 mb-2">Cover letter</h4>
            <pre className="whitespace-pre-wrap text-xs rounded-xl p-3 max-h-48 overflow-y-auto" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>{selected.cover_letter}</pre>

            {selected.flagged_claims.length > 0 && (
              <>
                <h4 className="font-semibold mt-5 mb-2" style={{ color: 'var(--amber)' }}>Flagged — do not claim these</h4>
                <ul className="text-xs space-y-1">
                  {selected.flagged_claims.map((f, i) => (
                    <li key={i}>• {f}</li>
                  ))}
                </ul>
              </>
            )}

            <p className="text-xs mt-4 text-dim">
              ATS score {selected.ats_score ?? '—'}/100 — a keyword heuristic, not a pass/fail prediction.
              {selected.ats_missing.length > 0 && ` Missing keywords: ${selected.ats_missing.join(', ')}.`}
            </p>

            {selected.interview_prep && (
              <>
                <h4 className="font-semibold mt-5 mb-2">Interview prep</h4>
                <ul className="text-sm space-y-2">
                  {selected.interview_prep.questions.map((q, i) => (
                    <li key={i}>
                      <b>Q:</b> {q.q}
                      <br />
                      <span className="text-dim text-xs">{q.why} — {q.star_hint}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}

            <div className="flex flex-wrap gap-2 mt-6">
              {selected.stage === 'review' && (
                <>
                  <a className="btn-primary text-sm" href={selected.job?.url} target="_blank" rel="noreferrer">
                    Open the employer posting
                  </a>
                  <button className="btn-primary text-sm" onClick={() => moveStage(selected, 'applied')}>
                    I’ve submitted on the employer posting — mark applied
                  </button>
                </>
              )}
              {selected.stage === 'applied' && (
                <button className="btn-primary text-sm" onClick={() => moveStage(selected, 'screening')}>
                  Got a screening reply — move to Screening
                </button>
              )}
              {selected.stage === 'screening' && (
                <button className="btn-primary text-sm" onClick={() => moveStage(selected, 'interview')}>
                  Interview scheduled — move to Interview
                </button>
              )}
              {selected.stage === 'interview' && (
                <button className="btn-primary text-sm" onClick={() => moveStage(selected, 'offer')}>
                  Offer received — move to Offer
                </button>
              )}
              <button className="btn-ghost text-sm" disabled={!cv} onClick={() => reTailor(selected)}>
                Re-tailor from current CV
              </button>
              <button className="btn-ghost text-sm" onClick={() => setDismissed(selected, true)}>
                Dismiss
              </button>
            </div>
            <p className="text-dim text-xs mt-3">
              Nothing is submitted from this app. You apply on the employer’s own posting (career page) and press
              Submit there — never LinkedIn Easy Apply.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
