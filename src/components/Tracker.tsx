// Tracker — review queue + kanban (review → applied → screening →
// interview → offer) + interview prep + follow-up reminders + Dismissed
// list with Restore. Review-before-send is the rule: the app NEVER submits
// anything. The button reads "I've submitted on the employer posting —
// mark applied" and only moves the stage. Re-tailoring an applied packet
// asks for confirmation first and demotes it back to review.

import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import type { Application, ApplicationStage, MasterCv, Profile } from '../lib/types';
import { tailorPacket, packetEvidence } from '../lib/tailoring';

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

// Reload persistence (28 Dec reload-state fix): the open packet, the
// kanban/table view, the dismissed toggle and the last notice survive a
// reload — the old code reset them all, so a reload while a packet was
// open dropped the user back to the Matches list. Notices expire after
// 24h so a stale message never haunts the tracker.
const TRACK_KEY = (userId: string) => `ajh-tracker-${userId}`;
const NOTICE_TTL_MS = 24 * 60 * 60 * 1000;
interface TrackPersist {
  selectedId?: string | null;
  view?: 'kanban' | 'table';
  showDismissed?: boolean;
  notice?: { text: string; at: number } | null;
}
function readTrackPersist(userId: string): TrackPersist {
  try {
    return JSON.parse(localStorage.getItem(TRACK_KEY(userId)) ?? '{}') as TrackPersist;
  } catch {
    return {};
  }
}

