// Admin panel — owner only (Sakin, sakin62511@gmail.com).
// The tab itself is shown when profile.is_admin, but that is cosmetic:
// every read here goes through SECURITY DEFINER RPCs that check is_admin()
// (flag + Gmail + {"role":"admin"} in app_metadata) AND MFA (AAL2).
// Until the owner completes the bootstrap (supabase/admin-bootstrap.md)
// the panel says exactly which step is missing — that is the lock working.

import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import type { AdminStats, AdminUser, Profile } from '../lib/types';

function errText(e: unknown): string {
  const m = (e as Error).message ?? String(e);
  if (m.includes('ADMIN_MFA_REQUIRED')) return 'MFA required — enroll an authenticator below, then reload this tab.';
  if (m.includes('ADMIN_FORBIDDEN')) return 'Admin role not active yet. Complete the bootstrap in supabase/admin-bootstrap.md (app_metadata role + MFA).';
  return m;
}

export default function AdminPanel({ profile }: { profile: Profile }) {
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // MFA enrolment state.
  const [mfaEnrolled, setMfaEnrolled] = useState<boolean | null>(null);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [verifyCode, setVerifyCode] = useState('');
  const [mfaMsg, setMfaMsg] = useState<string | null>(null);
  const [mfaBusy, setMfaBusy] = useState(false);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const { data: s, error: sErr } = await supabase.rpc('admin_stats');
      if (sErr) throw new Error(sErr.message);
      if (!s) throw new Error('Admin stats returned no data.');
      setStats(s as AdminStats);
      const { data: u, error: uErr } = await supabase.rpc('admin_users');
      if (uErr) throw new Error(uErr.message);
      setUsers((u ?? []) as AdminUser[]);
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  }

  async function checkMfa() {
    const { data } = await supabase.auth.mfa.listFactors();
    // `data.totp` is typed verified-only; `data.all` holds every factor.
    const totp = (data?.all ?? []).filter((f) => f.factor_type === 'totp');
    setMfaEnrolled(totp.some((f) => f.status === 'verified'));
    const unverified = totp.find((f) => f.status === 'unverified');
    if (unverified) setFactorId(unverified.id);
  }

  useEffect(() => {
    load();
    checkMfa();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function startEnroll() {
    setMfaMsg(null);
    setMfaBusy(true);
    try {
      const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Admin authenticator' });
      if (error) throw error;
      setFactorId(data.id);
      setQrCode(data.totp.qr_code);
      const { data: ch, error: chErr } = await supabase.auth.mfa.challenge({ factorId: data.id });
      if (chErr) throw chErr;
      setChallengeId(ch.id);
      setMfaMsg('Scan the QR code with your authenticator app, then enter the 6-digit code.');
    } catch (e) {
      setMfaMsg((e as Error).message);
    } finally {
      setMfaBusy(false);
    }
  }

  async function verifyEnroll() {
    if (!factorId || !challengeId) return;
    setMfaMsg(null);
    setMfaBusy(true);
    try {
      const { error } = await supabase.auth.mfa.verify({ factorId, challengeId, code: verifyCode.trim() });
      if (error) throw error;
      setMfaMsg('MFA enrolled. Sign out and sign back in, then this tab will unlock.');
      setQrCode(null);
      setVerifyCode('');
      await checkMfa();
    } catch (e) {
      setMfaMsg((e as Error).message);
    } finally {
      setMfaBusy(false);
    }
  }

  const stages: [string, string][] = [
    ['review', 'Review'],
    ['applied', 'Applied'],
    ['screening', 'Screening'],
    ['interview', 'Interview'],
    ['offer', 'Offer'],
    ['rejected', 'Rejected'],
  ];

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <h2 className="font-display text-xl font-bold tracking-tight mr-auto">Admin — Sakin</h2>
        <span className="admin-badge">Admin · {profile.email}</span>
      </div>
      <p className="text-dim text-sm mb-4">
        Workspace admin, locked to this Gmail only. Stats and the user list are read-only and served
        server-side — the panel shows them only after the admin role and MFA are both verified.
      </p>

      {loading && <p className="text-dim">Loading admin data…</p>}
      {error && (
        <div className="glass rounded-2xl p-4 mb-4 text-sm">
          <b>Admin locked:</b> {error}{' '}
          <button className="btn-ghost text-sm ml-2" onClick={load}>Retry</button>
        </div>
      )}

      {stats && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-4">
            {[
              ['Users', stats.users],
              ['CVs stored', stats.cvs],
              ['Jobs in feed', stats.jobs],
              ['Applications', stats.applications],
            ].map(([label, value]) => (
              <div key={label as string} className="glass rounded-2xl p-4">
                <p className="font-mono-num text-3xl font-bold">{value as number}</p>
                <p className="text-dim text-sm">{label as string}</p>
              </div>
            ))}
          </div>

          <div className="glass rounded-2xl p-4 mb-4">
            <h3 className="font-bold mb-3">Applications by stage</h3>
            <div className="flex flex-wrap gap-2">
              {stages.map(([id, label]) => (
                <span key={id} className="stat-chip">
                  {label}: <b className="font-mono-num">{stats.by_stage?.[id] ?? 0}</b>
                </span>
              ))}
            </div>
            <p className="text-dim text-xs mt-3">
              Last job fetch: {stats.last_job_fetch ? new Date(stats.last_job_fetch).toLocaleString() : 'never yet'} ·{' '}
              {stats.scores} scored matches stored.
            </p>
          </div>

          <div className="glass rounded-2xl p-4 mb-4">
            <h3 className="font-bold mb-3">Users ({users.length})</h3>
            {users.length === 0 && <p className="text-dim text-sm">No users returned.</p>}
            {users.map((u) => (
              <div key={u.id} className="flex flex-wrap items-center gap-2 py-2 border-b border-[var(--border)] last:border-0 text-sm">
                <span className="font-semibold">{u.full_name ?? '—'}</span>
                <span className="text-dim">{u.email}</span>
                <span className="stat-chip">{u.plan}</span>
                {u.is_admin && <span className="admin-badge">Admin</span>}
                <span className="text-dim text-xs ml-auto">joined {new Date(u.created_at).toLocaleDateString()}</span>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="glass rounded-2xl p-4">
        <h3 className="font-bold mb-2">Security — MFA for admin</h3>
        {mfaEnrolled === true && (
          <p className="text-sm">Authenticator enrolled and verified. Admin reads require this MFA session.</p>
        )}
        {mfaEnrolled === false && (
          <>
            <p className="text-sm text-dim mb-3">
              No authenticator enrolled yet. Admin stats stay locked until MFA is on — that is the rule, not a bug.
            </p>
            {!qrCode && (
              <button className="btn-primary text-sm" disabled={mfaBusy} onClick={startEnroll}>
                {mfaBusy ? 'Starting…' : 'Enroll authenticator app'}
              </button>
            )}
            {qrCode && (
              <div className="mt-3">
                <div className="mfa-qr" dangerouslySetInnerHTML={{ __html: qrCode }} />
                <div className="flex gap-2 mt-3">
                  <input
                    className="input !w-40 font-mono"
                    placeholder="6-digit code"
                    value={verifyCode}
                    inputMode="numeric"
                    onChange={(e) => setVerifyCode(e.target.value)}
                  />
                  <button className="btn-primary text-sm" disabled={mfaBusy || verifyCode.trim().length < 6} onClick={verifyEnroll}>
                    Verify &amp; enable
                  </button>
                </div>
              </div>
            )}
          </>
        )}
        {mfaMsg && <p className="text-sm mt-3">{mfaMsg}</p>}
      </div>
    </div>
  );
}
