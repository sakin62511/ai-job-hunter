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
const YEAR_RANGE_RE = /\b(19|20)\d{2}\s*(?:[–—-]|\bto\b)\s*((19|20)\d{2}|present|now|current)\b/i;

/**
 * Inline section labels ("Skills: ... Experience: ... Education: ...") that
 * can appear mid-line in a flat paste. A flat one-line CV has no line
 * breaks, so line-level heading detection never fires — without this split
 * the whole line is classified by its first signal (a degree match) and
 * dumped into one section.
 */
const INLINE_LABEL_RE =
  /\b(summary|profile|objective|about me|personal statement|looking for|location|address|experience|work experience|employment history|work history|professional experience|career history|education|academic background|qualifications|degrees?|skills?|technical skills?|technologies|tools and technologies|tools|core competencies|links?|contact|portfolio|online presence|social|websites?|email|phone)\s*:/gi;

const INLINE_LABEL_KINDS: Record<string, CvSection['kind']> = {
  summary: 'summary', profile: 'summary', objective: 'summary', 'about me': 'summary',
  'personal statement': 'summary', 'looking for': 'summary', location: 'summary', address: 'summary',
  experience: 'experience', 'work experience': 'experience', 'employment history': 'experience',
  'work history': 'experience', 'professional experience': 'experience', 'career history': 'experience',
  education: 'education', 'academic background': 'education', qualifications: 'education',
  degree: 'education', degrees: 'education',
  skill: 'skills', skills: 'skills', 'technical skill': 'skills', 'technical skills': 'skills',
  technologies: 'skills', tools: 'skills', 'tools and technologies': 'skills', 'core competencies': 'skills',
  link: 'links', links: 'links', contact: 'links', portfolio: 'links', 'online presence': 'links',
  social: 'links', website: 'links', websites: 'links', email: 'links', phone: 'links',
};

function labelKind(raw: string): CvSection['kind'] | null {
  return INLINE_LABEL_KINDS[raw.toLowerCase().replace(/\s+/g, ' ').trim()] ?? null;
}

type Segment = { text: string; forced: CvSection['kind'] | null };

/** Split one line on inline "Label:" markers. Text before the first label
 * keeps forced=null (old line-level classification); text after a label is
 * forced into that label's section until the next label. */
function splitInlineLabels(line: string): Segment[] {
  const segments: Segment[] = [];
  let pos = 0;
  let forced: CvSection['kind'] | null = null;
  let sawLabel = false;
  INLINE_LABEL_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = INLINE_LABEL_RE.exec(line)) !== null) {
    const kind = labelKind(m[1]);
    if (!kind) continue;
    sawLabel = true;
    const before = line.slice(pos, m.index).trim();
    if (before) segments.push({ text: before, forced });
    forced = kind;
    pos = m.index + m[0].length;
  }
  const tail = line.slice(pos).trim();
  if (tail) segments.push({ text: tail, forced });
  // A bare "Experience:" line is a heading, not an empty section — keep the
  // label text so the heading check below can route what follows.
  if (segments.length === 0 && sawLabel) segments.push({ text: line.trim(), forced: null });
  return segments;
}

