// App shell: auth gate → profile bootstrap → guided first-run → tabs.
// The workspace owner is the first profile ever created (server-side,
// RPC ensure_profile). Trial: 30-day free month from sign-up, then the
// free plan (tracker, 5 tailored/month, ATS score) — enforced in Postgres.

import { useCallback, useEffect, useRef, useState } from 'react';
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
import CommandPalette, { type PaletteAction } from './components/CommandPalette';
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
  // Reload persistence (28 Dec reload-state fix): the active tab survives
  // a reload — the old code always came back to Matches, so a reload while
  // a packet was open in the Tracker dropped the user back to the feed.
  const [tab, setTab] = useState<Tab>(() => {
    const saved = localStorage.getItem('ajh-tab');
    return saved === 'dashboard' || saved === 'tracker' || saved === 'cv' || saved === 'pricing' || saved === 'settings' || saved === 'admin'
      ? saved
      : 'dashboard';
  });
  const [loading, setLoading] = useState(true);
  // First-bootstrap guard (28 Dec reload-flash fix): once the first
  // bootstrap has finished, later re-bootstraps (sign-in event, onboarding
  // done) update profile/CV in place and must never flip `loading` back
  // on — flipping it unmounts the Dashboard and loses filters, the open
  // packet and notices.
  const bootedRef = useRef(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [referralJobId, setReferralJobId] = useState<string | null>(null);
  const [trackerKey, setTrackerKey] = useState(0);
  const [voiceSignal, setVoiceSignal] = useState<{ kind: 'refresh' | 'tailor-best'; nonce: number } | null>(null);
  const [voiceLang, setVoiceLang] = useState(() => localStorage.getItem('ajh-voice-lang') ?? 'auto');
  const [paletteOpen, setPaletteOpen] = useState(false);
  // Premium LIGHT interface first (dark mode is the option, not the
  // default). Stored choice wins; a fresh visitor gets light.
  const [light, setLight] = useState(() => localStorage.getItem('ajh-theme') !== 'dark');

  // Cmd/Ctrl+K opens the command palette (keyboard-first navigation).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    document.body.classList.toggle('light', light);
    localStorage.setItem('ajh-theme', light ? 'light' : 'dark');
  }, [light]);

  useEffect(() => {
    localStorage.setItem('ajh-voice-lang', voiceLang);
  }, [voiceLang]);

  useEffect(() => {
    localStorage.setItem('ajh-tab', tab);
  }, [tab]);

  const bootstrap = useCallback(async () => {
    if (!bootedRef.current) setLoading(true);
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
      bootedRef.current = true;
    }
  }, []);

  useEffect(() => {
    bootstrap();
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      // TOKEN_REFRESHED fires on its own ~hourly (supabase-js auto-refresh):
      // the session is still valid, so re-bootstrapping would flash the
      // full-screen "Loading…" and unmount the Dashboard (losing filters,
      // the open packet and notices) for no reason. Only real auth changes
      // re-bootstrap.
      if (event === 'TOKEN_REFRESHED') return;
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
    // Initial boot: render the app shell (header + content area) with a
    // small inline loader — never a bare full-screen "Loading…" page. On
    // reload with a valid session this is the first paint, so a full-screen
    // takeover reads as a flash even when the bootstrap itself is fast.
    // (The TOKEN_REFRESHED early return from 0624ccb stays untouched —
    // this only changes what the initial boot paints.)
    return (
      <div className="min-h-screen">
        <header className="app-header">
          <div className="max-w-6xl mx-auto px-4 h-[60px] flex items-center gap-3">
            <span className="wordmark">
              AI Job Hunter<span style={{ color: 'var(--accent)' }}>.</span>
            </span>
            <span className="text-dim text-xs hidden lg:inline">Job matches with proof</span>
          </div>
        </header>
        <main className="max-w-6xl mx-auto px-4 py-6">
          <p className="text-dim text-sm">Loading your matches…</p>
        </main>
      </div>
    );
  }

  if (!userId || !profile) {
    return <AuthPanel onAuthed={bootstrap} authError={authError} />;
  }

  const trialEnds = profile.trial_ends_at ? new Date(profile.trial_ends_at) : null;
  const trialExpired = trialEnds ? trialEnds.getTime() <= Date.now() : false;
  const tabs = profile.is_admin ? [...TABS, { id: 'admin' as Tab, label: 'Admin' }] : TABS;

  const paletteActions: PaletteAction[] = [
    ...tabs.map((t) => ({ id: `go-${t.id}`, label: `Go to ${t.label}`, hint: 'Navigate', run: () => setTab(t.id) })),
    { id: 'refresh', label: 'Refresh jobs', hint: 'Fetch + re-score', run: () => setVoiceSignal({ kind: 'refresh', nonce: Date.now() }) },
    { id: 'theme', label: light ? 'Switch to dark mode' : 'Switch to light mode', hint: 'Theme', run: () => setLight((v) => !v) },
    { id: 'signout', label: 'Sign out', hint: 'Account', run: () => void handleSignOut() },
  ];

  return (
    <div className="min-h-screen">
      <header className="app-header">
        <div className="max-w-6xl mx-auto px-4 h-[60px] flex items-center gap-3">
          <span className="wordmark">
            AI Job Hunter<span style={{ color: 'var(--accent)' }}>.</span>
          </span>
          <span className="text-dim text-xs hidden lg:inline">Job matches with proof</span>
          <span className="ml-auto" />
          <button
            className="btn-ghost !py-1.5 !px-3 text-sm hidden sm:inline-flex items-center gap-2"
            onClick={() => setPaletteOpen(true)}
            title="Quick actions (Cmd+K)"
          >
            Quick actions <span className="kbd-hint">⌘K</span>
          </button>
          {profile.is_admin && <span className="admin-badge hidden sm:inline">Admin · Sakin</span>}
          <button className="btn-ghost !py-1.5 !px-3 text-sm" onClick={() => setLight((v) => !v)}>
            {light ? '🌙 Dark' : '☀️ Light'}
          </button>
          <span className="text-dim text-xs hidden lg:inline">{profile.email}</span>
        </div>
        <nav className="nav-scroll max-w-6xl mx-auto px-4 flex gap-x-5 overflow-x-auto">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`nav-tab ${tab === t.id ? 'nav-tab-active' : ''}`}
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
              // Re-bootstrap from the DB (P1-7, 28 Dec user test): the old
              // code only flipped onboarding_done in local state, so the
              // profile still had empty target_roles and `cv` stayed null
              // — the dashboard then showed "No CV yet" and "no target
              // roles yet" even though onboarding had saved both.
              void bootstrap();
              setTab('dashboard');
            }}
            onOpenBuilder={() => {
              void bootstrap();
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
            {tab === 'settings' && (
              <Settings
                userId={userId}
                profile={profile}
                cv={cv}
                onProfileChange={(p) => setProfile(p)}
                onSignOut={handleSignOut}
              />
            )}
            {tab === 'admin' && profile.is_admin && <AdminPanel profile={profile} />}
          </>
        )}
      </main>

      <ReferralPanel jobId={referralJobId} userName={profile.full_name ?? ''} onClose={() => setReferralJobId(null)} />
      {paletteOpen && <CommandPalette actions={paletteActions} onClose={() => setPaletteOpen(false)} />}
      <VoiceButton lang={voiceLang} onLangChange={setVoiceLang} onIntent={handleVoiceIntent} onReadTop={readTopAloud} />

      <footer className="max-w-6xl mx-auto px-4 pb-8 text-center text-dim text-xs">
        A resume that never invents · Review before send · Career-page applying only — never LinkedIn Easy Apply.
        Jobs via Remotive (linked back, as their terms require).
      </footer>
    </div>
  );
}
