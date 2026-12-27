// Settings — Gmail sync (owner-only, server-enforced), account, data export.
// Gmail sync states, honestly:
//  - Non-owner: toggle DISABLED with the reason shown; the server refuses
//    non-owners too (RLS + Edge Function check), so this is not UI-only.
//  - Owner: toggle + live status (checking… / last checked at / result).
//  - Google OAuth not configured: the connect button explains what is missing.

import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import type { GmailSyncState, Profile } from '../lib/types';
import { getGmailSyncState, setGmailSyncEnabled, runGmailSync, signInWithGoogle } from '../lib/gmail';
import { downloadFile, toCsv, toJson } from '../lib/csv';

interface Props {
  userId: string;
  profile: Profile;
  onSignOut: () => void;
}

export default function Settings({ userId, profile, onSignOut }: Props) {
  const [sync, setSync] = useState<GmailSyncState | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    getGmailSyncState(userId)
      .then(setSync)
      .catch((e) => setNotice((e as Error).message));
  }, [userId]);

  async function toggleSync(enabled: boolean) {
    if (!profile.is_owner) return; // UI guard; server enforces too.
    try {
      await setGmailSyncEnabled(userId, enabled);
      setSync((s) => ({ ...(s ?? { enabled: false, last_checked_at: null, last_status: null, last_result: null }), enabled }));
      setNotice(enabled ? 'Gmail sync enabled. It checks for replies to your applications and moves stages forward only.' : 'Gmail sync disabled.');
    } catch (e) {
      setNotice((e as Error).message);
    }
  }

  async function handleSyncNow() {
    setSyncing(true);
    setNotice(null);
    try {
      const res = await runGmailSync();
      setNotice(`Gmail checked: ${res.checked} message(s) scanned, ${res.moved} stage update(s). ${res.note}`);
      setSync(await getGmailSyncState(userId));
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setSyncing(false);
    }
  }

  async function exportData(kind: 'json' | 'csv') {
    setExporting(true);
    try {
      const { data: apps } = await supabase.from('applications').select('*, job:jobs(title,company,url)').eq('user_id', userId);
      const { data: scores } = await supabase.from('job_scores').select('score, matched, missing, job:jobs(title,company)').eq('user_id', userId);
      const payload = { exported_at: new Date().toISOString(), applications: apps ?? [], scores: scores ?? [] };
      if (kind === 'json') downloadFile('ai-job-hunter-export.json', toJson(payload), 'application/json');
      else {
        const rows = (apps ?? []).map((a: Record<string, unknown>) => ({
          job: (a.job as { title?: string } | null)?.title ?? '',
          company: (a.job as { company?: string } | null)?.company ?? '',
          stage: a.stage,
          ats_score: a.ats_score,
          applied_at: a.applied_at,
        }));
        downloadFile('ai-job-hunter-export.csv', toCsv(rows), 'text/csv');
      }
      setNotice('Export downloaded. The browser extension reads this JSON/CSV to sync clipped jobs.');
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="max-w-2xl">
      <p className="eyebrow mb-1.5">Account</p>
      <h2 className="font-display text-[28px] mb-4">Settings</h2>
      {notice && <p className="text-sm rounded-xl p-3 mb-4" style={{ background: 'var(--tint)', border: '1px solid var(--border)' }}>{notice}</p>}

      <section className="glass rounded-2xl p-5 mb-4">
        <h3 className="font-bold">Account</h3>
        <p className="text-dim text-sm mt-1">
          {profile.email}
          {profile.is_owner ? ' · Workspace owner' : ' · Member'}
          {profile.full_name ? ` · ${profile.full_name}` : ''}
        </p>
        <p className="text-dim text-xs mt-2">
          Password reset uses your recovery code only — there is no email reset in this app. Keep the code safe.
        </p>
        <button className="btn-ghost text-sm mt-3" onClick={onSignOut}>
          Sign out
        </button>
      </section>

      <section className="glass rounded-2xl p-5 mb-4">
        <h3 className="font-bold">Gmail sync</h3>
        {!profile.is_owner ? (
          <p className="text-sm mt-2 rounded-xl p-3" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
            Gmail sync is available to the workspace owner only. You are signed in as a member, so this toggle is
            disabled — the server refuses sync requests from non-owners as well.
          </p>
        ) : (
          <>
            <p className="text-dim text-sm mt-1">
              Opt-in, read-only. It detects replies to your applications and moves the tracker forward only — it never
              moves a stage backwards and never sends mail.
            </p>
            <label className="flex items-center gap-2 mt-3 text-sm cursor-pointer">
              <input type="checkbox" checked={sync?.enabled ?? false} onChange={(e) => toggleSync(e.target.checked)} />
              Enable Gmail sync
            </label>
            <p className="text-xs mt-2 text-dim">
              {syncing
                ? 'Checking Gmail now…'
                : sync?.last_checked_at
                  ? `Last checked ${new Date(sync.last_checked_at).toLocaleString()} — ${sync.last_status ?? ''}`
                  : 'Never checked yet.'}
            </p>
            <div className="flex gap-2 mt-3">
              <button className="btn-primary text-sm" disabled={!sync?.enabled || syncing} onClick={handleSyncNow}>
                {syncing ? 'Checking…' : 'Check Gmail now'}
              </button>
              <button className="btn-ghost text-sm" onClick={signInWithGoogle}>
                Connect Google (for Gmail sync)
              </button>
            </div>
            <p className="text-dim text-xs mt-2">
              Needs Google OAuth with the gmail.readonly scope configured in Supabase Auth (see README). Until then,
              “Check Gmail now” will explain what is missing.
            </p>
          </>
        )}
      </section>

      <section className="glass rounded-2xl p-5">
        <h3 className="font-bold">Your data</h3>
        <p className="text-dim text-sm mt-1">
          Export everything — applications, scores, tracker. The browser extension syncs clipped jobs through these
          files (Export JSON/CSV), since the app has no public API.
        </p>
        <div className="flex gap-2 mt-3">
          <button className="btn-ghost text-sm" disabled={exporting} onClick={() => exportData('json')}>
            Export JSON
          </button>
          <button className="btn-ghost text-sm" disabled={exporting} onClick={() => exportData('csv')}>
            Export CSV
          </button>
        </div>
      </section>
    </div>
  );
}
