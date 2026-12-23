// CV PDF export (jsPDF, core Helvetica font).
// HONEST LIMIT, carried over from v7: jsPDF core fonts are WinAnsi —
// non-Latin characters (e.g. Bangla) are DROPPED from the PDF. The master
// CV text keeps them; the PDF warns with a character count and asks for
// confirmation, and blocks near-empty CVs. Never silently drop.

import { jsPDF } from 'jspdf';
import { countNonLatin, cvMeaningfulLength } from './text';
import type { CvSection } from './types';

export const MIN_CV_CHARS = 100;

export interface PdfCheck {
  ok: boolean;
  blockReason: string | null;
  nonLatinCount: number;
  nonLatinSample: string;
  needsConfirm: boolean;
}

export function checkPdf(cvText: string): PdfCheck {
  const { count, sample } = countNonLatin(cvText);
  const meaningful = cvMeaningfulLength(cvText);
  if (meaningful < MIN_CV_CHARS) {
    return {
      ok: false,
      blockReason: `This CV is near-empty (${meaningful} meaningful characters). Add your experience first — a near-empty PDF hurts more than it helps.`,
      nonLatinCount: count,
      nonLatinSample: sample,
      needsConfirm: false,
    };
  }
  return { ok: true, blockReason: null, nonLatinCount: count, nonLatinSample: sample, needsConfirm: count > 0 };
}

/** Render the CV into an ATS-friendly single-column PDF. */
export function downloadCvPdf(opts: {
  fullName: string;
  title: string;
  sections: CvSection[];
  template: 'Classic' | 'Modern' | 'Compact';
  rawText: string;
}): void {
  const { fullName, title, sections, template } = opts;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const margin = template === 'Compact' ? 40 : 56;
  const maxW = pageW - margin * 2;
  let y = margin;

  const ensureSpace = (needed: number) => {
    if (y + needed > doc.internal.pageSize.getHeight() - margin) {
      doc.addPage();
      y = margin;
    }
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(template === 'Compact' ? 17 : 20);
  doc.text(fullName || 'Your Name', margin, y);
  y += 22;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(80, 80, 80);
  doc.text(title || 'Target role', margin, y);
  doc.setTextColor(0, 0, 0);
  y += 18;
  doc.setDrawColor(0, 58, 155);
  doc.setLineWidth(1.5);
  doc.line(margin, y, pageW - margin, y);
  y += 20;

  for (const section of sections) {
    if (!section.body.trim()) continue;
    ensureSpace(60);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(template === 'Compact' ? 11 : 12);
    doc.setTextColor(0, 58, 155);
    doc.text(section.title.toUpperCase(), margin, y);
    doc.setTextColor(0, 0, 0);
    y += 16;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(template === 'Compact' ? 9.5 : 10.5);
    const lines = doc.splitTextToSize(section.body, maxW);
    for (const line of lines) {
      ensureSpace(16);
      doc.text(line, margin, y);
      y += 14;
    }
    y += 8;
  }

  doc.save(`cv-${(fullName || 'candidate').toLowerCase().replace(/\s+/g, '-')}.pdf`);
}

/** Assemble the master CV text from builder sections. */
export function assembleCvText(sections: CvSection[]): string {
  return sections
    .filter((s) => s.body.trim())
    .map((s) => `${s.title.toUpperCase()}\n${s.body.trim()}`)
    .join('\n\n');
}
