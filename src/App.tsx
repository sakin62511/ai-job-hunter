// App shell: auth gate → profile bootstrap → guided first-run → tabs.
// The workspace owner is the first profile ever created (server-side,
// RPC ensure_profile). Trial: 30-day free month from sign-up, then the
// free plan (tracker, 5 tailored/month, ATS score) — enforced in Postgres.

import { useCallback, useEffect, useState } from 'react';
import { supabase, isConfigured } from './lib/supabase';
import type { MasterCv, Profile } from './lib/types';
import AuthPanel from './components/AuthPanel';
import Onboarding from './components/Onboarding';
import Dashboard from './components/Dashboard';
import Tracker from './components/Tracker';
import CVBuilder from './components/CVBuilder';
import Pricing from './components/Pricing';
import Settings from './components/Settings';
import ReferralPanel from './components/ReferralPanel';
import AdminPanel from './components/AdminPanel';
import VoiceButton from './components/VoiceButton';
import type { VoiceIntent } from './lib/voice';

type Tab = 'dashboard' | 'tracker' | 'cv' | 'pricing' | 'settings' | 'admin';

const TABS: { id: Tab; label: string }[] = [
  { id: 'dashboard', label: 'Matches' },
  { id: 'tracker', label: 'Tracker' },
  { id: 'cv', label: 'CV Builder' },
  { id: 'pricing', label: 'Pricing' },
  { id: 'settings', label: 'Settings' },
];
// The Admin tab is appended only for the admin profile — cosmetic only;
// the panel's data is gated server-side (is_admin + MFA), never by this tab.

