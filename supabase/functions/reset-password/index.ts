// Edge Function: reset-password
// Password reset via recovery code — there is NO email sender in this app,
// so the recovery code (shown once at sign-up) is the only way back.
// Verifies the SHA-256 hash against public.recovery_codes (one-time use),
// then updates the password via the Admin API and clears the lockout.
// CORS: the browser calls this directly (supabase.functions.invoke), so
// every response carries Access-Control-Allow-Origin and the preflight
// OPTIONS request is answered — without it the browser blocks the call
// with a CORS error even though the function itself works.
// Deploy: supabase functions deploy reset-password

import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  try {
    const { email, recovery_code, new_password } = await req.json();
    if (!email || !recovery_code || !new_password) {
      return json({ error: 'Email, recovery code and new password are all required.' }, 400);
    }
    if (String(new_password).length < 8) {
      return json({ error: 'New password must be at least 8 characters.' }, 400);
    }

    const admin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    // Find the user by email.
    let userId: string | null = null;
    try {
      // @ts-ignore - getUserByEmail exists in recent supabase-js versions.
      const { data } = await admin.auth.admin.getUserByEmail(String(email));
      userId = data?.user?.id ?? null;
    } catch {
      // Fallback: scan users (small user base).
      const { data } = await admin.auth.admin.listUsers({ perPage: 1000 });
      userId = (data?.users ?? []).find((u) => u.email?.toLowerCase() === String(email).toLowerCase())?.id ?? null;
    }
    if (!userId) {
      return json({ error: 'No account with that email.' }, 404);
    }

    // Verify the recovery code (one-time use).
    const hash = await sha256Hex(String(recovery_code).trim());
    const { data: codes } = await admin
      .from('recovery_codes')
      .select('id, code_hash')
      .eq('user_id', userId)
      .eq('used', false);
    const match = (codes ?? []).find((c) => c.code_hash === hash);
    if (!match) {
      return json({ error: 'That recovery code is not valid (or was already used).' }, 403);
    }

    // Update the password FIRST, then burn the code: the old order marked
    // the code used before the password update, so if the update failed
    // the user lost their only recovery code (there is no email reset)
    // with the password unchanged. Burning it after a successful update
    // keeps the code valid for a retry when the update itself fails.
    const { error: updErr } = await admin.auth.admin.updateUserById(userId, { password: String(new_password) });
    if (updErr) throw updErr;
    await admin.from('recovery_codes').update({ used: true }).eq('id', match.id);
    await admin.from('auth_attempts').delete().eq('email', String(email).toLowerCase());

    return json({ ok: true });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
