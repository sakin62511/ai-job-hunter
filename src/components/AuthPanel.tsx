// Auth: email/password sign-in with 5-failed-attempts / 15-minute lockout
// (visible unlock time + countdown) and recovery-code reset — there is no
// email sender in this app, so the recovery code is the ONLY way back.
// The code is shown ONCE at sign-up behind an explicit "I saved this code"
// gate, and stored only as a SHA-256 hash (RPC store_recovery_code).

import { useEffect, useState } from 'react';
import { supabase, callFunction } from '../lib/supabase';

interface Lockout {
  locked: boolean;
  locked_until: string | null;
  failed_count: number;
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function makeRecoveryCode(): string {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const arr = new Uint8Array(12);
  crypto.getRandomValues(arr);
  const raw = [...arr].map((b) => chars[b % chars.length]).join('');
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

// Editorial split shell: dark ink brand panel beside the form. The
// sign-in screen is the first thing every new user sees — it has to sell
// trust, not just hold inputs. Mobile stacks with a compact brand header.
//
// MODULE LEVEL on purpose (P1-6, 28 Dec user test): this used to be
// defined INSIDE AuthPanel, so every keystroke created a NEW component
// type and React unmounted + remounted the whole form — the input lost
// focus after the first character and typing truncated to one char.
// A component defined inside another component is a new type on every
// render; never do it for anything that holds an input.
function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-split">
      <div className="auth-brand">
        <div>
          <p className="eyebrow">AI Job Hunter</p>
          <h1 className="display-hero mt-5">
            The job that fits.
            <br />
            <em style={{ color: '#2dd4bf' }}>With proof.</em>
          </h1>
          <p className="mt-4 text-[15px] leading-relaxed" style={{ color: '#d8d5cc' }}>
            Real remote jobs, scored against your CV every day.
          </p>
        </div>
        <div className="auth-brand-proof">
          <p>
            ✓ <b>Scores with reasons</b> — never a bare percentage.
          </p>
          <p>
            ✓ <b>Resumes from your real experience</b> — nothing invented.
          </p>
          <p>
            ✓ <b>Review before anything is sent.</b> Career-page applying only.
          </p>
        </div>
        <p className="text-xs" style={{ color: '#8f8c82' }}>
          First month free · No card required · Jobs via Remotive
        </p>
      </div>
      <div className="flex items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-md">{children}</div>
      </div>
    </div>
  );
}

