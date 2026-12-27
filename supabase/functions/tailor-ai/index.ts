// Edge Function: tailor-ai (OPTIONAL enhancement)
// Polishes the deterministic tailoring with Gemini (free tier) — same
// never-invent rules, enforced again on the way out: every bullet the
// model returns is checked against the master CV, and anything it cannot
// prove is dropped and reported as a flagged claim instead of shipped.
// If GEMINI_API_KEY is not set as an Edge Function secret, this returns
// 501 and the app uses its built-in deterministic engine (which needs no
// key at all). Never required, never paid.
// Deploy: supabase functions deploy tailor-ai
// Secret: supabase secrets set GEMINI_API_KEY=...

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

const MODEL = 'gemini-2.5-flash';

function wordOverlap(a: string, b: string): number {
  const aw = new Set(a.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2));
  const bw = new Set(b.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2));
  if (aw.size === 0) return 0;
  let hits = 0;
  aw.forEach((w) => {
    if (bw.has(w)) hits++;
  });
  return hits / aw.size;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  const apiKey = Deno.env.get('GEMINI_API_KEY');
  if (!apiKey) {
    return json(
      { error: 'AI tailoring is not configured (no GEMINI_API_KEY). The built-in deterministic engine is used instead.' },
      501
    );
  }

  try {
    const { job, cvText } = await req.json();
    if (!job || !cvText) {
      return json({ error: 'job and cvText are required.' }, 400);
    }

    const prompt = [
      'You tailor a resume to a job posting. RULES (non-negotiable):',
      '1. Use ONLY facts present in the master CV below. Never invent a skill, employer, number, or achievement.',
      '2. Reorder and rephrase CV bullets to match the posting. Do not add anything new.',
      '3. List every posting requirement the CV cannot prove as flagged_claims.',
      'Return JSON only: {"bullets": string[], "cover_letter": string, "flagged_claims": string[]}.',
      '',
      `JOB: ${job.title} at ${job.company}`,
      (job.description ?? '').slice(0, 6000),
      '',
      'MASTER CV:',
      String(cvText).slice(0, 8000),
    ].join('\n');

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
        }),
      }
    );
    if (!res.ok) throw new Error(`Gemini API ${res.status}`);
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
    const parsed = JSON.parse(text) as { bullets?: string[]; cover_letter?: string; flagged_claims?: string[] };

    // Guardrail: drop any bullet the CV cannot prove. The bar is high on
    // purpose — a model bullet that merely shares words with the CV can
    // still invent an employer, a number or an achievement (28 Dec user
    // test: "led development of new payment products"). Two checks:
    // (1) >=65% word overlap with the CV, and (2) every number in the
    // bullet must appear in the CV — a new number is an invented fact.
    const kept: string[] = [];
    const dropped: string[] = [];
    for (const b of parsed.bullets ?? []) {
      const overlap = wordOverlap(b, cvText);
      const numbers = b.match(/\b\d[\d,]*(\.\d+)?\b/g) ?? [];
      const unprovenNumber = numbers.some((n) => !cvText.includes(n) && !cvText.includes(n.replace(/,/g, '')));
      if (overlap >= 0.65 && !unprovenNumber) kept.push(b);
      else dropped.push(`AI draft dropped (not provable from your CV): "${b.slice(0, 120)}"`);
    }

    return json({
      bullets: kept,
      cover_letter: parsed.cover_letter ?? '',
      flagged_claims: [...(parsed.flagged_claims ?? []), ...dropped],
    });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
