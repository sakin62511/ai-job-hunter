// Parse pasted CV text into structured builder sections.
// Deterministic, no model: heading detection + the skill lexicon.
// Fixes the old behaviour (whole CV dumped into Summary + Experience,
// Skills/Education left empty) in both Onboarding and CV Builder.

import { SKILLS } from './skills';
import type { CvSection } from './types';

const HEADINGS: { kind: CvSection['kind']; re: RegExp }[] = [
  { kind: 'summary', re: /^(summary|profile|objective|about(\s+me)?|personal\s+statement)\b/i },
  { kind: 'experience', re: /^(experience|work(\s+experience)?|employment(\s+history)?|work\s+history|professional\s+experience|career(\s+history)?)\b/i },
  { kind: 'education', re: /^(education|academic(\s+background)?|qualifications|degrees?)\b/i },
  { kind: 'skills', re: /^(skills?|technical\s+skills?|technologies|tools?(\s+and\s+technologies)?|core\s+competencies)\b/i },
  { kind: 'links', re: /^(links?|contact|portfolio|online\s+presence|social|websites?)\b/i },
];

const DEGREE_RE = /\b(bsc|msc|ba\b|ma\b|beng|meng|mba|phd|bachelor|master'?s?|degree|university|college|hsc|ssc|cgpa|gpa)\b/i;
const YEAR_RANGE_RE = /\b(19|20)\d{2}\s*[–—-]\s*((19|20)\d{2}|present|now|current)\b/i;

function isHeading(line: string): CvSection['kind'] | null {
  const clean = line.replace(/[:#*\-\s]+$/g, '').trim();
  if (clean.length > 40) return null;
  for (const h of HEADINGS) {
    if (h.re.test(clean)) return h.kind;
  }
  return null;
}

/** Skills from the lexicon found anywhere in the text (for the Skills section). */
export function extractSkills(text: string): string[] {
  const lower = ` ${text.toLowerCase()} `;
  return SKILLS.filter((s) => {
    const re = new RegExp(`(^|[^a-z0-9+#])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9+#]|$)`, 'i');
    return re.test(lower);
  });
}

/**
 * Split raw CV text into the five builder sections. Headings win when
 * present; otherwise content is classified by degree/year/skill signals;
 * the last resort is summary = first lines, experience = whole text.
 */
export function parseCvText(rawText: string): CvSection[] {
  const text = rawText.trim();
  const lines = text
    .split(/\n+/)
    .map((l) => l.replace(/^[-•*▪\s]+/, '').trim())
    .filter((l) => l.length > 0);

  const buckets: Record<CvSection['kind'], string[]> = {
    summary: [],
    experience: [],
    education: [],
    skills: [],
    links: [],
  };

  let current: CvSection['kind'] | null = null;
  let sawHeading = false;
  for (const line of lines) {
    const heading = isHeading(line);
    if (heading) {
      current = heading;
      sawHeading = true;
      continue;
    }
    if (current) {
      buckets[current].push(line);
    } else if (DEGREE_RE.test(line)) {
      buckets.education.push(line);
    } else if (YEAR_RANGE_RE.test(line)) {
      buckets.experience.push(line);
    } else if (/^(https?:\/\/|www\.|linkedin\.|github\.|mailto:)/i.test(line) || /@/.test(line) && line.length < 60) {
      buckets.links.push(line);
    } else {
      // Pre-heading lines: first two go to Summary, the rest wait for
      // classification once we know whether headings exist.
      if (buckets.summary.length < 2) buckets.summary.push(line);
      else buckets.experience.push(line);
    }
  }

  // No headings at all: the pre-heading "experience" lines are really the
  // whole CV, so keep them there; summary keeps only the first two lines.
  // (When headings exist, the fallback lines above already landed in
  // experience, which is the right home for unlabelled work history.)
  void sawHeading;

  // Skills: fill from the lexicon when the section is empty — a pasted CV
  // almost never has a "Skills" heading, but the skills are in the text.
  if (buckets.skills.length === 0) {
    const found = extractSkills(text);
    if (found.length > 0) buckets.skills = [found.join(', ')];
  }

  // If education caught degree lines but experience is empty and the text
  // is mostly one block, keep experience as the whole text so scoring and
  // tailoring still see the full history.
  if (buckets.experience.length === 0 && buckets.summary.length > 0 && lines.length > 4) {
    buckets.experience = lines.slice(2);
  }

  const titles: Record<CvSection['kind'], string> = {
    summary: 'Summary',
    experience: 'Experience',
    education: 'Education',
    skills: 'Skills',
    links: 'Links',
  };
  const ids: Record<CvSection['kind'], string> = {
    summary: 'summary',
    experience: 'experience',
    education: 'education',
    skills: 'skills',
    links: 'links',
  };
  return (Object.keys(buckets) as CvSection['kind'][]).map((kind) => ({
    id: ids[kind],
    kind,
    title: titles[kind],
    body: buckets[kind].join('\n'),
  }));
}