export default function AuthPanel({ onAuthed, authError }: { onAuthed: () => void; authError?: string | null }) {
  const [mode, setMode] = useState<'signin' | 'signup' | 'forgot'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savedCode, setSavedCode] = useState(false);
  const [pendingCode, setPendingCode] = useState<string | null>(null);
  const [lockout, setLockout] = useState<Lockout | null>(null);
  const [countdown, setCountdown] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!lockout?.locked || !lockout.locked_until) return;
    const tick = () => {
      const ms = new Date(lockout.locked_until!).getTime() - Date.now();
      if (ms <= 0) {
        setLockout(null);
        return;
      }
      const m = Math.floor(ms / 60000);
      const s = Math.floor((ms % 60000) / 1000);
      setCountdown(`${m}:${String(s).padStart(2, '0')}`);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [lockout]);

  async function checkLockout(e: string): Promise<boolean> {
    const { data, error } = await supabase.rpc('check_lockout', { p_email: e });
    if (error) return false; // fail open only for the check; sign-in itself is still gated server-side by Supabase
    const lo = data as Lockout | null;
    // Live check_lockout returns NULL when the email has no row in
    // auth_attempts (any brand-new user, or a row deleted by a password
    // reset) — no row means no lockout, not a crash.
    if (!lo) return false;
    if (lo.locked) setLockout(lo);
    return lo.locked;
  }

  async function handleSignIn() {
    setError(null);
    setBusy(true);
    try {
      if (await checkLockout(email)) return;
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) {
        // Only a wrong password counts toward the 5-attempt lockout. Other
        // failures — "Email not confirmed", rate limits, network errors —
        // must not lock the account: an unconfirmed user retrying sign-in
        // used to burn all 5 attempts and arrive locked after confirming.
        if (/invalid login credentials/i.test(error.message)) {
          await supabase.rpc('record_failed_attempt', { p_email: email });
        }
        const { data } = await supabase.rpc('check_lockout', { p_email: email });
        const lo = data as Lockout | null;
        // Same null case as checkLockout: no auth_attempts row (e.g. the
        // record_failed_attempt call failed, or the row was just deleted).
        // Never crash on it — show the plain sign-in failure instead.
        if (!lo) {
          setError('Sign-in failed. Check your email and password and try again.');
        } else if (lo.locked) {
          setLockout(lo);
          setError(`Too many failed attempts. Account locked until ${new Date(lo.locked_until!).toLocaleTimeString()} — try again then.`);
        } else if (/confirm/i.test(error.message)) {
          setError('Your email is not confirmed yet — check your inbox for the confirmation link, click it, then sign in.');
        } else {
          setError(`Sign-in failed. ${5 - lo.failed_count} attempt(s) left before a 15-minute lockout.`);
        }
        return;
      }
      await supabase.rpc('reset_failed_attempts', { p_email: email });
      onAuthed();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSignUp() {
    setError(null);
    setBusy(true);
    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { full_name: fullName },
          // Without this, the confirmation link redirects to the Supabase
          // project's Site URL — which was localhost:3000, so a new user
          // clicking the mail landed nowhere usable. Send them back here.
          emailRedirectTo: window.location.origin,
        },
      });
      if (error) throw error;
      const userId = data.user?.id;
      if (!userId) throw new Error('Sign-up did not return a user. Check your Supabase Auth settings (email confirmations).');
      // Recovery code: generated + shown ONCE, stored only as a hash.
      const code = makeRecoveryCode();
      const hash = await sha256Hex(code);
      const { error: rpcErr } = await supabase.rpc('store_recovery_code', { p_user_id: userId, p_code_hash: hash });
      if (rpcErr) {
        if (/already exists/i.test(rpcErr.message)) {
          throw new Error('This account already has a recovery code from its first sign-up — use that code, not a new one.');
        }
        throw new Error(`Account created, but the recovery code could not be stored: ${rpcErr.message}`);
      }
      setPendingCode(code);
      setSavedCode(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleForgot() {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await callFunction('reset-password', { email, recovery_code: recoveryCode, new_password: newPassword });
      setError(null);
      setMode('signin');
      setPassword('');
      setNotice('Password reset. Sign in with your new password.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // After sign-up: verify there is actually a session before entering the
  // app. The old code called onAuthed blindly, so when Supabase had email
  // confirmation ON (sign-up returns a user but NO session) the app just
  // dropped the user back at the sign-in screen with no explanation.
  const [continueError, setContinueError] = useState<string | null>(null);

  async function handleContinueAfterSignup() {
    setContinueError(null);
    setBusy(true);
    try {
      const { data } = await supabase.auth.getSession();
      if (data.session) {
        onAuthed();
        return;
      }
      // No session yet — try signing in with the credentials just created.
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) {
        setContinueError(
          'Your account was created, but there is no active session yet. ' +
            (error.message.toLowerCase().includes('confirm')
              ? 'Confirm your email first (check your inbox for the confirmation link), then sign in.'
              : `Sign-in failed: ${error.message} — use the Sign in tab with the password you just chose.`)
        );
        return;
      }
      onAuthed();
    } finally {
      setBusy(false);
    }
  }

  // Recovery-code gate: shown once after sign-up. No way past it without
  // ticking "I saved this code" — there is no email reset.
  if (pendingCode) {
    return (
      <AuthShell>
        <div className="glass rounded-[20px] p-7">
          <h2 className="font-display text-[28px] mb-2">Save your recovery code — now</h2>
          <p className="text-dim text-sm mb-4">
            This app has <b>no email password reset</b>. This code is the <b>only</b> way back into your account.
            It will never be shown again. Write it down or store it in a password manager.
          </p>
          <div className="bg-black/30 rounded-xl p-4 text-center font-mono text-2xl tracking-widest select-all" style={{ color: '#5eead4' }}>
            {pendingCode}
          </div>
          <label className="flex items-start gap-2 mt-4 text-sm cursor-pointer">
            <input type="checkbox" checked={savedCode} onChange={(e) => setSavedCode(e.target.checked)} className="mt-1" />
            <span>I saved this code — no email reset, without it I cannot get back in.</span>
          </label>
          {continueError && <p className="text-sm mt-3" style={{ color: 'var(--red)' }}>{continueError}</p>}
          <button className="btn-primary w-full mt-4" disabled={!savedCode || busy} onClick={handleContinueAfterSignup}>
            {busy ? 'Checking session…' : 'Continue to the app'}
          </button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      {authError && <p className="text-sm text-center mb-4" style={{ color: 'var(--red)' }}>{authError}</p>}
      <div className="glass rounded-[20px] p-7">
        <h1 className="font-display text-[28px]">
          {mode === 'signin' ? 'Welcome back' : mode === 'signup' ? 'Create your account' : 'Reset your password'}
        </h1>
        <p className="text-dim text-sm mt-1 mb-5">
          Job matches with proof — never invented, never auto-sent. First month free, no card required.
        </p>

      <div className="flex flex-wrap gap-2 mb-5">
        {(['signin', 'signup', 'forgot'] as const).map((m) => (
          <button
            key={m}
            onClick={() => {
              setMode(m);
              setError(null);
              setNotice(null);
            }}
            className={`px-3 py-1.5 rounded-lg text-sm font-semibold border whitespace-nowrap ${mode === m ? 'tab-active border' : 'border-transparent text-dim'}`}
          >
            {m === 'signin' ? 'Sign in' : m === 'signup' ? 'Create account' : 'Forgot password'}
          </button>
        ))}
      </div>

      {lockout?.locked && (
        <div className="rounded-xl bg-red-500/20 border border-red-400/40 p-3 text-sm mb-4">
          Account locked after 5 failed attempts. Try again at{' '}
          {new Date(lockout.locked_until!).toLocaleTimeString()} ({countdown} left).
        </div>
      )}

      {mode === 'signup' && (
        <input className="input mb-3" placeholder="Your name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
      )}
      <input className="input mb-3" type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
      {mode !== 'forgot' && (
        <>
          <input className="input mb-3" type="password" placeholder="Password (min 8 characters)" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} />
          {/* Live count (P1-6): the 28 Dec test saw "Create account"
              enable at 7 chars — the button logic was correct (< 8
              disabled), but nothing showed the count, so the state was
              unverifiable. The count makes the rule visible. */}
          {mode === 'signup' && password.length > 0 && (
            <p className="text-dim text-xs -mt-2 mb-3">
              {password.length}/8 characters minimum{password.length >= 8 ? ' ✓' : ''}
            </p>
          )}
        </>
      )}
      {mode === 'forgot' && (
        <>
          <input className="input mb-3 font-mono" placeholder="Recovery code (XXXX-XXXX-XXXX)" value={recoveryCode} onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())} />
          <input className="input mb-3" type="password" placeholder="New password (min 8 characters)" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" />
          {newPassword.length > 0 && (
            <p className="text-dim text-xs -mt-2 mb-3">
              {newPassword.length}/8 characters minimum{newPassword.length >= 8 ? ' ✓' : ''}
            </p>
          )}
          <p className="text-dim text-xs mb-3">The recovery code was shown once when you signed up. There is no email reset.</p>
        </>
      )}

      {error && <p className="text-sm mb-3 break-words" style={{ color: 'var(--red)' }}>{error}</p>}
      {notice && <p className="text-sm mb-3 rounded-xl p-3 break-words" style={{ background: 'var(--tint)', border: '1px solid var(--border)' }}>{notice}</p>}

      <button
        className="btn-primary w-full"
        disabled={busy || (lockout?.locked ?? false) || !email || (mode !== 'forgot' && password.length < 8) || (mode === 'forgot' && (!recoveryCode || newPassword.length < 8))}
        onClick={mode === 'signin' ? handleSignIn : mode === 'signup' ? handleSignUp : handleForgot}
      >
        {busy ? 'Working…' : mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Reset password'}
      </button>

      <p className="text-dim text-xs mt-4">
        5 failed sign-in attempts lock the account for 15 minutes. Your data is scoped to your account only —
        signing out shows only the sign-in screen.
      </p>
      </div>
    </AuthShell>
  );
}
