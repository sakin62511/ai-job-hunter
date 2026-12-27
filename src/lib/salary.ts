// Salary display: listed salary when the posting has one, otherwise a
// MARKET ESTIMATE — always labelled "Market est.", never presented as a
// verified offer. Ranges below are broad US market ranges by role family
// (full-time, remote-friendly, 2025–2026 market) used only as a planning
// guide; the UI links out to Levels.fyi / Glassdoor for verification.

import type { SalaryInfo } from './types';
import { roleFamily } from './skills';

// Broad annual USD ranges by role family. Labelled estimates, not data.
const MARKET_RANGES: Record<string, [number, number]> = {
  'Software Engineering': [90000, 160000],
  'Data & AI': [95000, 165000],
  'Design': [70000, 130000],
  'Product': [95000, 155000],
  'Marketing': [60000, 120000],
  'Sales': [55000, 110000],
  'Support & Success': [45000, 85000],
  'Operations': [60000, 110000],
  'Finance': [65000, 120000],
  'General': [50000, 100000],
};

export function parseSalary(raw: string | null): { min: number | null; max: number | null; currency: string | null } {
  if (!raw) return { min: null, max: null, currency: null };
  // Decimal comma ("$35,3k" = $35.3k): a comma followed by 1–2 digits
  // before a "k", a dash or the end is a decimal point, not a thousands
  // separator. Convert it first, then strip the remaining (thousands)
  // commas — without this "$35,3k" parsed as $353,000.
  const normalized = raw
    .replace(/(\d),(\d{1,2})(?=\s*k\b|\s*(?:-|–|—)\s*|\s*$)/g, '$1.$2')
    .replace(/,/g, '');
  const nums = normalized.match(/(\d+(?:\.\d+)?)\s*k?/gi) || [];
  const values = nums
    .map((n) => {
      const v = parseFloat(n);
      return /k/i.test(n) ? v * 1000 : v;
    })
    .filter((v) => v >= 1000);
  if (values.length === 0) return { min: null, max: null, currency: null };
  const currency = /\$|usd/i.test(raw) ? 'USD' : /£|gbp/i.test(raw) ? 'GBP' : /€|eur/i.test(raw) ? 'EUR' : 'USD';
  return { min: Math.min(...values), max: Math.max(...values), currency };
}

export function salaryInfo(job: {
  title: string;
  description: string;
  salary_raw: string | null;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  company: string;
}): SalaryInfo {
  if (job.salary_raw || (job.salary_min && job.salary_max)) {
    return {
      listed: job.salary_raw ?? `$${job.salary_min?.toLocaleString()} – $${job.salary_max?.toLocaleString()}`,
      estimate_min: null,
      estimate_max: null,
      currency: job.salary_currency ?? 'USD',
      label: 'Listed',
      source_url: null,
    };
  }
  const family = roleFamily(job.title, job.description);
  const [lo, hi] = MARKET_RANGES[family] ?? MARKET_RANGES['General'];
  const q = encodeURIComponent(`${job.title} salary`);
  return {
    listed: null,
    estimate_min: lo,
    estimate_max: hi,
    currency: 'USD',
    label: 'Market est.',
    source_url: `https://www.levels.fyi/t/jobs?search=${q}`,
  };
}

export function formatSalary(info: SalaryInfo): string {
  if (info.listed) {
    // Listed salaries come verbatim from the posting and are often
    // malformed ("$35,3k- $52k", "Full-time" ranges, missing spaces) —
    // normalise through the parser so the card never shows the raw
    // string. Unparseable strings fall back to a cleaned-up raw form.
    const p = parseSalary(info.listed);
    if (p.min && p.max) {
      const sym = p.currency === 'GBP' ? '£' : p.currency === 'EUR' ? '€' : '$';
      return `${sym}${p.min.toLocaleString()} – ${sym}${p.max.toLocaleString()}`;
    }
    if (p.min) {
      const sym = p.currency === 'GBP' ? '£' : p.currency === 'EUR' ? '€' : '$';
      return `${sym}${p.min.toLocaleString()}+`;
    }
    return info.listed.replace(/\s*[-–—]\s*/g, ' – ').replace(/\s+/g, ' ').trim();
  }
  if (info.estimate_min && info.estimate_max) {
    return `$${info.estimate_min.toLocaleString()} – $${info.estimate_max.toLocaleString()} / yr (${info.label})`;
  }
  return 'Not listed';
}
