// Text helpers shared by scoring, tailoring, ATS and salary parsing.
// Pure functions — unit-tested in scripts/smoke-test.mjs.

const STOPWORDS = new Set(
  ('a,an,the,and,or,of,to,in,on,for,with,by,at,from,as,is,are,was,were,be,been,' +
    'we,you,your,our,they,their,he,she,it,its,this,that,these,those,will,can,' +
    'should,must,may,have,has,had,do,does,did,not,no,yes,if,then,than,so,' +
    'such,more,most,other,others,about,into,over,under,after,before,between,' +
    'through,during,each,any,all,both,per,via,etc,including,include,includes,' +
    'you\'ll,we\'re,it\'s,don\'t,can\'t,please,also,just,like,well,work,team,' +
    'role,company,join,us,looking,seeking,ideal,candidate,experience,years,' +
    'year,strong,excellent,good,great,ability,skills,skill,knowledge,passion,' +
    'fast,paced,environment,world,help,build,create,make,ensure,provide,' +
    'support,drive,lead,manage,develop,design,maintain,improve,deliver,' +
    'responsible,requirements,qualifications,responsibilities,benefits,' +
    'apply,applications,applicants,remote,full,time,part,job,position,' +
    'opportunity,location,based,within,across,high,level,degree,etc').split(',')
);

/** Strip HTML tags/entities to plain text (Remotive descriptions are HTML). */
export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&[a-z]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Lowercase word tokens, stopwords removed, min length 2. */
export function tokenize(text: string): string[] {
  return htmlToText(text)
    .toLowerCase()
    .replace(/[^a-z0-9+#./ -]/g, ' ')
    .split(/[\s,;:.()[\]{}"']+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

export function wordSet(text: string): Set<string> {
  return new Set(tokenize(text));
}

/** Count non-Latin (non WinAnsi) characters — jsPDF standard fonts drop them. */
export function countNonLatin(text: string): { count: number; sample: string } {
  let count = 0;
  const sampleChars: string[] = [];
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    // WinAnsi (cp1252) covers Latin-1 + a few extras; anything above U+00FF
    // (and outside the small cp1252 extras) will not render in jsPDF core fonts.
    const inWinAnsi = code <= 0xff || (code >= 0x20ac && code <= 0x20ac) || code === 0x2019 || code === 0x201c || code === 0x201d || code === 0x2013 || code === 0x2014 || code === 0x2022 || code === 0x2026;
    if (!inWinAnsi) {
      count++;
      if (sampleChars.length < 12) sampleChars.push(ch);
    }
  }
  return { count, sample: sampleChars.join('') };
}

/** Split CV raw text into lines/bullets for the tailoring engine. */
export function splitBullets(text: string): string[] {
  return text
    .split(/\n+/)
    .map((l) => l.replace(/^[-•*▪\s]+/, '').trim())
    .filter((l) => l.length > 3);
}

/** Rough "is this CV near-empty" check used before PDF export. */
export function cvMeaningfulLength(cvText: string): number {
  return tokenize(cvText).join(' ').length;
}
