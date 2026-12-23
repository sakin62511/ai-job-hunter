// Edge Function: reset-password
// Password reset via recovery code — there is NO email sender in this app,
// so the recovery code (shown once at sign-up) is the only way back.
// Verifies the SHA-256 hash against public.recovery_codes (one-time use),
// then updates the password via the Admin API and clears the lockout.
// Deploy: supabase functions deploy reset-password

import { createClient } from 'npm:@supabase/supabase-js@2';

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (req) => {
  try {
    const { email, recovery_code, new_password } = await req.json();
    if (!email || !recovery_code || !new_password) {
      return new Response(JSON.stringify({ error: 'Email, recovery code and new password are all required.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (String(new_password).length < 8) {
      return new Response(JSON.stringify({ error: 'New password must be at least 8 characters.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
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
      return new Response(JSON.stringify({ error: 'No account with that email.' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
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
      return new Response(JSON.stringify({ error: 'That recovery code is not valid (or was already used).' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    await admin.from('recovery_codes').update({ used: true }).eq('id', match.id);
    const { error: updErr } = await admin.auth.admin.updateUserById(userId, { password: String(new_password) });
    if (updErr) throw updErr;
    await admin.from('auth_attempts').delete().eq('email', String(email).toLowerCase());

    return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } });
  } catch (e) {
    return new Response(JSON.stringify({ error: (e as Error).message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});
