// Edge Function: fetch-jobs
// Job feeds: Remotive (public API) + Remote OK (public API, second feed
// since 28 Dec 2026 — the Remotive feed alone returns ~10 jobs) + ATS
// public APIs (Greenhouse, Lever, Ashby, Workable) driven by rows in
// public.job_sources.
// Respects each feed's terms: max ~4 requests/day per feed (this
// function skips a re-fetch within 6 hours), links back to the source
// URL (Remotive / Remote OK listing), and never re-submits feed jobs
// to third-party job sites. Remote OK's terms also require the app to
// mention Remote OK as a source — the Dashboard renders a per-source
// attribution line for every card, and job links carry no nofollow.
// Deploy: supabase functions deploy fetch-jobs
// Schedule: .github/workflows/daily-jobs.yml calls this once a day.

import { createClient } from 'npm:@supabase/supabase-js@2';

// CORS: the browser calls this directly (supabase.functions.invoke), so
// every response carries Access-Control-Allow-Origin and the preflight
// OPTIONS request is answered — without it the browser blocks the call
// with a CORS error even though the function itself works.
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}

const REMOTIVE_URL = 'https://remotive.com/api/remote-jobs?limit=100';
const REMOTEOK_URL = 'https://remoteok.com/api';
// Remote OK returns its latest ~100 jobs (all remote by definition) plus
// a legal-notice object as the first array element — fetchRemoteOK skips
// it. Terms (verified live 28 Dec 2026): free, no key; link back with
// follow (no nofollow) and mention Remote OK as a source. One call per
// fetch, same daily cadence as Remotive. Salary figures are Remote OK's
// own numbers, passed through verbatim (some postings quote monthly
// contractor rates — the app shows them as listed, never converted).
const MIN_REFETCH_MS = 6 * 60 * 60 * 1000; // 6h — keeps us under Remotive's ~4/day guidance

interface JobRow {
  source: string;
  external_id: string;
  title: string;
  company: string;
  company_logo_url: string | null;
  location: string | null;
  remote: boolean;
  category: string | null;
  job_type: string | null;
  salary_raw: string | null;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  url: string;
  description: string;
  tags: string[];
  published_at: string | null;
  // Optional here — the fetchers don't set it; the upsert below stamps
  // every row with the fetch time. The DB default only fires on INSERT,
  // so without the stamp MAX(fetched_at) — the dashboard's "Last checked"
  // and the 6h refetch gate — freezes at the last INSERT date.
  fetched_at?: string;
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function parseSalary(raw: string | null): { min: number | null; max: number | null; currency: string | null } {
  if (!raw) return { min: null, max: null, currency: null };
  // Decimal comma ("$35,3k" = $35.3k): a comma followed by 1–2 digits
  // before a "k", a dash or the end is a decimal point, not a thousands
  // separator. (Same rule as the client parser in src/lib/salary.ts.)
  const normalized = raw
    .replace(/(\d),(\d{1,2})(?=\s*k\b|\s*(?:-|–|—)\s*|\s*$)/g, '$1.$2')
    .replace(/,/g, '');
  const nums = (normalized.match(/(\d+(?:\.\d+)?)\s*k?/gi) || [])
    .map((n) => {
      const v = parseFloat(n);
      return /k/i.test(n) ? v * 1000 : v;
    })
    .filter((v) => v >= 1000);
  if (nums.length === 0) return { min: null, max: null, currency: null };
  const currency = /\$|usd/i.test(raw) ? 'USD' : /£|gbp/i.test(raw) ? 'GBP' : /€|eur/i.test(raw) ? 'EUR' : 'USD';
  return { min: Math.min(...nums), max: Math.max(...nums), currency };
}

async function fetchRemotive(): Promise<JobRow[]> {
  const res = await fetch(REMOTIVE_URL, { headers: { 'User-Agent': 'AI-Job-Hunter/1.0' } });
  if (!res.ok) throw new Error(`Remotive API ${res.status}`);
  const data = await res.json();
  return ((data.jobs ?? []) as Record<string, unknown>[]).map((j) => {
    const s = parseSalary((j.salary as string) || null);
    return {
      source: 'remotive',
      external_id: `remotive:${j.id}`,
      title: String(j.title ?? ''),
      company: String(j.company_name ?? ''),
      company_logo_url: (j.company_logo as string) || null,
      location: (j.candidate_required_location as string) || null,
      remote: true,
      category: (j.category as string) || null,
      job_type: (j.job_type as string) || null,
      salary_raw: (j.salary as string) || null,
      salary_min: s.min,
      salary_max: s.max,
      salary_currency: s.currency,
      url: String(j.url ?? ''),
      description: stripHtml(String(j.description ?? '')),
      tags: (j.tags as string[]) || [],
      published_at: j.publication_date ? new Date(String(j.publication_date)).toISOString() : null,
    };
  });
}

async function fetchRemoteOK(): Promise<JobRow[]> {
  const res = await fetch(REMOTEOK_URL, {
    headers: { 'User-Agent': 'AI-Job-Hunter/1.0 (https://ai-job-hunter-1sb.pages.dev)' },
  });
  if (!res.ok) throw new Error(`Remote OK API ${res.status}`);
  const data = await res.json();
  const items = (Array.isArray(data) ? data : []) as Record<string, unknown>[];
  return items
    // First element is the API's legal notice ({ last_updated, legal }),
    // not a job — skip anything without a job id and position.
    .filter((j) => j.id !== undefined && j.position !== undefined)
    .map((j) => {
      const salaryMin = typeof j.salary_min === 'number' ? j.salary_min : null;
      const salaryMax = typeof j.salary_max === 'number' ? j.salary_max : null;
      const published = j.date
        ? new Date(String(j.date)).toISOString()
        : typeof j.epoch === 'number'
          ? new Date(j.epoch * 1000).toISOString()
          : null;
      return {
        source: 'remoteok',
        external_id: `remoteok:${j.id}`,
        title: String(j.position ?? ''),
        company: String(j.company ?? ''),
        company_logo_url: (j.company_logo as string) || (j.logo as string) || null,
        location: (j.location as string) || null,
        remote: true, // every Remote OK posting is remote by definition
        category: null,
        job_type: null,
        salary_raw: null, // numbers below; the client formats them as Listed
        salary_min: salaryMin,
        salary_max: salaryMax,
        salary_currency: salaryMin !== null || salaryMax !== null ? 'USD' : null,
        url: String(j.url ?? ''),
        description: stripHtml(String(j.description ?? '')),
        tags: (j.tags as string[]) || [],
        published_at: published,
      };
    });
}

// Normalise a job URL for cross-source dedupe: lowercase host + path,
// drop trailing slash and query/fragment (tracking params). Two feeds
// can carry the same posting under different listing URLs (Remotive vs
// Remote OK pages), so this catches same-URL dupes only — cross-board
// same-job dupes with different URLs are a known follow-up, not
// silently merged here.
function normalizeJobUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname.toLowerCase()}${u.pathname.replace(/\/+$/, '').toLowerCase()}`;
  } catch {
    return url.trim().toLowerCase().replace(/\/+$/, '');
  }
}

function dedupeJobsByUrl(jobs: JobRow[]): JobRow[] {
  const seen = new Set<string>();
  return jobs.filter((j) => {
    const key = normalizeJobUrl(j.url);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function fetchGreenhouse(board: string): Promise<JobRow[]> {
  const res = await fetch(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs`);
  if (!res.ok) throw new Error(`Greenhouse ${board}: ${res.status}`);
  const data = await res.json();
  return ((data.jobs ?? []) as Record<string, unknown>[]).map((j) => ({
    source: 'greenhouse',
    external_id: `greenhouse:${board}:${j.id}`,
    title: String(j.title ?? ''),
    company: board,
    company_logo_url: null,
    location: ((j.location as { name?: string } | undefined)?.name as string) || null,
    remote: /remote/i.test(String((j.location as { name?: string } | undefined)?.name ?? '')),
    category: null,
    job_type: null,
    salary_raw: null,
    salary_min: null,
    salary_max: null,
    salary_currency: null,
    url: String(j.absolute_url ?? ''),
    description: stripHtml(String(j.content ?? '')),
    tags: [],
    published_at: j.updated_at ? new Date(String(j.updated_at)).toISOString() : null,
  }));
}

