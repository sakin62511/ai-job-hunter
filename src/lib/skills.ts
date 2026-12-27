// Skill lexicon for the deterministic match-score + ATS engines.
// Deliberately a *lexicon*, not a model: every matched/missing reason the
// user sees comes from this list, so scores are explainable. Covers the
// role families the product targets first (engineering, data, design,
// product, marketing, sales, support, ops, finance).
//
// BRITISH SPELLINGS: the test CV writes "colour grading" — both spellings
// are listed so a CV is never scored down for its spelling.

export const SKILLS: string[] = [
  // Engineering
  'javascript', 'typescript', 'python', 'java', 'go', 'golang', 'rust', 'ruby', 'php', 'c++', 'c#', 'swift', 'kotlin',
  'react', 'vue', 'angular', 'next.js', 'node.js', 'express', 'django', 'flask', 'laravel', 'rails', 'spring', 'fastapi',
  'html', 'css', 'tailwind', 'sass', 'graphql', 'rest api', 'rest', 'api design', 'microservices', 'docker', 'kubernetes',
  'aws', 'gcp', 'azure', 'terraform', 'ci/cd', 'github actions', 'jenkins', 'linux', 'sql', 'postgresql', 'mysql', 'mongodb',
  'redis', 'elasticsearch', 'firebase', 'supabase', 'git', 'testing', 'jest', 'cypress', 'playwright', 'tdd',
  'agile', 'scrum', 'devops', 'system design', 'data structures', 'algorithms', 'security', 'oauth', 'websockets',
  // Data / AI
  'machine learning', 'deep learning', 'nlp', 'llm', 'prompt engineering', 'data analysis', 'data science', 'pandas',
  'numpy', 'tensorflow', 'pytorch', 'scikit-learn', 'spark', 'airflow', 'dbt', 'snowflake', 'bigquery', 'tableau',
  'power bi', 'excel', 'statistics', 'a/b testing', 'etl', 'data engineering', 'computer vision',
  // Design
  'figma', 'sketch', 'adobe xd', 'photoshop', 'illustrator', 'ui design', 'ux design', 'ux research', 'prototyping',
  'design systems', 'user research', 'wireframing', 'interaction design', 'motion design', 'video editing', 'video editor',
  'premiere pro', 'premiere', 'after effects', 'capcut', 'davinci resolve', 'da vinci resolve', 'final cut pro',
  'filmora', 'short-form video', 'video production', 'motion graphics', 'color grading', 'colour grading',
  'color correction', 'colour correction', 'captions', 'subtitles',
  'content creation', 'canva', 'branding',
  // Product / PM
  'product management', 'roadmap', 'user stories', 'product strategy', 'stakeholder management', 'prioritization',
  'jira', 'confluence', 'notion', 'analytics', 'mixpanel', 'amplitude', 'google analytics', 'seo', 'growth',
  // Marketing / sales / support
  'content marketing', 'social media', 'email marketing', 'copywriting', 'paid ads', 'google ads', 'meta ads',
  'hubspot', 'salesforce', 'crm', 'lead generation', 'cold outreach', 'customer support', 'zendesk', 'intercom',
  'sales', 'account management', 'negotiation', 'public speaking', 'community management',
  // Ops / finance / general
  'project management', 'operations', 'process improvement', 'bookkeeping', 'accounting', 'quickbooks', 'financial analysis',
  'customer success', 'onboarding', 'documentation', 'technical writing', 'research', 'communication', 'leadership',
  'mentoring', 'cross-functional', 'remote work', 'time management', 'problem solving', 'critical thinking',
  // Languages
  'english', 'spanish', 'french', 'german', 'portuguese', 'bangla', 'hindi',
];

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Word-boundary skill check — the ONE place this rule lives. A plain
 * `text.includes(skill)` is wrong here: "java" matches "JavaScript" and
 * "go" matches "going"/"Google", so the tailor would claim skills the CV
 * never evidences (and the ATS would count them as matched) while the
 * scorer — which already uses this boundary rule — flags them missing.
 * Keep all three engines on this helper.
 *
 * Two words need more than a boundary, because they are also ordinary
 * English words (DeepSeek P0-1, 28 Dec user test: the interview prep
 * asked "How have you used go in real work?" — the JD only contained the
 * verb "go", and the cover letter asserted "cross-functional" from a
 * passing mention):
 *  - "go": the language is written capitalised ("Experience with Go");
 *    the verb is lowercase ("go to market", "ready to go"). Match only
 *    a capitalised standalone "Go".
 *  - "rest": the API is written in capitals ("REST APIs"); "rest" the
 *    English word is lowercase. Match only an all-caps "REST".
 */
export function containsSkill(text: string, skill: string): boolean {
  const lower = skill.toLowerCase();
  if (lower === 'go') return /\bGo\b/.test(text);
  if (lower === 'rest') return /\bREST\b/.test(text);
  const padded = ` ${text.toLowerCase()} `;
  const re = new RegExp(`(^|[^a-z0-9+#])${escapeRegExp(lower)}([^a-z0-9+#]|$)`, 'i');
  return re.test(padded);
}

/** Role-family keywords used to label a job for salary estimates. */
export const ROLE_FAMILIES: { family: string; keywords: string[] }[] = [
  { family: 'Software Engineering', keywords: ['engineer', 'developer', 'software', 'backend', 'frontend', 'full stack', 'full-stack', 'devops', 'sre', 'mobile'] },
  { family: 'Data & AI', keywords: ['data scientist', 'data analyst', 'machine learning', 'ml engineer', 'ai engineer', 'data engineer', 'analytics'] },
  { family: 'Design', keywords: ['designer', 'ux', 'ui', 'product design', 'graphic', 'motion', 'video editor'] },
  { family: 'Product', keywords: ['product manager', 'product owner', 'product lead'] },
  { family: 'Marketing', keywords: ['marketing', 'seo', 'content', 'growth', 'social media', 'copywriter'] },
  { family: 'Sales', keywords: ['sales', 'account executive', 'business development', 'sdr', 'bdr'] },
  { family: 'Support & Success', keywords: ['support', 'customer success', 'success manager', 'support engineer'] },
  { family: 'Operations', keywords: ['operations', 'project manager', 'program manager', 'operations manager'] },
  { family: 'Finance', keywords: ['finance', 'accountant', 'bookkeeper', 'financial'] },
];

export function roleFamily(title: string, description: string): string {
  const hay = `${title} ${description}`.toLowerCase();
  for (const rf of ROLE_FAMILIES) {
    if (rf.keywords.some((k) => hay.includes(k))) return rf.family;
  }
  return 'General';
}
