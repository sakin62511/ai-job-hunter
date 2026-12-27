// Deterministic tailoring engine — the "resume that never invents".
// No LLM call, no API key: it reorders and reframes ONLY what the master CV
// already says. Any JD requirement with no evidence in the CV is returned
// as a flagged claim (shown to the user, never written into the resume).
// The optional Gemini Edge Function (supabase/functions/tailor-ai) can
// polish wording later; it is never required and never invents either.

import { htmlToText, splitBullets, wordSet } from './text';
import { SKILLS, containsSkill } from './skills';
import type { AtsResult, Job, MasterCv, TailoredPacket } from './types';
import { scoreJob } from './scoring';

function jdKeywords(description: string): string[] {
  return SKILLS.filter((s) => containsSkill(description, s));
}

/**
 * Evidence map (DeepSeek P0-1): for every JD skill the CV evidences, the
 * first verbatim CV line that proves it. Every generated sentence in the
 * packet must trace back to one of these lines — a claim with no source
 * line is not a claim, it is an invention, and it belongs in
 * flagged_claims instead. Recomputed from the CV + job on demand, so it
 * is correct for packets created before this shipped too.
 */
export function evidenceFor(cv: MasterCv, job: Job): { skill: string; source: string }[] {
  const jdKeys = jdKeywords(job.description || '');
  const lines = splitBullets(cv.raw_text);
  return jdKeys
    .filter((k) => containsSkill(cv.raw_text, k))
    .map((k) => {
      const src = lines.find((l) => containsSkill(l, k)) ?? 'Your CV';
      return { skill: k, source: src.length > 160 ? `${src.slice(0, 160)}…` : src };
    });
}

/**
 * Full packet evidence (Gap 2, 28 Dec re-test): evidenceFor only traces
 * JD *skills* the CV evidences, so for a job that shares no skill with
 * the CV it returned [] — even though the packet DOES make claims: the
 * tailored resume's used bullets, which are verbatim CV lines. The
 * Tracker then read "No matched skills to trace", which looked like the
 * packet had no evidence at all. Every claim the packet makes traces
 * here: matched skills to their CV line, and every used bullet to the
 * verbatim CV line it came from. Both lists may be empty only when the
 * packet genuinely makes no evidenced claim — and then the caller says
 * so honestly instead of showing an empty section.
 */
export interface PacketEvidence {
  skills: { skill: string; source: string }[];
  bullets: { claim: string; source: string }[];
}

export function packetEvidence(cv: MasterCv, job: Job, usedBullets: string[]): PacketEvidence {
  const skills = evidenceFor(cv, job);
  const lines = splitBullets(cv.raw_text);
  const bullets = usedBullets.map((b) => {
    const src =
      lines.find((l) => l.trim() === b.trim()) ??
      lines.find((l) => (l.length > 0 && b.includes(l)) || (b.length > 0 && l.includes(b))) ??
      b;
    return { claim: b, source: src.length > 160 ? `${src.slice(0, 160)}…` : src };
  });
  return { skills, bullets };
}

function bulletRelevance(bullet: string, jdWords: Set<string>): number {
  const words = wordSet(bullet);
  let hits = 0;
  words.forEach((w) => {
    if (jdWords.has(w)) hits++;
  });
  return hits;
}