async function fetchLever(site: string): Promise<JobRow[]> {
  const res = await fetch(`https://api.lever.co/v0/postings/${encodeURIComponent(site)}?mode=json`);
  if (!res.ok) throw new Error(`Lever ${site}: ${res.status}`);
  const data = await res.json();
  const postings = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
  return postings.map((j) => {
    const cats = (j.categories as Record<string, string> | undefined) ?? {};
    return {
      source: 'lever',
      external_id: `lever:${site}:${j.id}`,
      title: String(j.text ?? ''),
      company: site,
      company_logo_url: null,
      location: cats.location || null,
      remote: /remote/i.test(cats.location ?? '') || /remote/i.test(cats.commitment ?? ''),
      category: cats.team || null,
      job_type: cats.commitment || null,
      salary_raw: (j.salaryDescription as string) || null,
      salary_min: null,
      salary_max: null,
      salary_currency: null,
      url: String(j.hostedUrl ?? j.applyUrl ?? ''),
      description: stripHtml(String(j.descriptionPlain ?? j.description ?? '')),
      tags: [],
      published_at: j.createdAt ? new Date(Number(j.createdAt)).toISOString() : null,
    };
  });
}

async function fetchAshby(board: string): Promise<JobRow[]> {
  const res = await fetch(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!res.ok) throw new Error(`Ashby ${board}: ${res.status}`);
  const data = await res.json();
  return ((data.jobs ?? []) as Record<string, unknown>[]).map((j) => ({
    source: 'ashby',
    external_id: `ashby:${board}:${j.id}`,
    title: String(j.title ?? ''),
    company: board,
    company_logo_url: null,
    location: ((j.location as string) || '') || null,
    remote: /remote/i.test(String(j.location ?? '')) || Boolean(j.isRemote),
    category: (j.department as string) || null,
    job_type: (j.employmentType as string) || null,
    salary_raw: (j.compensation as { salary?: string } | undefined)?.salary || null,
    salary_min: null,
    salary_max: null,
    salary_currency: null,
    url: String(j.jobUrl ?? ''),
    description: stripHtml(String(j.descriptionHtml ?? '')),
    tags: [],
    published_at: j.publishedAt ? new Date(String(j.publishedAt)).toISOString() : null,
  }));
}

