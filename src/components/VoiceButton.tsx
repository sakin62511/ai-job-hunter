// Floating voice button — Web Speech API, 47 languages + auto-detect.
// Commands: find jobs, tailor best match, read top matches, filter strong,
// open sections, Gmail check, referral. Voice NEVER auto-submits anything:
// every voice action ends in a review step or a read-out.

import { useRef, useState } from 'react';
import { VOICE_LANGUAGES, parseVoiceCommand, speak, speechRecognitionSupported } from '../lib/voice';
import type { VoiceIntent } from '../lib/voice';

interface Props {
  lang: string;
  onLangChange: (lang: string) => void;
  onIntent: (intent: VoiceIntent) => void;
  onReadTop: () => Promise<string>;
}

export default function VoiceButton({ lang, onLangChange, onIntent, onReadTop }: Props) {
  const [open, setOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [lastHeard, setLastHeard] = useState('');
  const [typed, setTyped] = useState('');
  const recRef = useRef<unknown>(null);

  async function handleIntent(raw: string) {
    setLastHeard(raw);
    const intent = parseVoiceCommand(raw);
    if (intent.type === 'read-top') {
      speak(await onReadTop(), lang);
    } else if (intent.type === 'unknown') {
      speak('I did not understand that. Try: find jobs, tailor the best match, or read the top matches.', lang);
    }
    onIntent(intent);
  }

  function startListening() {
    if (!speechRecognitionSupported()) {
      setLastHeard('Voice input is not supported in this browser — use the typed command below (Chrome/Edge support the mic).');
      return;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    const rec = new SR();
    rec.lang = lang === 'auto' ? navigator.language : lang;
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e: { results: { transcript: string }[][] }) => {
      const transcript = e.results[0][0].transcript;
      setListening(false);
      handleIntent(transcript);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  }

  return (
    <>
      <button
        onClick={() => setOpen((v) => !v)}
        className="fixed bottom-5 right-5 z-40 w-14 h-14 rounded-full shadow-xl flex items-center justify-center text-2xl"
        style={{ background: 'linear-gradient(135deg,#0a66c2,#38bdf8)' }}
        aria-label="Voice commands"
        title="Voice commands"
      >
        🎙
      </button>

      {open && (
        <div className="fixed bottom-24 right-5 z-40 glass-strong rounded-2xl p-4 w-80 max-w-[calc(100vw-2.5rem)]">
          <h3 className="font-bold">Voice commands</h3>
          <p className="text-dim text-xs mt-1">
            47 languages + auto-detect. Voice never submits anything — it only finds, reads, or prepares drafts for
            your review.
          </p>
          <select className="input mt-3 text-sm" value={lang} onChange={(e) => onLangChange(e.target.value)}>
            {VOICE_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
          <button className="btn-primary w-full mt-3" onClick={startListening} disabled={listening}>
            {listening ? 'Listening…' : 'Tap & speak'}
          </button>
          <div className="flex gap-2 mt-2">
            <input
              className="input text-sm"
              placeholder="Or type a command…"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && typed.trim()) {
                  handleIntent(typed);
                  setTyped('');
                }
              }}
            />
          </div>
          {lastHeard && <p className="text-xs mt-3 text-dim">Heard: “{lastHeard}”</p>}
          <p className="text-xs mt-2 text-dim">
            Try: “find jobs” · “tailor the best match” · “read the top matches” · “filter strong matches” · “Gmail
            check করো” · “referral খুঁজো”
          </p>
        </div>
      )}
    </>
  );
}
