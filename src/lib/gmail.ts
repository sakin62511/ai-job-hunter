// Gmail sync client helpers.
// The sync itself runs in the Edge Function `gmail-sync` (server-side,
// owner-only enforced there AND by RLS). This file only handles the UI
// states: connect via Google OAuth, call the function, show last-checked.
//
// Setup note (README): Google OAuth needs a Google Cloud OAuth client with
// the gmail.readonly scope, wired as a Supabase Auth provider. Until that
// is configured, the toggle stays disabled with the reason shown — the same
// honest state as v7.

import { supabase, callFunction } from './supabase';
import type { GmailSyncState } from './types';

export async function getGmailSyncState(userId: string): Promise<GmailSyncState | null> {
  const { data, error } = await supabase.from('gmail_sync').select('*').eq('user_id', userId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return {
    enabled: data.enabled,
    last_checked_at: data.last_checked_at,
    last_status: data.last_status,
    last_result: data.last_result,
  };
}

export async function setGmailSyncEnabled(userId: string, enabled: boolean): Promise<void> {
  const { error } = await supabase.from('gmail_sync').upsert({ user_id: userId, enabled }, { onConflict: 'user_id' });
  if (error) throw new Error(error.message);
}

/** Trigger a sync. The provider token comes from the current Google session. */
export async function runGmailSync(): Promise<{ checked: number; moved: number; note: string }> {
  const { data: sessionData } = await supabase.auth.getSession();
  const providerToken = (sessionData.session as unknown as { provider_token?: string } | null)?.provider_token;
  if (!providerToken) {
    throw new Error(
      'No Google session token found. Sign in with Google (not email/password) to enable Gmail sync, or reconnect Google in Settings.'
    );
  }
  return callFunction<{ checked: number; moved: number; note: string }>('gmail-sync', { provider_token: providerToken });
}

/** Start Google OAuth sign-in (used for the Gmail-sync connection). */
export async function signInWithGoogle(): Promise<void> {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { scopes: 'https://www.googleapis.com/auth/gmail.readonly', redirectTo: window.location.origin },
  });
  if (error) throw new Error(error.message);
}
