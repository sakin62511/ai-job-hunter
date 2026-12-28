// Smoke test for the deterministic engines (no network, no Supabase).
// Run: npm run build && node_modules/.bin/esbuild scripts/smoke-test.ts
//   --bundle --platform=node --format=esm --outfile=/tmp/smoke-test.mjs
//   --define:import.meta.env.VITE_SUPABASE_URL='"https://placeholder.supabase.co"'
//   --define:import.meta.env.VITE_SUPABASE_ANON_KEY='"placeholder"'
//   && node /tmp/smoke-test.mjs
// (The defines are needed because src/lib/data.ts imports the Supabase
// client, which reads import.meta.env at module load.)
// Exits non-zero on any failed assertion.

import { scoreJob, postingAge, sponsorshipSignal } from '../src/lib/scoring';
import { tailorPacket, atsCheck, buildInterviewPrep, evidenceFor, packetEvidence } from '../src/lib/tailoring';
import { salaryInfo, parseSalary, formatSalary } from '../src/lib/salary';
import { sourceLabel } from '../src/lib/types';
import { countNonLatin, cvMeaningfulLength } from '../src/lib/text';
import { checkPdf } from '../src/lib/pdf';
import { parseVoiceCommand } from '../src/lib/voice';
import { parseCvText, extractSkills } from '../src/lib/cv-parse';
import { containsSkill } from '../src/lib/skills';
import { dedupeScores, mergeDismissed } from '../src/lib/data';
import type { Job, JobScore, MasterCv } from '../src/lib/types';