export default function Tracker({ userId, profile, cv, refreshKey }: Props) {
  const [apps, setApps] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Application | null>(null);
  const [notice, setNotice] = useState<string | null>(() => {
    const n = readTrackPersist(userId).notice;
    return n && Date.now() - n.at < NOTICE_TTL_MS ? n.text : null;
  });
  const [showDismissed, setShowDismissed] = useState(() => readTrackPersist(userId).showDismissed ?? false);
  const [view, setView] = useState<'kanban' | 'table'>(() => readTrackPersist(userId).view ?? 'kanban');
  const [flagText, setFlagText] = useState('');
  const [showFlagForm, setShowFlagForm] = useState(false);

  // Persist the open packet id / view / dismissed toggle / notice on every
  // change; the notice keeps its original timestamp so the 24h expiry is
  // measured from when it was set, not from the last render.
  const lastNoticeRef = useRef<string | null>(null);
  useEffect(() => {
    try {
      const prev = readTrackPersist(userId);
      let noticeEntry = prev.notice ?? null;
      if (notice && notice !== lastNoticeRef.current) noticeEntry = { text: notice, at: Date.now() };
      else if (!notice) noticeEntry = null;
      lastNoticeRef.current = notice;
      localStorage.setItem(
        TRACK_KEY(userId),
        JSON.stringify({ selectedId: selected?.id ?? null, view, showDismissed, notice: noticeEntry })
      );
    } catch {
      // Private mode / quota — the tracker still works, state just doesn't
      // survive a reload.
    }
  }, [userId, selected, view, showDismissed, notice]);

  // Reset the flag form whenever a different packet is opened.
  useEffect(() => {
    setFlagText('');
    setShowFlagForm(false);
  }, [selected?.id]);

  /** "Flag invented claim" (DeepSeek P0-1): the user marks a line that is
   *  NOT in their CV. Stored on the application row's notes (an existing
   *  column — no schema change) with a [USER-FLAGGED] marker, so the flag
   *  survives reloads and shows as a banner until cleared. */
  async function saveUserFlag() {
    if (!selected || !flagText.trim()) return;
    const entry = `[USER-FLAGGED] ${flagText.trim()} (flagged ${new Date().toLocaleDateString()})`;
    const nextNotes = selected.notes ? `${selected.notes}\n${entry}` : entry;
    const { error } = await supabase.from('applications').update({ notes: nextNotes }).eq('id', selected.id);
    if (error) {
      setNotice(error.message);
      return;
    }
    setSelected({ ...selected, notes: nextNotes });
    setFlagText('');
    setShowFlagForm(false);
    setNotice('Flag saved on this packet — it stays marked "not in your CV" until you clear it.');
  }

  async function clearUserFlag() {
    if (!selected) return;
    const nextNotes = selected.notes
      .split('\n')
      .filter((l) => !l.startsWith('[USER-FLAGGED]'))
      .join('\n');
    const { error } = await supabase.from('applications').update({ notes: nextNotes }).eq('id', selected.id);
    if (error) {
      setNotice(error.message);
      return;
    }
    setSelected({ ...selected, notes: nextNotes });
    setNotice('Flag cleared.');
  }

  async function load() {
    setLoading(true);
    const { data, error } = await supabase
      .from('applications')
      .select('*, job:jobs(*)')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    if (error) setNotice(error.message);
    else {
      const rows = (data ?? []) as unknown as Application[];
      setApps(rows);
      // Re-open the packet that was open before the reload (if it still
      // exists) — the id is stored in localStorage, the full row comes
      // from the fresh fetch so the packet is never stale.
      const pendingId = readTrackPersist(userId).selectedId;
      if (pendingId) {
        const match = rows.find((a) => a.id === pendingId);
        if (match) setSelected(match);
      }
    }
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
      {notice && (
        <div className="text-sm rounded-xl p-3 mb-4 break-words flex items-start gap-3" style={{ background: 'var(--tint)', border: '1px solid var(--border)' }}>
          <p className="flex-1">{notice}</p>
          <button className="btn-ghost text-xs shrink-0" onClick={() => setNotice(null)} aria-label="Dismiss notice">
            Dismiss
          </button>
        </div>
      )}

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

            {/* Evidence — every claim traced to its CV source (P0-1). The
                packet makes two kinds of claims: matched skills, and the
                used bullets in the tailored resume above (verbatim CV
                lines). Both trace here — recomputed from the current CV +
                job via the same deterministic packet the Dashboard built,
                so it is correct for older packets too. Gap 2 (28 Dec
                re-test): the old list traced skills only, so a job that
                shared no skill with the CV showed an empty section even
                though the packet's bullets are all real CV lines. */}
            {cv && selected.job && (
              <>
                <h4 className="font-semibold mt-5 mb-2">Evidence — every claim traced to your CV</h4>
                {(() => {
                  const pkt = tailorPacket(cv, selected.job!, profile.target_roles);
                  const ev = packetEvidence(cv, selected.job!, pkt.used_bullets);
                  const total = ev.skills.length + ev.bullets.length;
                  if (total === 0) {
                    return (
                      <p className="text-dim text-xs">
                        This packet makes no evidenced claims — no skills from this posting appear in your CV
                        and the tailored resume has no CV bullets to trace. Check the flagged gaps below
                        before applying.
                      </p>
                    );
                  }
                  return (
                    <>
                      {ev.skills.length > 0 && (
                        <ul className="text-xs space-y-1">
                          {ev.skills.map((e) => (
                            <li key={e.skill}>
                              ✓ <b>{e.skill}</b> — “{e.source}”
                            </li>
                          ))}
                        </ul>
                      )}
                      {ev.bullets.length > 0 && (
                        <>
                          <p className="text-dim text-xs mt-3 mb-1">
                            Resume claims — each bullet below is a verbatim line from your CV:
                          </p>
                          <ul className="text-xs space-y-1">
                            {ev.bullets.map((b, i) => (
                              <li key={i}>
                                ✓ “{b.claim}”
                              </li>
                            ))}
                          </ul>
                        </>
                      )}
                    </>
                  );
                })()}
                <p className="text-dim text-xs mt-2">
                  A claim with no evidence line here is not in your CV — flag it below instead of sending it.
                </p>
              </>
            )}

            {selected.flagged_claims.length > 0 && (
              <>
                <h4 className="font-semibold mt-5 mb-2" style={{ color: 'var(--amber)' }}>Flagged — NOT in your CV, do not claim these</h4>
                <ul className="text-xs space-y-1">
                  {selected.flagged_claims.map((f, i) => (
                    <li key={i}>• {f}</li>
                  ))}
                </ul>
              </>
            )}

            {selected.notes?.includes('[USER-FLAGGED]') && (
              <div
                className="rounded-xl p-3 mt-5 text-sm break-words"
                style={{ background: 'var(--amber-bg)', border: '1px solid color-mix(in srgb, var(--amber) 45%, transparent)' }}
              >
                ⚠ You flagged a claim in this packet as not in your CV. Fix or remove it from the resume above
                before applying.
                <button className="btn-ghost text-xs ml-2" onClick={clearUserFlag}>
                  Clear flag
                </button>
              </div>
            )}
            <button className="btn-ghost text-sm mt-4" onClick={() => setShowFlagForm((v) => !v)}>
              {showFlagForm ? 'Cancel flagging' : 'Flag something invented in this packet'}
            </button>
            {showFlagForm && (
              <div className="mt-2">
                <textarea
                  className="input h-20"
                  placeholder="Which line is not in your CV, and why? e.g. 'The cover letter says I led payment products — my CV never says that.'"
                  value={flagText}
                  onChange={(e) => setFlagText(e.target.value)}
                />
                <button className="btn-primary text-sm mt-2" disabled={!flagText.trim()} onClick={saveUserFlag}>
                  Save flag
                </button>
              </div>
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
