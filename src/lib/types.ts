// Shared types for AI Job Hunter (deployable build).
// Data model mirrors supabase/schema.sql. Nothing here enforces limits —
// enforcement lives in Postgres (RLS + SECURITY DEFINER functions) and in
// the Edge Functions. The UI only *displays* what the server allows.

export type PlanId = 'free' | 'pro' | 'premium';

export interface Profile {
  id: string;
  email: string;
  full_name: string | null;
  is_owner: boolean;
  /** Admin flag. Server-enforced: true only for sakin62511@gmail.com, and
   *  is_admin() additionally requires {"role":"admin"} in app_metadata. */
  is_admin: boolean;
  trial_started_at: string | null;
  trial_ends_at: string | null;
  target_roles: string[];
  target_locations: string[];
  salary_floor: number | null;
  onboarding_done: boolean;
  created_at: string;
}

/** Read-only workspace stats from the admin_stats() RPC (admin + MFA only). */
export interface AdminStats {
  users: number;
  admins: number;
  cvs: number;
  jobs: number;
  scores: number;
  applications: number;
  by_stage: Record<string, number>;
  last_job_fetch: string | null;
}

/** One row from the admin_users() RPC (email + plan + dates only). */
export interface AdminUser {
  id: string;
  email: string;
  full_name: string | null;
  plan: string;
  is_admin: boolean;
  created_at: string;
}

export interface CvSection {
  id: string;
  kind: 'experience' | 'education' | 'skills' | 'summary' | 'links';
  title: string;
  body: string; // free text per section; experience = one block per role, lines separated
}

export interface MasterCv {
  id: string;
  user_id: string;
  raw_text: string;
  sections: CvSection[];
  version: number;
  updated_at: string;
}

export interface Job {
  id: string;
  source: 'remotive' | 'remoteok' | 'greenhouse' | 'lever' | 'ashby' | 'workable' | 'manual';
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
  fetched_at: string;
}

// Display name for a job's feed, for the per-card attribution line.
// Remote OK's API terms require the app to mention Remote OK as a source
// (and job links carry no nofollow) — the Dashboard renders this label
// for every card, so no feed is ever silently relabelled as another.
export function sourceLabel(source: Job['source'], company?: string): string {
  switch (source) {
    case 'remotive':
      return 'Remotive';
    case 'remoteok':
      return 'Remote OK';
    case 'manual':
      return 'Added by you';
    default:
      return company || source;
  }
}

export interface JobScore {
  id: string;
  user_id: string;
  job_id: string;
  cv_version: number;
  score: number; // 0-100
  matched: string[];
  missing: string[];
  reasons: string[];
  dismissed: boolean;
  created_at: string;
  job?: Job;
}

export type ApplicationStage =
  | 'review'
  | 'applied'
  | 'screening'
  | 'interview'
  | 'offer'
  | 'rejected';

export interface Application {
  id: string;
  user_id: string;
  job_id: string;
  stage: ApplicationStage;
  dismissed: boolean;
  resume_text: string;
  cover_letter: string;
  flagged_claims: string[];
  ats_score: number | null;
  ats_missing: string[];
  interview_prep: InterviewPrep | null;
  notes: string;
  applied_at: string | null;
  follow_up_due: string | null;
  created_at: string;
  job?: Job;
}

export interface InterviewPrep {
  questions: { q: string; why: string; star_hint: string }[];
  star_stories: { situation: string; source: string }[];
  company_notes: string;
}

export interface GmailSyncState {
  enabled: boolean;
  last_checked_at: string | null;
  last_status: string | null;
  last_result: { checked: number; moved: number; note: string } | null;
}

export interface TailorLimits {
  allowed: boolean;
  reason: string | null;
  plan: PlanId;
  trial_active: boolean;
  used_today: number;
  daily_limit: number;
  used_this_month: number;
  monthly_limit: number | null; // null = unlimited within the daily cap
}

// What the deterministic tailoring engine returns. Nothing here is sent
// anywhere — the packet sits in the review queue until the user applies
// on the employer's own posting and presses "I've submitted…".
// `evidence` (DeepSeek P0-1): every matched skill traced to its verbatim
// CV source line, so each claim in the packet can be checked against
// its source. A claim with no entry here is not in the CV.
export interface TailoredPacket {
  resume_text: string;
  cover_letter: string;
  flagged_claims: string[];
  used_bullets: string[];
  evidence: { skill: string; source: string }[];
  ats: AtsResult;
}

export interface AtsResult {
  score: number; // 0-100, heuristic — labelled as such everywhere it is shown
  keyword_coverage: number; // 0-1
  matched_keywords: string[];
  missing_keywords: string[];
  parse_notes: string[];
}

export interface ReferralContact {
  name: string;
  role: string;
  profile_url: string;
  source: string;
  note: string;
}

export interface SalaryInfo {
  listed: string | null;
  estimate_min: number | null;
  estimate_max: number | null;
  currency: string;
  label: string; // "Listed" | "Market est."
  source_url: string | null;
}