/** ATS heuristic check (Resume-Matcher style) — labelled as a heuristic. */
export function atsCheck(resumeText: string, job: Job): AtsResult {
  const jdKeys = jdKeywords(job.description || '');
  // Word-boundary match (containsSkill), NOT substring: "java" must not
  // count as matched from "JavaScript", "go" must not match "going".
  const matched = jdKeys.filter((k) => containsSkill(resumeText, k));
  const missing = jdKeys.filter((k) => !containsSkill(resumeText, k));
  const coverage = jdKeys.length === 0 ? 1 : matched.length / jdKeys.length;

  const parseNotes: string[] = [];
  if (resumeText.length < 800) parseNotes.push('Resume is short — parsers prefer more detail per role.');
  if (!/experience|work/i.test(resumeText)) parseNotes.push('No clear "Experience" section heading found.');
  if (!/education/i.test(resumeText)) parseNotes.push('No "Education" section found — some parsers expect one.');
  if (/\.(jpg|jpeg|png)|table|columns/i.test(resumeText)) parseNotes.push('Avoid images, tables and multi-column layouts in the final file.');
  if (parseNotes.length === 0) parseNotes.push('Clean single-column text — parses well.');

  const score = Math.round(Math.min(98, 35 + coverage * 60 + (parseNotes.length === 1 ? 3 : 0)));
  return { score, keyword_coverage: coverage, matched_keywords: matched, missing_keywords: missing, parse_notes: parseNotes };
}

export function tailorPacket(cv: MasterCv, job: Job, targetRoles: string[]): TailoredPacket {
  const cvText = cv.raw_text;
  const jdText = htmlToText(job.description || '');
  const jdWords = wordSet(jdText);
  const jdKeys = jdKeywords(job.description || '');
  const score = scoreJob(cvText, job, targetRoles);

  // 1) Pick the CV bullets most relevant to THIS job — reorder, never rewrite facts.
  const bullets = splitBullets(cvText);
  const ranked = bullets
    .map((b) => ({ b, rel: bulletRelevance(b, jdWords) }))
    .sort((a, b) => b.rel - a.rel);
  const usedBullets = ranked.slice(0, 8).map((r) => r.b);

  // 2) Flagged claims: JD requirements with NO evidence in the CV.
  const flagged_claims = score.missing
    .slice(0, 8)
    .map((m) => `The posting asks for "${m}" — your CV shows no evidence of it. Do not claim it.`);
  // Years-of-experience asks are also flagged when the CV can't prove them.
  const yearsAsk = jdText.match(/(\d+)\+?\s*(years?|yrs?)\s*(of)?\s*(experience|exp)/i);
  if (yearsAsk && !new RegExp(`${yearsAsk[1]}\\+?\\s*(years?|yrs?)`, 'i').test(cvText)) {
    flagged_claims.push(
      `The posting asks for ${yearsAsk[1]}+ years of experience — your CV does not state that number. Do not claim it.`
    );
  }

  // 3) Assemble the tailored resume: same facts, JD-relevant bullets first,
  //    a short summary naming the role, skills section trimmed to JD keywords
  //    that the CV actually evidences.
  const summarySection = cv.sections.find((s) => s.kind === 'summary');
  const summaryLine = summarySection
    ? summarySection.body.split('\n')[0]
    : `Applicant for ${job.title} at ${job.company}.`;
  // Word-boundary evidence check (containsSkill): a CV that says
  // "JavaScript" does NOT evidence "java", and "going" does not evidence
  // "go". Substring matching here used to put both on the SKILLS line
  // while the scorer flagged them missing — a self-contradicting packet.
  const evidencedSkills = jdKeys.filter((k) => containsSkill(cvText, k));
  const resumeLines: string[] = [];
  resumeLines.push(`TAILORED RESUME — ${job.title} at ${job.company}`);
  resumeLines.push('');
  resumeLines.push(summaryLine);
  resumeLines.push('');
  resumeLines.push('RELEVANT EXPERIENCE (reordered for this role — facts unchanged)');
  usedBullets.forEach((b) => resumeLines.push(`• ${b}`));
  if (evidencedSkills.length > 0) {
    resumeLines.push('');
    resumeLines.push(`SKILLS RELEVANT TO THIS ROLE: ${evidencedSkills.join(', ')}`);
  }
  resumeLines.push('');
  resumeLines.push('FULL CV');
  resumeLines.push(cvText);
  const resume_text = resumeLines.join('\n');

  // 4) Cover letter from templates using only CV facts (never invented).
  // The match sentence names skills ONLY as "appears in my CV" — never as
  // an experience claim ("led development of…") — and every named skill
  // has its verbatim CV line in `evidence` (shown in the Tracker), so a
  // reader can check each claim against its source.
  const name = (cv.sections.find((s) => s.kind === 'summary')?.body.match(/^[A-Z][a-z]+ [A-Z][a-z]+/)?.[0]) || 'Applicant';
  const topMatched = score.matched.slice(0, 3);
  const matchSentence =
    topMatched.length > 0
      ? `Your posting asks for ${topMatched.join(', ')} — each of these appears in my CV, and the evidence for every claim in this packet is listed alongside it.`
      : `Your posting's requirements are listed with this packet, with any gaps flagged separately rather than claimed.`;
  const cover_letter = [
    `Dear ${job.company} hiring team,`,
    '',
    `I am applying for the ${job.title} role. ${matchSentence}`,
    '',
    `Most relevant from my background:`,
    ...usedBullets.slice(0, 3).map((b) => `• ${b}`),
    '',
    flagged_claims.length > 0
      ? `I am upfront about the gaps: ${flagged_claims.length} requirement(s) in your posting are not yet evidenced in my CV, and I have listed them separately rather than claiming them.`
      : `Your posting's requirements line up with my experience, and I have kept every claim in this letter tied to my CV.`,
    '',
    `Thank you for considering my application. I would welcome the chance to discuss the role.`,
    '',
    `${name}`,
  ].join('\n');

  return { resume_text, cover_letter, flagged_claims, used_bullets: usedBullets, evidence: evidenceFor(cv, job), ats: atsCheck(resume_text, job) };
}

