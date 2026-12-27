// CV Builder — structured sections (experience / education / skills /
// links / summary), 3 templates (Classic / Modern / Compact), live preview,
// ATS-friendly PDF. Saving assembles the builder into the master CV and
// RE-SCORES all stored jobs (fault-fix: never silently blank scores).
// PDF: jsPDF core fonts are WinAnsi — non-Latin characters are dropped, so
// the export warns with a character count + confirm, and blocks near-empty CVs.

import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import type { CvSection, MasterCv, Profile } from '../lib/types';
import { assembleCvText, checkPdf, downloadCvPdf } from '../lib/pdf';
import { rescoreAll } from '../lib/data';
import { parseCvText } from '../lib/cv-parse';
// pdf.js for .pdf CV uploads (text extraction only, runs locally).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let pdfjs: any = null;
async function loadPdfJs() {
  if (!pdfjs) {
    pdfjs = await import('pdfjs-dist');
    const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
    pdfjs.GlobalWorkerOptions.workerSrc = worker;
  }
  return pdfjs;
}

type Template = 'Classic' | 'Modern' | 'Compact';

const DEFAULT_SECTIONS: CvSection[] = [
  { id: 'summary', kind: 'summary', title: 'Summary', body: '' },
  { id: 'experience', kind: 'experience', title: 'Experience', body: '' },
  { id: 'education', kind: 'education', title: 'Education', body: '' },
  { id: 'skills', kind: 'skills', title: 'Skills', body: '' },
  { id: 'links', kind: 'links', title: 'Links', body: '' },
];

interface Props {
  userId: string;
  profile: Profile;
  cv: MasterCv | null;
  onSaved: (cv: MasterCv) => void;
}