export default function App() {
  const [userId, setUserId] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [cv, setCv] = useState<MasterCv | null>(null);
  const [tab, setTab] = useState<Tab>('dashboard');
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [referralJobId, setReferralJobId] = useState<string | null>(null);
  const [trackerKey, setTrackerKey] = useState(0);
  const [voiceSignal, setVoiceSignal] = useState<{ kind: 'refresh' | 'tailor-best'; nonce: number } | null>(null);
  const [voiceLang, setVoiceLang] = useState(() => localStorage.getItem('ajh-voice-lang') ?? 'auto');
  // Premium LIGHT interface first (dark mode is the option, not the
  // default). Stored choice wins; a fresh visitor gets light.
  const [light, setLight] = useState(() => localStorage.getItem('ajh-theme') !== 'dark');

  useEffect(() => {
    document.body.classList.toggle('light', light);
    localStorage.setItem('ajh-theme', light ? 'light' : 'dark');
  }, [light]);

  useEffect(() => {
    localStorage.setItem('ajh-voice-lang', voiceLang);
  }, [voiceLang]);

  const bootstrap = useCallback(async () => {
    setLoading(true);
    setAuthError(null);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const user = sessionData.session?.user;
      if (!user) {
        setUserId(null);
        setProfile(null);
        setCv(null);
        return;
      }
      setUserId(user.id);
      // Server-side bootstrap: creates the profile row; first-ever user
      // becomes the workspace owner; trial starts at sign-up.
      const { data: prof, error: pErr } = await supabase.rpc('ensure_profile', {
        p_email: user.email ?? '',
        p_full_name: (user.user_metadata?.full_name as string | undefined) ?? '',
      });
      if (pErr) throw new Error(pErr.message);
      if (!prof) throw new Error('Profile could not be loaded. Try signing in again.');
      setProfile(prof as Profile);

      const { data: cvData } = await supabase.from('master_cvs').select('*').eq('user_id', user.id).maybeSingle();
      setCv((cvData as MasterCv | null) ?? null);
    } catch (e) {
      setAuthError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    bootstrap();
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user) bootstrap();
      else {
        setUserId(null);
        setProfile(null);
        setCv(null);
        setLoading(false);
      }
    });
    return () => listener.subscription.unsubscribe();
  }, [bootstrap]);

  async function handleSignOut() {
    await supabase.auth.signOut();
    setUserId(null);
    setProfile(null);
    setCv(null);
  }

  async function readTopAloud(): Promise<string> {
    if (!userId) return 'Sign in first.';
    const { data } = await supabase
      .from('job_scores')
      .select('score, job:jobs(title,company)')
      .eq('user_id', userId)
      .eq('dismissed', false)
      .order('score', { ascending: false })
      .limit(3);
    const rows = (data ?? []) as unknown as { score: number; job: { title: string; company: string } | null }[];
    if (rows.length === 0) return 'No scored matches yet. Press refresh jobs first.';
    return rows.map((r, i) => `${i + 1}. ${r.job?.title} at ${r.job?.company}, score ${r.score} out of 100.`).join(' ');
  }

  function handleVoiceIntent(intent: VoiceIntent) {
    if (intent.type === 'find-jobs') {
      setTab('dashboard');
      setVoiceSignal({ kind: 'refresh', nonce: Date.now() });
    } else if (intent.type === 'tailor-best') {
      setTab('dashboard');
      setVoiceSignal({ kind: 'tailor-best', nonce: Date.now() });
    } else if (intent.type === 'filter-strong') {
      setTab('dashboard');
    } else if (intent.type === 'gmail-check') {
      setTab('settings');
    } else if (intent.type === 'referral') {
      setTab('dashboard');
    } else if (intent.type === 'open') {
      const map: Record<string, Tab> = {
        dashboard: 'dashboard',
        tracker: 'tracker',
        profile: 'cv',
        cv: 'cv',
        pricing: 'pricing',
        settings: 'settings',
        review: 'tracker',
      };
      setTab(map[intent.section] ?? 'dashboard');
    }
  }

  if (!isConfigured) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="glass rounded-2xl p-6 max-w-lg">
          <h1 className="text-xl font-bold">AI Job Hunter — not configured yet</h1>
          <p className="text-dim text-sm mt-2">
            This build needs a Supabase project. Copy <code>.env.example</code> to <code>.env</code> and set{' '}
            <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code>, then run the SQL in{' '}
            <code>supabase/schema.sql</code> in the Supabase SQL editor. Full steps are in README.md.
          </p>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p className="text-dim">Loading AI Job Hunter…</p>
      </div>
    );
  }

  if (!userId || !profile) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="w-full">
          {authError && <p className="text-sm text-center mb-4" style={{ color: 'var(--red)' }}>{authError}</p>}
          <AuthPanel onAuthed={bootstrap} />
          <p className="text-center text-dim text-xs mt-4">
            Job matches with proof — never invented, never auto-sent. First month free, no card required.
          </p>
        </div>
      </div>
    );
  }

  const trialEnds = profile.trial_ends_at ? new Date(profile.trial_ends_at) : null;
  const trialExpired = trialEnds ? trialEnds.getTime() <= Date.now() : false;
  const tabs = profile.is_admin ? [...TABS, { id: 'admin' as Tab, label: 'Admin' }] : TABS;

  return (
    <div className="min-h-screen">
      <header className="sticky top-3 z-30 px-4">
        <div className="glass-nav rounded-2xl max-w-6xl mx-auto px-4 py-3 flex items-center gap-3">
          <span className="brand-mark">AI<em>·</em></span>
          <span className="font-display font-bold text-lg tracking-tight">AI Job Hunter</span>
          <span className="text-dim text-xs hidden sm:inline">Job matches with proof</span>
          <span className="ml-auto" />
          {profile.is_admin && <span className="admin-badge hidden sm:inline">Admin · Sakin</span>}
          <button className="btn-ghost !py-1.5 !px-3 text-sm" onClick={() => setLight((v) => !v)}>
            {light ? 'Dark' : 'Light'}
          </button>
          <span className="text-dim text-xs hidden md:inline">{profile.email}</span>
        </div>
        <nav className="max-w-6xl mx-auto pt-3 flex flex-wrap gap-2">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 rounded-full text-sm font-semibold border ${tab === t.id ? 'tab-active border' : 'border-transparent text-dim'}`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-6">
        {trialExpired && (
          <p className="text-sm bg-amber-500/10 border border-amber-400/40 rounded-xl p-3 mb-4">
            Your free month ended {trialEnds!.toLocaleDateString()}. You are on the free plan now — tracker, 5
            tailored applications a month, ATS score. Upgrade in Pricing when billing is live.
          </p>
        )}

        {!profile.onboarding_done ? (
          <Onboarding
            userId={userId}
            profile={profile}
            onDone={() => {
              setProfile((p) => (p ? { ...p, onboarding_done: true } : p));
              setTab('dashboard');
            }}
            onOpenBuilder={() => {
              setProfile((p) => (p ? { ...p, onboarding_done: true } : p));
              setTab('cv');
            }}
          />
        ) : (
          <>
            {tab === 'dashboard' && (
              <Dashboard
                userId={userId}
                profile={profile}
                cv={cv}
                onTailored={() => setTrackerKey((k) => k + 1)}
                onOpenReferral={(jobId) => setReferralJobId(jobId)}
                voiceSignal={voiceSignal}
              />
            )}
            {tab === 'tracker' && <Tracker userId={userId} profile={profile} cv={cv} refreshKey={trackerKey} />}
            {tab === 'cv' && <CVBuilder userId={userId} profile={profile} cv={cv} onSaved={setCv} />}
            {tab === 'pricing' && <Pricing profile={profile} />}
            {tab === 'settings' && <Settings userId={userId} profile={profile} onSignOut={handleSignOut} />}
            {tab === 'admin' && profile.is_admin && <AdminPanel profile={profile} />}
          </>
        )}
      </main>

      <ReferralPanel jobId={referralJobId} userName={profile.full_name ?? ''} onClose={() => setReferralJobId(null)} />
      <VoiceButton lang={voiceLang} onLangChange={setVoiceLang} onIntent={handleVoiceIntent} onReadTop={readTopAloud} />

      <footer className="max-w-6xl mx-auto px-4 pb-8 text-center text-dim text-xs">
        A resume that never invents · Review before send · Career-page applying only — never LinkedIn Easy Apply.
        Jobs via Remotive (linked back, as their terms require).
      </footer>
    </div>
  );
}