let failures = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    console.log(`  PASS ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const CV: MasterCv = {
  id: 'test',
  user_id: 'test',
  raw_text: [
    'SUMMARY',
    'Frontend Developer with 4 years of experience building React and TypeScript apps.',
    'EXPERIENCE',
    'Senior Frontend Developer, Acme Corp (2022–2026): Built a React + TypeScript dashboard used by 10,000 users; improved load time 40% with code splitting; led a team of 3 engineers.',
    'Frontend Developer, Beta Ltd (2020–2022): Shipped Vue.js features; wrote Jest and Cypress tests; worked with REST APIs and PostgreSQL.',
    'EDUCATION',
    'BSc Computer Science, University of Chittagong (2020)',
    'SKILLS',
    'React, TypeScript, JavaScript, Vue.js, Jest, Cypress, PostgreSQL, REST APIs, Docker, Git',
  ].join('\n'),
  sections: [],
  version: 1,
  updated_at: new Date().toISOString(),
};

const JOB: Job = {
  id: 'job1',
  source: 'remotive',
  external_id: 'remotive:1',
  title: 'Senior Frontend Engineer (React)',
  company: 'Acme',
  company_logo_url: null,
  location: 'Remote, USA',
  remote: true,
  category: 'Software Development',
  job_type: 'full_time',
  salary_raw: '$120k - $150k',
  salary_min: 120000,
  salary_max: 150000,
  salary_currency: 'USD',
  url: 'https://remotive.com/remote-jobs/software-dev/senior-frontend-engineer-react-1',
  description:
    'We are looking for a Senior Frontend Engineer with 5+ years of experience in React, TypeScript and JavaScript. ' +
    'You will own our dashboard, work with REST APIs and PostgreSQL, write Jest tests, and mentor engineers. ' +
    'Experience with Go and Kubernetes is a plus. We do not offer visa sponsorship.',
  tags: ['react', 'typescript'],
  published_at: new Date(Date.now() - 2 * 86400000).toISOString(),
  fetched_at: new Date().toISOString(),
};

console.log('— scoring —');
const s = scoreJob(CV.raw_text, JOB, ['Frontend Developer', 'React Developer']);
console.log(`  score=${s.score} band=${s.band} matched=[${s.matched.join(', ')}] missing=[${s.missing.join(', ')}]`);
check('score is 0-100', s.score >= 0 && s.score <= 100);
check('strong-ish score for a matching CV', s.score >= 60, `got ${s.score}`);
check('react/typescript matched', s.matched.includes('react') && s.matched.includes('typescript'));
check('go/kubernetes missing (not in CV)', s.missing.includes('go') || s.missing.includes('kubernetes'));
check('reasons present', s.reasons.length >= 2);
check('family detected', s.family === 'Software Engineering', s.family);

const weak = scoreJob('I am a chef with 10 years of cooking experience.', JOB, ['Chef']);
check('unrelated CV scores low (probably skip)', weak.score < 50 && weak.band === 'skip', `got ${weak.score}`);

console.log('— tailoring (never invents) —');
const packet = tailorPacket(CV, JOB, ['Frontend Developer']);
check('resume keeps real CV facts', packet.resume_text.includes('Acme Corp') && packet.resume_text.includes('10,000 users'));
check('no invented employer/skill in resume', !packet.resume_text.includes('Kubernetes engineer') && !/5\+ years of experience in Go/i.test(packet.resume_text));
check('flagged claims include go/kubernetes', packet.flagged_claims.some((f) => /go|kubernetes/i.test(f)), packet.flagged_claims.join(' | '));
check('cover letter present', packet.cover_letter.length > 200);
check('ATS score in range', packet.ats.score >= 0 && packet.ats.score <= 100);
check('ATS missing keywords listed', packet.ats.missing_keywords.length > 0);

console.log('— interview prep —');
const prep = buildInterviewPrep(CV, JOB);
check('5 prep questions', prep.questions.length === 5);
check('STAR stories come from the CV', prep.star_stories.length > 0 && prep.star_stories[0].source === 'Your CV');

console.log('— salary —');
const sal = salaryInfo(JOB);
check('listed salary shown', sal.label === 'Listed' && sal.listed === '$120k - $150k');
const noSalJob = { ...JOB, salary_raw: null, salary_min: null, salary_max: null, salary_currency: null };
const est = salaryInfo(noSalJob);
check('market estimate labelled, never as listed', est.label === 'Market est.' && est.estimate_min !== null && !!est.source_url);
check('parseSalary handles $75k - $95k', (() => { const p = parseSalary('$75k - $95k'); return p.min === 75000 && p.max === 95000; })());

console.log('— posting age / sponsorship —');
check('2 days ago', postingAge(JOB.published_at).label === '2 days ago');
check('bad date is Age unknown, never NaN', postingAge('not-a-date').label === 'Age unknown' && postingAge('not-a-date').days === null);
check('no-sponsorship detected', sponsorshipSignal(JOB.description) === 'no-sponsorship');

console.log('— PDF guards —');
const bangla = countNonLatin('আমি একজন ডেভেলপার। I am a developer.');
check('Bangla chars counted as non-Latin', bangla.count > 0, `count=${bangla.count}`);
check('near-empty CV blocked', checkPdf('Hi').ok === false);
check('real CV passes, no confirm needed', checkPdf(CV.raw_text).ok === true && checkPdf(CV.raw_text).needsConfirm === false);
check('Bangla CV needs confirm', checkPdf(CV.raw_text + '\nআমি বাংলা বলি।').needsConfirm === true);

console.log('— CV parsing (26 Dec fix) —');
const pasted = [
  'Arif Rahman — Junior Web Developer',
  'Experience',
  'Freelance Web Developer 2024–present — built 5 small business websites with React.',
  'Video Editor 2023–present — edited 100+ short-form videos.',
  'Education',
  'BSc in Computer Science (in progress), Dhaka.',
  'Skills: HTML, CSS, JavaScript, React, Node.js, Git, Figma, video editing.',
].join('\n');
const parsed = parseCvText(pasted);
const sec = (id: string) => parsed.find((s) => s.id === id)?.body ?? '';
check('experience section parsed', sec('experience').includes('Freelance Web Developer'));
check('education section parsed', sec('education').includes('BSc in Computer Science'));
check('skills section filled from lexicon', sec('skills').toLowerCase().includes('react') && sec('skills').toLowerCase().includes('javascript'));
check('summary is not the whole CV', !sec('summary').includes('Freelance Web Developer'));
const noHeadings = parseCvText('Jane Doe\nFrontend Developer 2022–present — React, TypeScript.\nBSc Computer Science, 2021.');
check('no-headings fallback keeps experience + education', noHeadings.find((s) => s.id === 'experience')!.body.includes('Frontend Developer') && noHeadings.find((s) => s.id === 'education')!.body.includes('BSc'));
check('extractSkills finds react + git', extractSkills('React, Git, Docker and Figma.').includes('react') && extractSkills('React, Git, Docker and Figma.').includes('git'));

// Flat one-line paste (26 Dec bug): inline "Label:" markers must split the
// single line into its own sections instead of dumping it into Education.
const flat = parseCvText('Arif Rahman — Junior Web Developer. Email: sakin62511+test@gmail.com. Location: Dhaka, Bangladesh (remote). Skills: HTML, CSS, JavaScript, React, Node.js, Git, Figma, video editing (CapCut, DaVinci Resolve). Experience: Freelance Web Developer 2024–present — built 5 small business websites with React. Video Editor 2023–present — edited 100+ short-form videos for Facebook pages. Education: BSc in Computer Science (in progress), Dhaka. Looking for: remote junior web developer or video editor roles.');
const fsec = (id: string) => flat.find((s) => s.id === id)?.body ?? '';
check('flat CV: summary non-empty, not the whole CV', fsec('summary').length > 0 && !fsec('summary').includes('Freelance Web Developer'));
check('flat CV: experience holds the jobs', fsec('experience').includes('Freelance Web Developer') && fsec('experience').includes('Video Editor'));
check('flat CV: education holds only the degree', fsec('education').includes('BSc in Computer Science') && !fsec('education').includes('Freelance Web Developer'));
check('flat CV: skills holds the list', fsec('skills').toLowerCase().includes('react') && fsec('skills').toLowerCase().includes('javascript'));
check('flat CV: email lands in links', fsec('links').includes('sakin62511+test@gmail.com'));

// Unlabelled flat one-line paste (§2.1): no "Label:" markers, no headings —
// split into sentences and classify EACH one instead of dumping the whole
// line into whichever section the first signal fires (Education, here).
const unlabelled = parseCvText('Arif Rahman Software Engineer with 3 years experience in JavaScript and React. Worked at XYZ Corp 2022 to 2024 building web apps. BSc in Computer Science from University of Dhaka 2018-2022.');
const usec = (id: string) => unlabelled.find((s) => s.id === id)?.body ?? '';
check('unlabelled flat: summary holds the intro', usec('summary').includes('Software Engineer with 3 years experience'));
check('unlabelled flat: experience holds the job sentence', usec('experience').includes('Worked at XYZ Corp'));
check('unlabelled flat: education holds only the degree sentence', usec('education').includes('BSc in Computer Science') && !usec('education').includes('XYZ Corp'));
check('unlabelled flat: skills from lexicon', usec('skills').toLowerCase().includes('javascript') && usec('skills').toLowerCase().includes('react'));
// Year-range-only variant: no degree anywhere, both job sentences are jobs.
const yearOnly = parseCvText('Worked at ABC Ltd 2019-2021 building dashboards. Then moved to DEF Inc 2021-2023 leading a team of four. Shipped 12 client projects.');
const ysec = (id: string) => yearOnly.find((s) => s.id === id)?.body ?? '';
check('year-range-only flat: both jobs in experience', ysec('experience').includes('ABC Ltd') && ysec('experience').includes('DEF Inc'));
check('year-range-only flat: education stays empty', ysec('education').length === 0);

// Short comma-mixed line (§2.1 follow-up): a degree mixed with a job title
// and skills on ONE short line must not dump the whole line into Education.
const commaMixed = parseCvText('Frontend Developer, BSc Computer Science 2021, React and JavaScript');
const csec = (id: string) => commaMixed.find((s) => s.id === id)?.body ?? '';
check('comma-mixed flat: education holds only the degree', csec('education').includes('BSc Computer Science') && !csec('education').includes('Frontend Developer'));
check('comma-mixed flat: job title lands in summary/experience', /Frontend Developer/.test(csec('summary')) || /Frontend Developer/.test(csec('experience')));
check('comma-mixed flat: skills from lexicon', csec('skills').toLowerCase().includes('react'));
// Bare trailing year folds onto the degree item, not a phantom job.
const bareYear = parseCvText('BSc in Computer Science, University of Dhaka, 2018-2022');
const bsec = (id: string) => bareYear.find((s) => s.id === id)?.body ?? '';
check('comma-mixed flat: bare year-range stays with the degree', bsec('education').includes('2018-2022') && bsec('experience').length === 0);

console.log('— word-boundary skill evidence (round-2 fix) —');
check('containsSkill: java NOT evidenced by JavaScript', !containsSkill('JavaScript developer', 'java'));
check('containsSkill: go NOT evidenced by going/Google', !containsSkill('I am going to Google', 'go'));
check('containsSkill: java evidenced by a real Java mention', containsSkill('Java and Spring Boot developer', 'java'));
check('containsSkill: go evidenced by Go', containsSkill('Built services in Go', 'go'));
check('containsSkill: c++ still matches', containsSkill('C++ and Rust', 'c++'));
const jsOnlyCv: MasterCv = {
  ...CV,
  raw_text: 'Frontend developer with 3 years building web apps with JavaScript and React. I am going to Google conferences to learn.',
  sections: parseCvText('Frontend developer with 3 years building web apps with JavaScript and React.'),
};
const javaJob: Job = { ...JOB, title: 'Java Developer', description: 'We need a Java developer with Go experience. Java and Go required.' };
const jsPacket = tailorPacket(jsOnlyCv, javaJob, ['Frontend Developer']);
const jsSkillsLine = jsPacket.resume_text.split('\n').find((l) => l.startsWith('SKILLS RELEVANT')) ?? '';
check('tailor: SKILLS line never claims Java from JavaScript', !/(^|, )java(,|$)/i.test(jsSkillsLine), jsSkillsLine);
check('tailor: SKILLS line never claims Go from "going"', !/(^|, )go(,|$)/i.test(jsSkillsLine), jsSkillsLine);
check('tailor: Java + Go still flagged as missing', jsPacket.flagged_claims.some((f) => /"java"/i.test(f)) && jsPacket.flagged_claims.some((f) => /"go"/i.test(f)));
const jsAts = atsCheck('JavaScript developer with React experience. Built web apps with JavaScript.', javaJob);
check('ats: java NOT matched from JavaScript', !jsAts.matched_keywords.includes('java'), JSON.stringify(jsAts.matched_keywords));
check('ats: java listed missing', jsAts.missing_keywords.includes('java'));

console.log('— DeepSeek P0 evidence (28 Dec user test) —');
// The test CV from the 28 Dec end-to-end test: video editor, CapCut /
// Premiere, short-form video, AI-assisted clipping, captions, colour
// grading (British spelling).
const TEST_CV: MasterCv = {
  id: 'test-cv',
  user_id: 'test',
  raw_text: [
    'SUMMARY',
    'Video Editor with 2 years of experience editing short-form video for Facebook pages.',
    'EXPERIENCE',
    'Video Editor, freelance (2024–present): Edited 100+ short-form videos in CapCut and Premiere Pro; added captions and colour grading; AI-assisted clipping to find the best moments.',
    'SKILLS',
    'CapCut, Premiere Pro, short-form video, captions, colour grading, video editing',
  ].join('\n'),
  sections: [],
  version: 1,
  updated_at: new Date().toISOString(),
};
const VIDEO_JOB: Job = {
  ...JOB,
  id: 'job-video',
  title: 'Short-form Video Editor',
  company: 'ClipCo',
  description:
    'We need a short-form video editor for our social channels. You will edit videos in CapCut and Premiere Pro, add captions, and handle colour grading for every cut. Remote, full-time.',
  tags: ['video editing'],
  salary_raw: null,
  salary_min: null,
  salary_max: null,
  salary_currency: null,
};
const MARKETING_JOB: Job = {
  ...JOB,
  id: 'job-mkt',
  title: 'Content Marketing Manager',
  company: 'MarketCo',
  description:
    'Own our content marketing for short-form video: plan the social media calendar, write copywriting briefs, run email marketing and SEO. Grow organic traffic.',
  tags: ['marketing'],
  salary_raw: null,
  salary_min: null,
  salary_max: null,
  salary_currency: null,
};
const DEV_JOB: Job = {
  ...JOB,
  id: 'job-dev',
  title: 'Backend Engineer (Go)',
  company: 'DevCo',
  description:
    'Build microservices in Go with PostgreSQL and Docker. Experience with Go and Kubernetes required. We are ready to go live next quarter.',
  tags: ['backend'],
  salary_raw: null,
  salary_min: null,
  salary_max: null,
  salary_currency: null,
};
const vidScore = scoreJob(TEST_CV.raw_text, VIDEO_JOB, ['Video Editor']);
const mktScore = scoreJob(TEST_CV.raw_text, MARKETING_JOB, ['Video Editor']);
const devScore = scoreJob(TEST_CV.raw_text, DEV_JOB, ['Video Editor']);
console.log(`  video=${vidScore.score} marketing=${mktScore.score} dev=${devScore.score}`);
check('P0-2: three jobs score differently (not a flat 13)', vidScore.score !== mktScore.score && mktScore.score !== devScore.score && vidScore.score !== devScore.score, `video=${vidScore.score} mkt=${mktScore.score} dev=${devScore.score}`);
check('P0-2: video job scores highest for a video CV', vidScore.score > mktScore.score && vidScore.score > devScore.score, `video=${vidScore.score}`);
check('P0-2: video job shows matched CV skills', vidScore.matched.includes('capcut') && vidScore.matched.includes('premiere') && vidScore.matched.includes('captions'), vidScore.matched.join(', '));
check('P0-2: colour grading matches despite British spelling', vidScore.matched.includes('colour grading'), vidScore.matched.join(', '));
check('P0-2: dev job shows go/kubernetes missing, not matched', devScore.missing.includes('go') && !devScore.matched.includes('go'), devScore.matched.join(', '));
const emptyScore = scoreJob('', VIDEO_JOB, ['Video Editor']);
check('P0-2: no CV means no score (never a fake 13)', emptyScore.score === 0 && /No CV/.test(emptyScore.reasons[0] ?? ''), `score=${emptyScore.score}`);

check("P0-1: 'go' the verb does not match the skill", !containsSkill('We are ready to go live next quarter.', 'go'));
check("P0-1: 'Go' the language still matches", containsSkill('Build microservices in Go with PostgreSQL.', 'go'));
check("P0-1: 'rest' the English word does not match", !containsSkill('the rest of the team will review it', 'rest'));
check("P0-1: 'REST' the API still matches", containsSkill('We use REST APIs daily.', 'rest'));
const ev = evidenceFor(TEST_CV, VIDEO_JOB);
check('P0-1: every matched skill traces to a CV line', ev.length > 0 && ev.every((e) => TEST_CV.raw_text.includes(e.source.replace('…', '')) && containsSkill(e.source, e.skill)), JSON.stringify(ev));
const devPacket = tailorPacket(TEST_CV, DEV_JOB, ['Video Editor']);
// Outside the job title itself, the letter must never name 'go': the
// fallback sentence names no skills at all when nothing is matched.
const letterNoTitle = devPacket.cover_letter.replace(/Backend Engineer \(Go\)/g, '');
check('P0-1: cover letter never asserts an unevidenced skill', !/\bgo\b/i.test(letterNoTitle), devPacket.cover_letter.split('\n')[2] ?? '');
check('P0-1: go is flagged, not claimed, for the dev job', devPacket.flagged_claims.some((f) => /"go"/i.test(f)));
const devPrep = buildInterviewPrep(TEST_CV, DEV_JOB);
check('P0-1: interview prep never asks about an unevidenced skill', !/\bgo\b/i.test(devPrep.questions[1].q), devPrep.questions[1].q);
const vidPrep = buildInterviewPrep(TEST_CV, VIDEO_JOB);
check('P0-1: interview prep asks about an evidenced skill when one exists', /capcut|premiere|captions|colour grading|video editor/i.test(vidPrep.questions[1].q), vidPrep.questions[1].q);

check('P3: decimal-comma salary parses ($35,3k = $35.3k)', (() => { const p = parseSalary('$35,3k - $52k'); return p.min === 35300 && p.max === 52000; })());
check('P3: listed salary normalises to $35,300 – $52,000', formatSalary({ listed: '$35,3k- $52k', estimate_min: null, estimate_max: null, currency: 'USD', label: 'Listed', source_url: null }) === '$35,300 – $52,000');
check('P3: $120k - $150k formats to $120,000 – $150,000', formatSalary(sal) === '$120,000 – $150,000');

console.log('— re-score dedupe + dismissed preservation (round-2 fix) —');
const dupScores = [
  { job_id: 'j1', cv_version: 1, score: 60, dismissed: false },
  { job_id: 'j1', cv_version: 2, score: 72, dismissed: true },
  { job_id: 'j2', cv_version: 1, score: 40, dismissed: false },
] as JobScore[];
const deduped = dedupeScores(dupScores);
check('dedupeScores: one row per job', deduped.length === 2, `got ${deduped.length}`);
check('dedupeScores: newest version wins', deduped.find((s) => s.job_id === 'j1')?.cv_version === 2 && deduped.find((s) => s.job_id === 'j1')?.score === 72);
const merged = mergeDismissed(
  [{ job_id: 'j1', dismissed: false }, { job_id: 'j2', dismissed: false }],
  [{ job_id: 'j1', dismissed: true }]
);
check('mergeDismissed: dismissed choice survives re-score', merged.find((r) => r.job_id === 'j1')?.dismissed === true);
check('mergeDismissed: non-dismissed stays non-dismissed', merged.find((r) => r.job_id === 'j2')?.dismissed === false);
const colonHeadings = parseCvText('Arif Rahman\nExperience:\nFreelance Web Developer 2024–present — React.\nEducation:\nBSc Computer Science.');
check('colon headings still route sections', colonHeadings.find((s) => s.id === 'experience')!.body.includes('Freelance Web Developer') && colonHeadings.find((s) => s.id === 'education')!.body.includes('BSc'));

console.log('— voice intents —');
check('find jobs', parseVoiceCommand('find jobs for me').type === 'find-jobs');
check('tailor best', parseVoiceCommand('tailor the best match').type === 'tailor-best');
check('read top', parseVoiceCommand('read the top matches').type === 'read-top');
check('gmail check (Bangla)', parseVoiceCommand('Gmail check করো').type === 'gmail-check');
check('referral (Bangla)', parseVoiceCommand('Referral খুঁজো').type === 'referral');
check('unknown stays unknown', parseVoiceCommand('what is the weather').type === 'unknown');

console.log('— Gap 1+2 follow-up (28 Dec re-test) —');
// The re-test's Freelance Writer job: a video-editor CV shares no lexicon
// skill with it, so matched is legitimately empty — the card must still
// SHOW the matched line (honest empty state), and the stored reasons must
// say so explicitly instead of silently omitting it.
const WRITER_JOB: Job = {
  ...JOB,
  id: 'job-writer',
  title: 'Freelance Writer',
  company: 'WordCo',
  description:
    'We need a freelance writer for long-form articles and blog posts. Excellent written communication and copywriting required; SEO basics a plus. Remote, part-time.',
  tags: ['writing'],
  salary_raw: null,
  salary_min: null,
  salary_max: null,
  salary_currency: null,
};
const writerScore = scoreJob(TEST_CV.raw_text, WRITER_JOB, ['Video Editor']);
check('Gap 1: writer job has no matched skills for a video CV', writerScore.matched.length === 0, writerScore.matched.join(', '));
check('Gap 1: empty matched is stated in the stored reasons', writerScore.reasons.some((r) => /^No skills from this posting appear in your CV/.test(r)), writerScore.reasons.join(' | '));
// Evening prefix fix (28 Dec): the old "No matched skills yet — " /
// "none yet — " prefixes must not survive anywhere in a stored reason.
check('Gap 1: old no-match prefixes are gone', !writerScore.reasons.some((r) => /No matched skills yet|none yet/.test(r)), writerScore.reasons.join(' | '));
// Midday nit fix (28 Dec): the reason bullet must use the same wording as
// the card's Matched line, so the two never disagree again.
check('Gap 1: no-match reason matches the Matched-line copy', writerScore.reasons.some((r) => /no skills from this posting appear in your CV/i.test(r)), writerScore.reasons.join(' | '));
check('Gap 1: writer job still flags communication as missing', writerScore.missing.includes('communication'), writerScore.missing.join(', '));
const writerPacket = tailorPacket(TEST_CV, WRITER_JOB, ['Video Editor']);
check('Gap 2: writer packet flags communication, never claims it', writerPacket.flagged_claims.some((f) => /"communication"/i.test(f)));
const writerEv = packetEvidence(TEST_CV, WRITER_JOB, writerPacket.used_bullets);
check('Gap 2: evidence covers the packet even with zero matched skills', writerEv.skills.length === 0 && writerEv.bullets.length === writerPacket.used_bullets.length && writerEv.bullets.length > 0, `skills=${writerEv.skills.length} bullets=${writerEv.bullets.length}`);
check('Gap 2: every bullet trace is a verbatim CV line', writerEv.bullets.every((b) => TEST_CV.raw_text.includes(b.source.replace('…', ''))), JSON.stringify(writerEv.bullets));
const vidPacket = tailorPacket(TEST_CV, VIDEO_JOB, ['Video Editor']);
const vidEv = packetEvidence(TEST_CV, VIDEO_JOB, vidPacket.used_bullets);
check('Gap 2: video job evidence has both skills and bullets', vidEv.skills.length > 0 && vidEv.bullets.length > 0, `skills=${vidEv.skills.length} bullets=${vidEv.bullets.length}`);
const emptyEv = packetEvidence(TEST_CV, DEV_JOB, []);
check('Gap 2: genuinely empty evidence stays empty (honest, not padded)', emptyEv.skills.length === 0 && emptyEv.bullets.length === 0);

console.log('— second source: Remote OK (28 Dec) —');
check('sourceLabel: remoteok reads Remote OK', sourceLabel('remoteok') === 'Remote OK');
check('sourceLabel: remotive stays Remotive', sourceLabel('remotive') === 'Remotive');
check('sourceLabel: ATS falls back to the board/company', sourceLabel('greenhouse', 'acme') === 'acme');
check('sourceLabel: manual reads Added by you', sourceLabel('manual') === 'Added by you');
const ROK_JOB: Job = {
  ...JOB,
  id: 'job-rok',
  source: 'remoteok',
  external_id: 'remoteok:1139538',
  title: 'Content Orchestrator',
  company: 'Mission Inbox',
  url: 'https://remoteOK.com/remote-jobs/remote-content-orchestrator-mission-inbox-1139538',
  description: 'Run all content for the company. Own the LinkedIn and X accounts, the content calendar, and ghostwriting for founders.',
  tags: ['content writing', 'marketing', 'saas'],
  salary_raw: null,
  salary_min: null,
  salary_max: null,
  salary_currency: null,
};
const rokScore = scoreJob(CV.raw_text, ROK_JOB, ['Frontend Developer', 'React Developer']);
check('remoteok job scores through the same engine', rokScore.score >= 0 && rokScore.score <= 100 && rokScore.reasons.length >= 1, `score=${rokScore.score}`);

console.log(failures === 0 ? '\nALL SMOKE TESTS PASSED' : `\n${failures} SMOKE TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
