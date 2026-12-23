// Referral finder — public profiles only, drafts only, user sends.
// There is NO paid email-verification service in this build, so the finder
// never invents a person's name or email. It gives the user:
//   1. the company's public career + LinkedIn pages,
//   2. LinkedIn people-search deep links (hiring manager / recruiter),
//   3. an optional Gemini enrichment hook (Edge Function `tailor-ai`
//      is NOT used here; enrichment is a future free-tier add-on — see README),
//   4. an editable outreach draft the user sends themselves.
// For obscure companies the honest empty state is shown, not a fake contact.

import type { Job } from './types';

export interface ReferralLinks {
  companyPage: string;
  linkedInCompany: string;
  hiringManagerSearch: string;
  recruiterSearch: string;
  teamSearch: string;
}

export function referralLinks(job: Job): ReferralLinks {
  const company = job.company.trim();
  const enc = encodeURIComponent(company);
  const role = encodeURIComponent(job.title);
  return {
    companyPage: job.url,
    linkedInCompany: `https://www.linkedin.com/company/${enc.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    hiringManagerSearch: `https://www.linkedin.com/search/results/people/?keywords=${enc}%20hiring%20manager%20${role}`,
    recruiterSearch: `https://www.linkedin.com/search/results/people/?keywords=${enc}%20recruiter%20talent%20acquisition`,
    teamSearch: `https://www.linkedin.com/search/results/people/?keywords=${enc}%20${role}`,
  };
}

export function outreachDraft(job: Job, senderName: string, senderLine: string): string {
  return [
    `Hi — I just applied for the ${job.title} role at ${job.company}.`,
    '',
    `${senderLine || 'I work in this field and the role matches my experience closely.'}`,
    '',
    `One quick question: is there anything specific the hiring team is looking for in the first 30 days? Happy to share a short note on how I would approach it.`,
    '',
    `Thank you for your time,`,
    senderName || '[Your name]',
  ].join('\n');
}

/** Companies too small/obscure to have a meaningful public trail. */
export function isObscureCompany(job: Job): boolean {
  return !job.company_logo_url && (job.description || '').length < 800;
}
