// Voice commands (Web Speech API). Chrome/Edge for the microphone;
// everywhere else the typed fallback in the voice panel is used.
// Review-before-send holds: voice NEVER auto-submits anything — it only
// opens things, reads them aloud, or prepares a draft for review.

export const VOICE_LANGUAGES: { code: string; label: string }[] = [
  { code: 'auto', label: 'Auto-detect (browser language)' },
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'bn-BD', label: 'Bangla (Bangladesh)' },
  { code: 'bn-IN', label: 'Bangla (India)' },
  { code: 'hi-IN', label: 'Hindi' },
  { code: 'ur-PK', label: 'Urdu' },
  { code: 'es-ES', label: 'Spanish (Spain)' },
  { code: 'es-MX', label: 'Spanish (Mexico)' },
  { code: 'fr-FR', label: 'French' },
  { code: 'de-DE', label: 'German' },
  { code: 'pt-BR', label: 'Portuguese (Brazil)' },
  { code: 'pt-PT', label: 'Portuguese (Portugal)' },
  { code: 'it-IT', label: 'Italian' },
  { code: 'nl-NL', label: 'Dutch' },
  { code: 'ru-RU', label: 'Russian' },
  { code: 'uk-UA', label: 'Ukrainian' },
  { code: 'pl-PL', label: 'Polish' },
  { code: 'tr-TR', label: 'Turkish' },
  { code: 'ar-SA', label: 'Arabic (Saudi Arabia)' },
  { code: 'ar-EG', label: 'Arabic (Egypt)' },
  { code: 'fa-IR', label: 'Persian' },
  { code: 'zh-CN', label: 'Chinese (Mandarin, simplified)' },
  { code: 'zh-TW', label: 'Chinese (Mandarin, traditional)' },
  { code: 'ja-JP', label: 'Japanese' },
  { code: 'ko-KR', label: 'Korean' },
  { code: 'vi-VN', label: 'Vietnamese' },
  { code: 'th-TH', label: 'Thai' },
  { code: 'id-ID', label: 'Indonesian' },
  { code: 'ms-MY', label: 'Malay' },
  { code: 'tl-PH', label: 'Filipino' },
  { code: 'ta-IN', label: 'Tamil' },
  { code: 'te-IN', label: 'Telugu' },
  { code: 'mr-IN', label: 'Marathi' },
  { code: 'pa-IN', label: 'Punjabi' },
  { code: 'gu-IN', label: 'Gujarati' },
  { code: 'kn-IN', label: 'Kannada' },
  { code: 'ml-IN', label: 'Malayalam' },
  { code: 'ne-NP', label: 'Nepali' },
  { code: 'si-LK', label: 'Sinhala' },
  { code: 'sv-SE', label: 'Swedish' },
  { code: 'da-DK', label: 'Danish' },
  { code: 'fi-FI', label: 'Finnish' },
  { code: 'nb-NO', label: 'Norwegian' },
  { code: 'cs-CZ', label: 'Czech' },
  { code: 'hu-HU', label: 'Hungarian' },
  { code: 'ro-RO', label: 'Romanian' },
  { code: 'el-GR', label: 'Greek' },
  { code: 'he-IL', label: 'Hebrew' },
];

export type VoiceIntent =
  | { type: 'find-jobs' }
  | { type: 'tailor-best' }
  | { type: 'read-top' }
  | { type: 'filter-strong' }
  | { type: 'open'; section: string }
  | { type: 'gmail-check' }
  | { type: 'referral' }
  | { type: 'unknown'; raw: string };

/** Parse a transcript (English + Roman Bangla) into an intent. */
export function parseVoiceCommand(raw: string): VoiceIntent {
  const t = raw.toLowerCase().trim();
  if (/gmail|inbox|reply|check.*mail/.test(t)) return { type: 'gmail-check' };
  if (/referral|hiring manager|contact/.test(t)) return { type: 'referral' };
  if (/tailor|best match|resume.*(best|top)|cover letter/.test(t)) return { type: 'tailor-best' };
  if (/read|top matches|best jobs|show.*top/.test(t)) return { type: 'read-top' };
  if (/strong|good matches|filter/.test(t)) return { type: 'filter-strong' };
  if (/find|search|new jobs|refresh/.test(t)) return { type: 'find-jobs' };
  const sectionMatch = t.match(/open (dashboard|tracker|profile|cv|pricing|settings|review)/);
  if (sectionMatch) return { type: 'open', section: sectionMatch[1] };
  return { type: 'unknown', raw };
}

export function speak(text: string, lang: string): void {
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang === 'auto' ? navigator.language : lang;
  window.speechSynthesis.speak(u);
}

export function speechRecognitionSupported(): boolean {
  return typeof window !== 'undefined' && ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);
}