export default function CVBuilder({ userId, profile, cv, onSaved }: Props) {
  const [sections, setSections] = useState<CvSection[]>(cv?.sections ?? DEFAULT_SECTIONS);
  const [template, setTemplate] = useState<Template>('Classic');
  const [paste, setPaste] = useState('');
  const [showPaste, setShowPaste] = useState(!cv);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (cv) setSections(cv.sections);
  }, [cv]);

  const rawText = assembleCvText(sections);

  function updateSection(id: string, body: string) {
    setSections((prev) => prev.map((s) => (s.id === id ? { ...s, body } : s)));
  }

  /** Reorder sections (Move up / Move down). The order is part of the
   * saved CV: assembleCvText, the live preview and the PDF all render
   * sections in array order, so a reorder survives save + reload. */
  function moveSection(id: string, dir: -1 | 1) {
    setSections((prev) => {
      const idx = prev.findIndex((s) => s.id === id);
      const swap = idx + dir;
      if (idx < 0 || swap < 0 || swap >= prev.length) return prev;
      const next = [...prev];
      [next[idx], next[swap]] = [next[swap], next[idx]];
      return next;
    });
  }

  function fillFromPaste() {
    if (paste.trim().length < 50) {
      setNotice('Paste a bit more first — at least a few lines of experience.');
      return;
    }
    // Parse into real sections (headings + skill lexicon) — the old code
    // dumped the whole CV into Summary + Experience and left Skills and
    // Education empty.
    setSections(parseCvText(paste.trim()));
    setShowPaste(false);
    setNotice('Filled from your pasted CV — edit any section below, then save.');
  }

  async function handleFile(file: File) {
    try {
      let text = '';
      if (file.name.toLowerCase().endsWith('.pdf')) {
        const lib = await loadPdfJs();
        const buf = await file.arrayBuffer();
        const pdf = await lib.getDocument({ data: buf }).promise;
        const parts: string[] = [];
        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const content = await page.getTextContent();
          parts.push(content.items.map((it: { str?: string }) => it.str ?? '').join(' '));
        }
        text = parts.join('\n');
      } else {
        text = await file.text();
      }
      setPaste(text);
      setShowPaste(true);
      setNotice(`Read ${file.name} — review the text, then “Fill from pasted CV”.`);
    } catch (e) {
      setNotice(`Could not read that file: ${(e as Error).message}`);
    }
  }

  async function save() {
    setBusy(true);
    setNotice(null);
    try {
      const nextVersion = (cv?.version ?? 0) + 1;
      const { data, error } = await supabase
        .from('master_cvs')
        .upsert(
          { user_id: userId, raw_text: rawText, sections, version: nextVersion },
          { onConflict: 'user_id' }
        )
        .select()
        .single();
      if (error) throw new Error(error.message);
      const saved = data as MasterCv;
      // Re-score — never blank scores on a CV save. A re-score failure
      // must not masquerade as a failed save: the CV is already stored.
      let rescoreNote = '';
      try {
        const count = await rescoreAll(userId, saved, profile.target_roles);
        rescoreNote = ` Re-scored ${count} stored jobs against it.`;
      } catch (re) {
        rescoreNote = ` Re-score failed (${(re as Error).message}) — matches may be stale until the next refresh.`;
      }
      setNotice(`CV saved (version ${nextVersion}).${rescoreNote}`);
      onSaved(saved);
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function handlePdf() {
    const check = checkPdf(rawText);
    if (!check.ok) {
      setNotice(check.blockReason);
      return;
    }
    if (check.needsConfirm) {
      const ok = window.confirm(
        `Your CV contains ${check.nonLatinCount} non-Latin character(s) (e.g. “${check.nonLatinSample}”) that the PDF font cannot render — they will be DROPPED from the PDF. Your master CV keeps them. Download anyway?`
      );
      if (!ok) return;
    }
    downloadCvPdf({
      fullName: profile.full_name ?? 'Candidate',
      title: (profile.target_roles[0] ?? 'Job seeker'),
      sections,
      template,
      rawText,
    });
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div>
        <p className="eyebrow mb-1.5">Your master CV</p>
        <h2 className="font-display text-[28px] mb-4">CV Builder</h2>
        {notice && <p className="text-sm rounded-xl p-3 mb-4 break-words" style={{ background: 'var(--tint)', border: '1px solid var(--border)' }}>{notice}</p>}

        {showPaste && (
          <div className="glass rounded-2xl p-4 mb-4">
            <label className="text-sm font-semibold">Paste your CV — or upload a file (.pdf / .txt / .md)</label>
            <textarea className="input mt-2 h-40" placeholder="Paste your CV here…" value={paste} onChange={(e) => setPaste(e.target.value)} />
            <div className="flex flex-wrap gap-2 mt-3">
              <button className="btn-primary text-sm" onClick={fillFromPaste}>Fill from pasted CV</button>
              <label className="btn-ghost text-sm cursor-pointer">
                Upload file
                <input type="file" accept=".pdf,.txt,.md" className="hidden" onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])} />
              </label>
            </div>
          </div>
        )}
        {!showPaste && (
          <button className="btn-ghost text-sm mb-4" onClick={() => setShowPaste(true)}>
            Paste / upload a CV instead
          </button>
        )}

        {sections.map((s, i) => (
          <div key={s.id} className="glass rounded-2xl p-4 mb-3">
            <div className="flex items-center justify-between gap-2">
              <label className="text-sm font-semibold">{s.title}</label>
              <span className="flex gap-1">
                <button
                  type="button"
                  className="btn-ghost !py-1 !px-2 text-xs"
                  disabled={i === 0}
                  onClick={() => moveSection(s.id, -1)}
                  aria-label={`Move ${s.title} up`}
                  title={`Move ${s.title} up`}
                >
                  ↑ Up
                </button>
                <button
                  type="button"
                  className="btn-ghost !py-1 !px-2 text-xs"
                  disabled={i === sections.length - 1}
                  onClick={() => moveSection(s.id, 1)}
                  aria-label={`Move ${s.title} down`}
                  title={`Move ${s.title} down`}
                >
                  ↓ Down
                </button>
              </span>
            </div>
            <textarea className="input mt-2 h-28" value={s.body} onChange={(e) => updateSection(s.id, e.target.value)} placeholder={`Your ${s.title.toLowerCase()}…`} />
          </div>
        ))}

        <div className="flex flex-wrap gap-2 mt-4">
          <button className="btn-primary" disabled={busy} onClick={save}>
            {busy ? 'Saving + re-scoring…' : 'Save CV (re-scores all matches)'}
          </button>
          <select className="input !w-auto" value={template} onChange={(e) => setTemplate(e.target.value as Template)}>
            <option value="Classic">Classic template</option>
            <option value="Modern">Modern template</option>
            <option value="Compact">Compact template</option>
          </select>
          <button className="btn-ghost" onClick={handlePdf}>
            Download ATS-friendly PDF
          </button>
        </div>
        <p className="text-dim text-xs mt-3">
          PDF uses a standard font (WinAnsi): non-Latin characters are dropped from the PDF only — your master CV
          keeps them. Near-empty CVs cannot be exported.
        </p>
      </div>

      <div>
        <h3 className="font-bold mb-3">Live preview — {template}</h3>
        {/* Live preview — plain white card, NOT .glass: .glass paints
            var(--surface), which is dark in dark mode, so the dark text
            and dark-teal rules were unreadable there (28 Dec user test).
            Inline white wins in both themes. */}
        <div className="rounded-2xl p-6 min-h-[480px]" style={{ background: '#ffffff', color: '#0f172a', border: '1px solid #e2e8f0', boxShadow: '0 1px 3px rgb(0 0 0 / 0.08)' }}>
          <h4 className="text-xl font-bold">{profile.full_name ?? 'Your Name'}</h4>
          <p className="text-slate-500 text-sm">{profile.target_roles[0] ?? 'Target role'}</p>
          <hr className="my-4 border-[#0f766e]" />
          {sections.filter((s) => s.body.trim()).map((s) => (
            <div key={s.id} className="mb-4">
              <h5 className="font-bold text-[#101210] text-sm tracking-wide">{s.title.toUpperCase()}</h5>
              <p className="whitespace-pre-wrap text-sm mt-1">{s.body}</p>
            </div>
          ))}
          {sections.every((s) => !s.body.trim()) && <p className="text-slate-400 text-sm">Your preview appears here as you type.</p>}
        </div>
      </div>
    </div>
  );
}