function isHeading(line: string): CvSection['kind'] | null {
  const clean = line.replace(/[:#*\-\s]+$/g, '').trim();
  if (clean.length > 40) return null;
  for (const h of HEADINGS) {
    if (h.re.test(clean)) return h.kind;
  }
  return null;
}

/** Split a long flat segment into sentences on terminator + capital.
 * "Node.js," does not split (next char is lowercase); single-capital
 * initials ("U. S. A.") are re-joined so abbreviations stay whole. */
function splitSentences(text: string): string[] {
  const parts = text
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"“])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const out: string[] = [];
  for (const p of parts) {
    const prev = out[out.length - 1];
    if (prev && /(?:^|\s)[A-Z]\.$/.test(prev)) out[out.length - 1] = `${prev} ${p}`;
    else out.push(p);
  }
  return out;
}

/** A segment is "long flat" when it holds several sentences: over 200
 * chars, or 2+ sentence terminators followed by a capital. */
function isLongFlat(text: string): boolean {
  if (text.length > 200) return true;
  return (text.match(/[.!?]\s+(?=[A-Z0-9"“])/g) ?? []).length >= 2;
}

/**
 * Short comma-mixed line: one short line that mixes a degree with other
 * content ("Frontend Developer, BSc Computer Science 2021, React and
 * JavaScript"). Without this, the whole line dumps into Education on the
 * degree signal alone — the same bug class as §2.1, for lines too short
 * for the sentence split. Only fires when a degree is present; lines
 * without one keep the old whole-line classification.
 */
function isCommaMixedDegree(text: string): boolean {
  return text.length < 200 && text.includes(',') && DEGREE_RE.test(text) && !/[.!?]\s+[A-Z0-9"“]/.test(text);
}

/** Split a comma-mixed line into parts, folding a bare trailing year or
 * year-range ("2018-2022", "2021") back onto the part before it — a bare
 * year is a date for the previous item, not a job on its own. */
function splitCommaParts(text: string): string[] {
  const raw = text.split(/\s*,\s*/).map((s) => s.trim()).filter((s) => s.length > 0);
  const out: string[] = [];
  for (const part of raw) {
    const prev = out[out.length - 1];
    if (prev && /^(?:(?:19|20)\d{2})\s*(?:[–—-]|\bto\b)\s*(?:(?:19|20)\d{2}|present|now|current)?$/.test(part)) {
      out[out.length - 1] = `${prev}, ${part}`;
    } else if (prev && /^(?:19|20)\d{2}$/.test(part)) {
      out[out.length - 1] = `${prev}, ${part}`;
    } else {
      out.push(part);
    }
  }
  return out;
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
 * present; inline "Label:" markers split flat one-line pastes into their
 * sections; otherwise content is classified by degree/year/skill signals;
 * the last resort is summary = first lines, experience = whole text.
 */
export function parseCvText(rawText: string): CvSection[] {
  const text = rawText.trim();
  const lines = text
    .split(/\n+/)
    .map((l) => l.replace(/^[-•*▪\s]+/, '').trim())
    .filter((l) => l.length > 0);

  // Flat pastes put several sections on ONE line, so split each line on
  // inline labels first and classify the resulting segments.
  const segments: Segment[] = [];
  for (const line of lines) segments.push(...splitInlineLabels(line));

  const buckets: Record<CvSection['kind'], string[]> = {
    summary: [],
    experience: [],
    education: [],
    skills: [],
    links: [],
  };

  // Classify one unlabelled piece with the degree/year/link rules; pieces
  // with no signal go to Summary for the first two, Experience after that.
  const classifyLine = (piece: string) => {
    if (DEGREE_RE.test(piece)) {
      buckets.education.push(piece);
    } else if (YEAR_RANGE_RE.test(piece)) {
      buckets.experience.push(piece);
    } else if (/^(https?:\/\/|www\.|linkedin\.|github\.|mailto:)/i.test(piece) || (/[@]/.test(piece) && piece.length < 60)) {
      buckets.links.push(piece);
    } else if (buckets.summary.length < 2) {
      buckets.summary.push(piece);
    } else {
      buckets.experience.push(piece);
    }
  };

  let current: CvSection['kind'] | null = null;
  let sawHeading = false;
  for (const seg of segments) {
    if (seg.forced) {
      current = seg.forced;
      buckets[seg.forced].push(seg.text);
      continue;
    }
    const line = seg.text;
    const heading = isHeading(line);
    if (heading) {
      current = heading;
      sawHeading = true;
      continue;
    }
    if (current) {
      buckets[current].push(line);
    } else if (isLongFlat(line)) {
      // Long unlabelled segment (a flat one-line paste): split into
      // sentences and classify EACH one, or the whole line dumps into
      // whichever single section the first signal fires — usually Education
      // when a degree is mentioned.
      for (const sentence of splitSentences(line)) classifyLine(sentence);
    } else if (isCommaMixedDegree(line)) {
      // Short comma-mixed line with a degree in it: split on commas and
      // classify EACH part, or the job title + skills dump into Education
      // with the degree.
      for (const part of splitCommaParts(line)) classifyLine(part);
    } else {
      classifyLine(line);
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

  // NOTE: the old fallback ("experience = lines.slice(2)" when experience
  // was empty and lines.length > 4) is gone on purpose. It never fired for
  // a flat one-line paste (the gate failed), and when it did fire it
  // duplicated education lines into experience. The inline-label split
  // above now routes flat pastes correctly, and unlabelled lines are
  // classified by the degree/year rules in the loop.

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
