// Smoke test for the deterministic engines (no network, no Supabase).
// Run: npm run build && node_modules/.bin/esbuild scripts/smoke-test.ts
//   --bundle --platform=node --format=esm --outfile=/tmp/smoke-test.mjs
//   && node /tmp/smoke-test.mjs
// Exits non-zero on any failed assertion.

import { scoreJob, postingAge, sponsorshipSignal } from '../src/lib/scoring';
import { tailorPacket, atsCheck, buildInterviewPrep } from '../src/lib/tailoring';
import { salaryInfo, parseSalary } from '../src/lib/salary';
import { countNonLatin, cvMeaningfulLength } from '../src/lib/text';
import { checkPdf } from '../src/lib/pdf';
import { parseVoiceCommand } from '../src/lib/voice';
import { parseCvText, extractSkills } from '../src/lib/cv-parse';
import type { Job, MasterCv } from '../src/lib/types';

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

// Bare "Experience:" headings (label + colon, nothing after) must still
// route the lines that follow, not swallow the heading.
const colonHeadings = parseCvText('Arif Rahman\nExperience:\nFreelance Web Developer 2024–present — React.\nEducation:\nBSc Computer Science.');
check('colon headings still route sections', colonHeadings.find((s) => s.id === 'experience')!.body.includes('Freelance Web Developer') && colonHeadings.find((s) => s.id === 'education')!.body.includes('BSc'));

console.log('— voice intents —');
check('find jobs', parseVoiceCommand('find jobs for me').type === 'find-jobs');
check('tailor best', parseVoiceCommand('tailor the best match').type === 'tailor-best');
check('read top', parseVoiceCommand('read the top matches').type === 'read-top');
check('gmail check (Bangla)', parseVoiceCommand('Gmail check করো').type === 'gmail-check');
check('referral (Bangla)', parseVoiceCommand('Referral খুঁজো').type === 'referral');
check('unknown stays unknown', parseVoiceCommand('what is the weather').type === 'unknown');

console.log(failures === 0 ? '\nALL SMOKE TESTS PASSED' : `\n${failures} SMOKE TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
