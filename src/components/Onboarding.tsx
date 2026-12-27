// Guided first-run (fault-fix #1, 19 Dec): a new user lands on SCORED
// matches, not an empty board. Step 1: paste CV (or open the builder).
// Step 2: target roles + locations. Step 3: auto-refresh jobs + score them,
// then the dashboard opens with matches already ranked.
// Fault-fix #2 (26 Dec): the Step 1 CV is saved the moment the user leaves
// Step 1 — never only at finish, and never lost when they open the CV
// builder instead. Sections are parsed for real (headings + skill
// lexicon), not dumped into Summary + Experience.

import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { scoreJob } from '../lib/scoring';
import { parseCvText } from '../lib/cv-parse';
import { refreshJobs } from '../lib/data';
import type { Job, Profile } from '../lib/types';

interface Props {
  userId: string;
  profile: Profile;
  onDone: (jobs: Job[]) => void;
  onOpenBuilder: () => void;
}

export default function Onboarding({ userId, profile, onDone, onOpenBuilder }: Props) {
  const [step, setStep] = useState(1);
  const [cvText, setCvText] = useState('');
  const [roles, setRoles] = useState(profile.target_roles.join(', '));
  const [locations, setLocations] = useState(profile.target_locations.join(', '));
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function saveProfileAndCv() {
    const roleList = roles.split(',').map((r) => r.trim()).filter(Boolean);
    const locList = locations.split(',').map((r) => r.trim()).filter(Boolean);
    const { error: pErr } = await supabase
      .from('profiles')
      .update({ target_roles: roleList, target_locations: locList })
      .eq('id', userId);
    if (pErr) throw new Error(pErr.message);

    if (cvText.trim().length >= 50) {
      const sections = parseCvText(cvText.trim());
      const { error: cvErr } = await supabase.from('master_cvs').upsert(
        { user_id: userId, raw_text: cvText.trim(), sections, version: 1 },
        { onConflict: 'user_id' }
      );
      if (cvErr) throw new Error(cvErr.message);
    }
    return { roleList, cvText: cvText.trim() };
  }

  /** Save the Step 1 CV right now, so it survives leaving Step 1. */
  async function saveCvNow() {
    if (cvText.trim().length < 50) return;
    const { error } = await supabase.from('master_cvs').upsert(
      { user_id: userId, raw_text: cvText.trim(), sections: parseCvText(cvText.trim()), version: 1 },
      { onConflict: 'user_id' }
    );
    if (error) throw new Error(error.message);
  }

  /** Open the CV builder: the pasted CV is saved first, and onboarding is
   *  marked done in the DB (the old code only flipped local state, so a
   *  reload dropped the user back into onboarding with no CV saved). A
   *  short (< 50-char) paste is saved too — otherwise it is silently
   *  dropped; the 50-char gate belongs on the Step-1 Continue button,
   *  not here. */
  async function openBuilder() {
    setError(null);
    setBusy(true);
    try {
      await saveProfileAndCv();
      const pasted = cvText.trim();
      if (pasted.length > 0 && pasted.length < 50) {
        const { error: shortErr } = await supabase.from('master_cvs').upsert(
          { user_id: userId, raw_text: pasted, sections: parseCvText(pasted), version: 1 },
          { onConflict: 'user_id' }
        );
        if (shortErr) throw new Error(shortErr.message);
      }
      const { error } = await supabase.from('profiles').update({ onboarding_done: true }).eq('id', userId);
      if (error) throw new Error(error.message);
      onOpenBuilder();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    setError(null);
    setBusy(true);
    try {
      setStatus('Saving your profile…');
      const { roleList } = await saveProfileAndCv();

      setStatus('Fetching today’s remote jobs…');
      let jobs: Job[] = [];
      try {
        // Server-side refresh only: the client may not write to `jobs`
        // (RLS forbids it) — the old direct upsert always failed with
        // "permission denied for table jobs" and aborted onboarding.
        await refreshJobs(userId, roleList);
        const { data, error } = await supabase.from('jobs').select('*').order('published_at', { ascending: false }).limit(50);
        if (error) throw error;
        jobs = (data ?? []) as Job[];
      } catch (e) {
        // Refresh unavailable: keep going with whatever is stored and let
        // the scheduled daily refresh fill the feed later.
        setStatus(`Job fetch failed (${(e as Error).message}) — your matches will appear when the daily refresh runs. Continuing…`);
        const { data } = await supabase.from('jobs').select('*').order('published_at', { ascending: false }).limit(50);
        jobs = (data ?? []) as Job[];
      }

      setStatus('Scoring matches against your CV…');
      if (jobs.length > 0 && cvText.trim().length >= 50) {
        const rows = jobs.map((job) => {
          const s = scoreJob(cvText, job, roleList);
          return {
            user_id: userId,
            job_id: job.id,
            cv_version: 1,
            score: s.score,
            matched: s.matched,
            missing: s.missing,
            reasons: s.reasons,
            dismissed: false,
          };
        });
        const { error: scErr } = await supabase.from('job_scores').upsert(rows, { onConflict: 'user_id,job_id,cv_version' });
        if (scErr) throw new Error(scErr.message);
      }

      await supabase.from('profiles').update({ onboarding_done: true }).eq('id', userId);
      onDone(jobs);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="glass rounded-2xl p-6 max-w-2xl mx-auto">
      <p className="eyebrow mb-1.5">First run</p>
      <h2 className="font-display text-[28px]">Welcome — let’s set up your hunt</h2>
      <p className="text-dim text-sm mt-1 mb-5">Three quick steps, then you land on scored matches — not an empty board.</p>
      <div className="flex gap-2 mb-6 text-xs font-semibold">
        {[1, 2, 3].map((n) => (
          <span key={n} className={`px-3 py-1.5 rounded-full border ${step >= n ? 'tab-active border' : 'border-transparent text-dim'}`}>
            Step {n}: {n === 1 ? 'Your CV' : n === 2 ? 'Target roles' : 'First matches'}
          </span>
        ))}
      </div>

      {step === 1 && (
        <>
          <label className="text-sm font-semibold">Paste your CV</label>
          <textarea
            className="input mt-2 h-48"
            placeholder={'Paste your full CV here — experience, skills, education…\n(The CV builder is available after setup for structured editing.)'}
            value={cvText}
            onChange={(e) => setCvText(e.target.value)}
          />
          <p className="text-dim text-xs mt-2">
            Your CV is the single source of truth. Tailoring only ever uses what is in here — nothing is invented.
          </p>
          <div className="flex gap-2 mt-4">
            <button
              className="btn-primary"
              disabled={cvText.trim().length < 50 || busy}
              onClick={async () => {
                setError(null);
                setBusy(true);
                try {
                  await saveCvNow();
                  setStep(2);
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? 'Saving…' : 'Continue'}
            </button>
            <button className="btn-ghost" disabled={busy} onClick={openBuilder}>
              Build it in the CV builder instead
            </button>
          </div>
          {cvText.trim().length > 0 && cvText.trim().length < 50 && (
            <p className="text-xs mt-2" style={{ color: 'var(--red)' }}>Paste a bit more — at least a few lines of experience.</p>
          )}
        </>
      )}

      {step === 2 && (
        <>
          <label className="text-sm font-semibold">Target roles (comma-separated)</label>
          <input className="input mt-2" placeholder="e.g. Frontend Developer, React Developer" value={roles} onChange={(e) => setRoles(e.target.value)} />
          <label className="text-sm font-semibold block mt-4">Target locations</label>
          <input className="input mt-2" placeholder="e.g. Remote, USA, UK" value={locations} onChange={(e) => setLocations(e.target.value)} />
          <div className="flex gap-2 mt-4">
            <button className="btn-ghost" onClick={() => setStep(1)}>Back</button>
            <button
              className="btn-primary"
              disabled={!roles.trim() || busy}
              onClick={async () => {
                // Save roles NOW, not only at finish (P1-7): if the user
                // leaves after step 2, the roles must already be stored.
                setError(null);
                setBusy(true);
                try {
                  await saveProfileAndCv();
                  setStep(3);
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? 'Saving…' : 'Continue'}
            </button>
          </div>
        </>
      )}

      {step === 3 && (
        <>
          <p className="text-sm">
            Ready. We will fetch today’s remote jobs, score each one against your CV with reasons, and open your
            ranked matches.
          </p>
          {status && <p className="text-sm mt-3 break-words" style={{ color: 'var(--accent)' }}>{status}</p>}
          {error && <p className="text-sm mt-3 break-words" style={{ color: 'var(--red)' }}>{error}</p>}
          <div className="flex gap-2 mt-4">
            <button className="btn-ghost" onClick={() => setStep(2)}>Back</button>
            <button className="btn-primary" disabled={busy} onClick={finish}>
              {busy ? 'Working…' : 'Find my matches'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
