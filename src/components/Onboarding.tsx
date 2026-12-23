// Guided first-run (fault-fix #1, 19 Dec): a new user lands on SCORED
// matches, not an empty board. Step 1: paste CV (or open the builder).
// Step 2: target roles + locations. Step 3: auto-refresh jobs + score them,
// then the dashboard opens with matches already ranked.

import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { fetchRemotiveJobs, remotiveToJob } from '../lib/remotive';
import { scoreJob } from '../lib/scoring';
import { assembleCvText } from '../lib/pdf';
import type { CvSection, Job, Profile } from '../lib/types';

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
      const sections: CvSection[] = [
        { id: 's1', kind: 'summary', title: 'Summary', body: cvText.trim().split('\n').slice(0, 3).join('\n') },
        { id: 's2', kind: 'experience', title: 'Experience', body: cvText.trim() },
      ];
      const { error: cvErr } = await supabase.from('master_cvs').upsert(
        { user_id: userId, raw_text: cvText.trim(), sections, version: 1 },
        { onConflict: 'user_id' }
      );
      if (cvErr) throw new Error(cvErr.message);
    }
    return { roleList, cvText: cvText.trim() };
  }

  async function finish() {
    setError(null);
    setBusy(true);
    try {
      setStatus('Saving your profile…');
      const { roleList } = await saveProfileAndCv();

      setStatus('Fetching today’s remote jobs from Remotive…');
      let jobs: Job[] = [];
      try {
        const raw = await fetchRemotiveJobs({ limit: 50, search: roleList[0] });
        const mapped = raw.map(remotiveToJob);
        const { data, error } = await supabase.from('jobs').upsert(mapped, { onConflict: 'external_id' }).select();
        if (error) throw error;
        jobs = (data ?? []) as Job[];
      } catch (e) {
        // Offline / function not deployed yet: keep going with an empty feed
        // and let the scheduled Edge Function fill it later.
        setStatus('Job fetch failed — your matches will appear when the daily refresh runs. Continuing…');
        jobs = [];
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
      <h2 className="text-xl font-bold">Welcome — let’s set up your hunt</h2>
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
            <button className="btn-primary" disabled={cvText.trim().length < 50} onClick={() => setStep(2)}>
              Continue
            </button>
            <button className="btn-ghost" onClick={onOpenBuilder}>
              Build it in the CV builder instead
            </button>
          </div>
          {cvText.trim().length > 0 && cvText.trim().length < 50 && (
            <p className="text-red-300 text-xs mt-2">Paste a bit more — at least a few lines of experience.</p>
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
            <button className="btn-primary" disabled={!roles.trim()} onClick={() => setStep(3)}>
              Continue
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
          {status && <p className="text-sky-300 text-sm mt-3">{status}</p>}
          {error && <p className="text-red-300 text-sm mt-3">{error}</p>}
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
