// Deterministic match-score engine (no LLM, no API key).
// Every score ships with reasons: which requirements the CV meets, which
// it misses, in plain language. A score without reasons is not shown.
//
// Scoring: 60% skill coverage (lexicon skills present in the JD) +
// 25% title/role relevance (target-role words in the JD) +
// 15% keyword overlap (JD content words found in the CV).
// Bands: >=70 Strong · 50–69 Worth a look · <50 "probably skip".

import { htmlToText, tokenize, wordSet } from './text';
import { SKILLS, containsSkill, roleFamily } from './skills';
import type { Job } from './types';

export interface ScoreResult {
  score: number;
  band: 'strong' | 'moderate' | 'skip';
  matched: string[];
  missing: string[];
  reasons: string[];
  family: string;
}

// All skill matching goes through containsSkill (the one rule in
// skills.ts) — the local regex used to duplicate it, so "go" the verb and
// "rest" the English word counted as skills in the scorer while the
// tailor disagreed. One helper, one answer, everywhere.
function skillsIn(text: string): string[] {
  return SKILLS.filter((s) => containsSkill(text, s));
}

export function scoreJob(cvText: string, job: Job, targetRoles: string[]): ScoreResult {
  const jd = htmlToText(job.description || '');
  const jdSkills = skillsIn(jd);

  // Honesty guard (DeepSeek P0-2, 28 Dec user test): with no CV there is
  // nothing to match against, so there is no score — the old code fell
  // through to the neutral priors and returned a flat 13/100 for every
  // job, which looked like a real (if bad) personal score. Never score
  // against nothing.
  if (!cvText || cvText.trim().length === 0) {
    return {
      score: 0,
      band: 'skip',
      matched: [],
      missing: jdSkills,
      reasons: ['No CV added yet — add your CV in the CV Builder tab to get real scores.'],
      family: roleFamily(job.title, jd),
    };
  }

  const cvSkills = skillsIn(cvText);
  const cvSkillSet = new Set(cvSkills);

  const matched = jdSkills.filter((s) => cvSkillSet.has(s));
  const missing = jdSkills.filter((s) => !cvSkillSet.has(s));

  const skillCoverage = jdSkills.length === 0 ? 0.5 : matched.length / jdSkills.length;

  // Title / role relevance: how many of the user's target-role words appear.
  const roleWords = targetRoles
    .join(' ')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length > 2);
  const jdLower = `${job.title} ${jd}`.toLowerCase();
  const roleHits = roleWords.filter((w) => jdLower.includes(w)).length;
  const roleRelevance = roleWords.length === 0 ? 0.5 : Math.min(1, roleHits / Math.max(3, roleWords.length));

  // Keyword overlap: JD content words present in the CV.
  const jdWords = wordSet(jd);
  const cvWords = wordSet(cvText);
  let overlap = 0;
  jdWords.forEach((w) => {
    if (cvWords.has(w)) overlap++;
  });
  const keywordOverlap = jdWords.size === 0 ? 0 : Math.min(1, overlap / Math.max(20, jdWords.size * 0.5));

  const score = Math.round(
    Math.min(99, Math.max(3, skillCoverage * 60 + roleRelevance * 25 + keywordOverlap * 15))
  );

  const band: ScoreResult['band'] = score >= 70 ? 'strong' : score >= 50 ? 'moderate' : 'skip';

  const reasons: string[] = [];
  // Gap 1 (28 Dec re-test) + midday nit fix (28 Dec) + evening prefix fix
  // (28 Dec): when nothing matches, state the empty result explicitly so
  // a stored row explains itself — and use the SAME wording as the card's
  // Matched line ("No skills from this posting appear in your CV"), so the
  // WHY THIS MATCHES bullet and the Matched line never disagree. No
  // "No matched skills yet — " / "none yet — " prefix on either one.
  if (matched.length === 0) reasons.push('No skills from this posting appear in your CV, so this score comes from role relevance and keyword overlap.');
  if (matched.length > 0) reasons.push(`Matches your experience: ${matched.slice(0, 6).join(', ')}${matched.length > 6 ? ` +${matched.length - 6} more` : ''}.`);
  if (missing.length > 0) reasons.push(`Missing from your CV: ${missing.slice(0, 6).join(', ')}${missing.length > 6 ? ` +${missing.length - 6} more` : ''}.`);
  if (roleRelevance >= 0.6) reasons.push('Role title closely matches your target roles.');
  else if (roleRelevance < 0.3) reasons.push('Role title is a weak match for your target roles.');
  if (band === 'skip') reasons.push('Probably skip — the gap is wide; apply only if the role itself excites you.');
  if (jdSkills.length === 0) reasons.push('The posting lists few concrete skills, so this score leans on keyword overlap.');

  return { score, band, matched, missing, reasons, family: roleFamily(job.title, jd) };
}

/** Posting-age label + dead-posting flag (freshness filter). */
export function postingAge(publishedAt: string | null): { label: string; days: number | null; stale: boolean } {
  if (!publishedAt) return { label: 'Age unknown', days: null, stale: false };
  const t = new Date(publishedAt).getTime();
  if (Number.isNaN(t)) return { label: 'Age unknown', days: null, stale: false };
  const days = Math.floor((Date.now() - t) / 86_400_000);
  return {
    label: days <= 0 ? 'Today' : days === 1 ? '1 day ago' : `${days} days ago`,
    days,
    stale: days > 45,
  };
}

/** Sponsorship signal from JD text (free keyword filter, no API). */
export function sponsorshipSignal(description: string): 'mentions' | 'none' | 'no-sponsorship' {
  const t = htmlToText(description).toLowerCase();
  if (/no sponsorship|no visa sponsorship|do not (offer|provide).*sponsorship|not offer.*sponsorship|will not sponsor|unable to sponsor|without sponsorship/i.test(t)) return 'no-sponsorship';
  if (/sponsorship|h-1b|h1b|visa sponsor|work visa/i.test(t)) return 'mentions';
  return 'none';
}

export { tokenize };
