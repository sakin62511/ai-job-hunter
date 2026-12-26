// Edge Function: gmail-sync
// Owner-only, read-only Gmail sync for the tracker. Detects replies to the
// user's applications and moves stages FORWARD only (applied -> screening,
// screening -> interview on an interview keyword). Never moves backwards,
// never sends mail, never stores the Google token.
// The caller passes its Google provider token (from the Supabase Auth
// session after a Google sign-in with the gmail.readonly scope).
// Deploy: supabase functions deploy gmail-sync

import { createClient } from 'npm:@supabase/supabase-js@2';

// CORS: the browser calls this directly (supabase.functions.invoke), so
// every response carries Access-Control-Allow-Origin and the preflight
// OPTIONS request is answered — without it the browser blocks the call
// with a CORS error even though the function itself works.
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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    // 1) Authenticate the caller and enforce owner-only (server-side).
    const authHeader = req.headers.get('Authorization') ?? '';
    const token = authHeader.replace('Bearer ', '');
    const { data: userData, error: userErr } = await supabase.auth.getUser(token);
    if (userErr || !userData.user) {
      return json({ error: 'Not signed in.' }, 401);
    }
    const userId = userData.user.id;
    const { data: profile } = await supabase.from('profiles').select('is_owner').eq('id', userId).single();
    if (!profile?.is_owner) {
      return json({ error: 'Gmail sync is available to the workspace owner only.' }, 403);
    }

    const body = await req.json().catch(() => ({}));
    const providerToken = body?.provider_token as string | undefined;
    if (!providerToken) {
      return json(
        { error: 'No Google session token. Sign in with Google (gmail.readonly scope) to enable Gmail sync.' },
        400
      );
    }

    // 2) Load the owner's live applications (applied / screening only).
    const { data: apps } = await supabase
      .from('applications')
      .select('id, stage, job:jobs(title, company)')
      .eq('user_id', userId)
      .in('stage', ['applied', 'screening']);
    const live = (apps ?? []) as { id: string; stage: string; job: { title: string; company: string } | null }[];

    // 3) Scan recent inbox mail.
    const listRes = await fetch(
      'https://gmail.googleapis.com/gmail/v1/users/me/messages?q=newer_than%3A30d%20in%3Ainbox&maxResults=50',
      { headers: { Authorization: `Bearer ${providerToken}` } }
    );
    if (!listRes.ok) {
      const msg = listRes.status === 401
        ? 'Google token expired or missing the gmail.readonly scope — reconnect Google in Settings.'
        : `Gmail API error ${listRes.status}`;
      throw new Error(msg);
    }
    const listData = await listRes.json();
    const messages = (listData.messages ?? []) as { id: string }[];

    let moved = 0;
    const notes: string[] = [];
    for (const m of messages) {
      const getRes = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`,
        { headers: { Authorization: `Bearer ${providerToken}` } }
      );
      if (!getRes.ok) continue;
      const msg = await getRes.json();
      const headers = (msg.payload?.headers ?? []) as { name: string; value: string }[];
      const from = headers.find((h) => h.name.toLowerCase() === 'from')?.value ?? '';
      const subject = headers.find((h) => h.name.toLowerCase() === 'subject')?.value ?? '';
      const hay = `${from} ${subject}`.toLowerCase();

      for (const app of live) {
        const company = (app.job?.company ?? '').toLowerCase();
        if (!company || company.length < 3) continue;
        const slug = company.replace(/[^a-z0-9]+/g, '');
        if (!hay.includes(company) && !hay.includes(slug)) continue;

        // A reply from the employer: applied -> screening.
        if (app.stage === 'applied') {
          await supabase.from('applications').update({ stage: 'screening' }).eq('id', app.id);
          moved++;
          notes.push(`Reply from ${app.job?.company} — moved "${app.job?.title}" to Screening.`);
          app.stage = 'screening';
        } else if (app.stage === 'screening' && /interview|schedule a call|meet the team/i.test(subject)) {
          await supabase.from('applications').update({ stage: 'interview' }).eq('id', app.id);
          moved++;
          notes.push(`Interview mention from ${app.job?.company} — moved "${app.job?.title}" to Interview.`);
          app.stage = 'interview';
        }
      }
    }

    const result = { checked: messages.length, moved, note: notes.join(' ') || 'No employer replies found in the last 30 days.' };
    await supabase.from('gmail_sync').upsert({
      user_id: userId,
      last_checked_at: new Date().toISOString(),
      last_status: `Checked ${messages.length} message(s), ${moved} stage update(s).`,
      last_result: result,
    });

    return json(result);
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
