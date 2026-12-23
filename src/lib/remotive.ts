// Remotive client fetch (fallback path).
// The primary path is the Supabase Edge Function `fetch-jobs` (server-side,
// max ~4 calls/day per Remotive's terms). This client fallback exists so a
// fresh install can pull jobs once before any function is deployed.
// Remotive terms (https://remotive.com/api-documentation): link back to the
// Remotive URL, mention Remotive as the source, do NOT re-submit Remotive
// jobs to third-party job sites, and do not request data more than ~4x/day.

import { htmlToText } from './text';
import { parseSalary } from './salary';

export interface RemotiveJobRaw {
  id: number;
  url: string;
  title: string;
  company_name: string;
  company_logo: string;
  category: string;
  tags: string[];
  job_type: string;
  publication_date: string;
  candidate_required_location: string;
  salary: string;
  description: string;
}

export async function fetchRemotiveJobs(opts: { limit?: number; search?: string } = {}): Promise<RemotiveJobRaw[]> {
  const params = new URLSearchParams();
  params.set('limit', String(opts.limit ?? 50));
  if (opts.search) params.set('search', opts.search);
  const res = await fetch(`https://remotive.com/api/remote-jobs?${params.toString()}`);
  if (!res.ok) throw new Error(`Remotive API failed: ${res.status}`);
  const data = await res.json();
  return (data.jobs ?? []) as RemotiveJobRaw[];
}

export function remotiveToJob(raw: RemotiveJobRaw): {
  source: 'remotive';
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
} {
  const s = parseSalary(raw.salary || null);
  return {
    source: 'remotive',
    external_id: `remotive:${raw.id}`,
    title: raw.title,
    company: raw.company_name,
    company_logo_url: raw.company_logo || null,
    location: raw.candidate_required_location || null,
    remote: true,
    category: raw.category || null,
    job_type: raw.job_type || null,
    salary_raw: raw.salary || null,
    salary_min: s.min,
    salary_max: s.max,
    salary_currency: s.currency,
    url: raw.url,
    description: htmlToText(raw.description || ''),
    tags: raw.tags || [],
    published_at: raw.publication_date ? new Date(raw.publication_date).toISOString() : null,
  };
}