async function fetchWorkable(account: string): Promise<JobRow[]> {
  const res = await fetch(`https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(account)}`);
  if (!res.ok) throw new Error(`Workable ${account}: ${res.status}`);
  const data = await res.json();
  return ((data.jobs ?? []) as Record<string, unknown>[]).map((j) => ({
    source: 'workable',
    external_id: `workable:${account}:${j.id}`,
    title: String(j.title ?? ''),
    company: account,
    company_logo_url: null,
    location: ((j.location as { city?: string; country?: string } | undefined)?.city as string) || null,
    remote: Boolean(j.remote),
    category: (j.department as string) || null,
    job_type: (j.employment_type as string) || null,
    salary_raw: null,
    salary_min: null,
    salary_max: null,
    salary_currency: null,
    url: String(j.url ?? ''),
    description: stripHtml(String(j.description ?? '')),
    tags: [],
    published_at: j.published_at ? new Date(String(j.published_at)).toISOString() : null,
  }));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  try {
    // Who is calling? Either a signed-in user (their JWT, sent by
    // supabase.functions.invoke) or the daily scheduler (x-cron-secret).
    // The old code accepted ONLY the cron secret, so every in-app
    // "Refresh jobs" tap got a 401 — and the client then fell back to a
    // direct insert into `jobs`, which RLS forbids ("permission denied
    // for table jobs"). Both callers are rate-limited by the 6h skip
    // below; writes still happen only with the service role, server-side.
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    let callerIsUser = false;
    const authHeader = req.headers.get('authorization');
    if (authHeader?.toLowerCase().startsWith('bearer ') && anonKey) {
      const userClient = createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: authHeader } },
      });
      const { data } = await userClient.auth.getUser();
      callerIsUser = Boolean(data.user);
    }
    const cronSecret = Deno.env.get('CRON_SECRET');
    const cronOk = cronSecret ? req.headers.get('x-cron-secret') === cronSecret : true;
    if (!callerIsUser && !cronOk) {
      return json({ error: 'Unauthorized. Sign in, or send the scheduler secret.' }, 401);
    }

    const supabase = createClient(
      supabaseUrl,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    // Skip if we fetched recently (each feed: max ~4/day). The gate keys
    // on the newest fetched_at across ALL sources, so one feed's success
    // does not leave the other retrying every call, and one feed's
    // failure does not block the other past the window.
    const { data: latest } = await supabase
      .from('jobs')
      .select('fetched_at')
      .order('fetched_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    const body = await req.json().catch(() => ({}));
    const force = body?.force === true;
    if (!force && latest?.fetched_at && Date.now() - new Date(latest.fetched_at).getTime() < MIN_REFETCH_MS) {
      return json({ fetched: 0, skipped: 'fetched recently (feeds allow ~4/day each)' });
    }

    const all: JobRow[] = [];
    const errors: string[] = [];
    try {
      all.push(...(await fetchRemotive()));
    } catch (e) {
      errors.push(`remotive: ${(e as Error).message}`);
    }
    try {
      all.push(...(await fetchRemoteOK()));
    } catch (e) {
      errors.push(`remoteok: ${(e as Error).message}`);
    }

    const { data: sources } = await supabase.from('job_sources').select('type, identifier').eq('enabled', true);
    for (const s of sources ?? []) {
      try {
        if (s.type === 'greenhouse') all.push(...(await fetchGreenhouse(s.identifier)));
        else if (s.type === 'lever') all.push(...(await fetchLever(s.identifier)));
        else if (s.type === 'ashby') all.push(...(await fetchAshby(s.identifier)));
        else if (s.type === 'workable') all.push(...(await fetchWorkable(s.identifier)));
      } catch (e) {
        errors.push(`${s.type}:${s.identifier}: ${(e as Error).message}`);
      }
    }

    // Dedupe by normalised URL across feeds before upsert (the same
    // posting can arrive from two feeds under one URL); the upsert below
    // still dedupes by external_id on re-fetch.
    const deduped = dedupeJobsByUrl(all);
    if (deduped.length > 0) {
      // Stamp every row with this fetch's time (28 Dec fix): the upsert
      // payload previously carried no fetched_at, so on conflict the DB
      // default never fired and MAX(fetched_at) froze at the last INSERT
      // (12/25/2026) even though the cron fetched 11–12 jobs daily — the
      // dashboard showed "Last checked 12/25" and the 6h refetch gate
      // could never trigger. Stamping here makes MAX(fetched_at) the last
      // successful fetch again.
      const now = new Date().toISOString();
      const stamped = deduped.map((j) => ({ ...j, fetched_at: now }));
      const { error } = await supabase.from('jobs').upsert(stamped, { onConflict: 'external_id' });
      if (error) throw error;
    }

    return json({ fetched: deduped.length, errors });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