/** Interview prep drawn from the JD + the user's real experience only. */
export function buildInterviewPrep(cv: MasterCv, job: Job): import('./types').InterviewPrep {
  const jdText = htmlToText(job.description || '');
  const jdKeys = jdKeywords(job.description || '');
  const bullets = splitBullets(cv.raw_text);
  // NEVER ask about a JD skill the CV does not evidence (28 Dec user
  // test: the prep asked "How have you used go in real work?" — the JD
  // only contained the verb "go" and the CV had no Go at all). The skill
  // question comes from skills the CV actually evidences; with none, it
  // stays general instead of inventing a strength. A role noun
  // ("video editor") reads as "your experience as a …", not "used …".
  const evidenced = jdKeys.filter((k) => containsSkill(cv.raw_text, k));
  const qSkill = evidenced[0] ?? null;
  const skillQuestion = qSkill
    ? /editor|developer|designer|manager|engineer|analyst/i.test(qSkill)
      ? `Tell us about your experience as a ${qSkill} — what did you actually do?`
      : `How have you used ${qSkill} in real work?`
    : `How have you used your core skills in real work?`;
  const questions = [
    { q: `Tell us about yourself — and why ${job.title} at ${job.company}?`, why: 'Opener in almost every interview.', star_hint: 'Use 2–3 CV facts, end on why this role.' },
    {
      q: skillQuestion,
      why: qSkill ? 'Directly from the posting — and evidenced in your CV.' : 'Your CV does not evidence one standout skill from this posting, so this stays general.',
      star_hint: 'Pick one CV bullet and tell it as a STAR story.',
    },
    { q: `What is the hardest problem you solved in your last role?`, why: 'Tests depth, not buzzwords.', star_hint: 'Situation → Task → Action → Result, with numbers from your CV.' },
    { q: `What would you do in your first 30 days here?`, why: 'Shows you read the posting.', star_hint: 'Tie each step to a requirement in the JD.' },
    { q: `What is a weakness or a gap in your experience for this role?`, why: 'They will probe the gaps — own them first.', star_hint: 'Name the gap honestly, then what you are doing about it.' },
  ];
  const star_stories = bullets.slice(0, 3).map((b) => ({ situation: b, source: 'Your CV' }));
  return {
    questions,
    star_stories,
    company_notes: `Research ${job.company} before the call: what they do, recent news, and who interviews. The referral panel has the public links.`,
  };
}
