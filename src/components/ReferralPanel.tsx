// Referral finder panel — public profiles only, drafts only, user sends.
// No invented names, no verified emails (those are paid services).
// For obscure companies the honest empty state is shown.

import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import type { Job } from '../lib/types';
import { referralLinks, outreachDraft, isObscureCompany } from '../lib/referral';

interface Props {
  jobId: string | null;
  userName: string;
  onClose: () => void;
}

export default function ReferralPanel({ jobId, userName, onClose }: Props) {
  const [job, setJob] = useState<Job | null>(null);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    if (!jobId) return;
    supabase
      .from('jobs')
      .select('*')
      .eq('id', jobId)
      .single()
      .then(({ data }) => {
        if (data) {
          const j = data as Job;
          setJob(j);
          setDraft(outreachDraft(j, userName, ''));
        }
      });
  }, [jobId, userName]);

  if (!jobId) return null;
  const links = job ? referralLinks(job) : null;

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-start justify-center p-4 overflow-y-auto z-50" onClick={onClose}>
      <div className="glass-strong rounded-2xl p-6 max-w-xl w-full my-8" onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-between items-start">
          <h3 className="text-lg font-bold">Referral finder</h3>
          <button className="btn-ghost text-sm" onClick={onClose}>Close</button>
        </div>
        {!job && <p className="text-dim text-sm mt-3">Loading job…</p>}
        {job && (
          <>
            <p className="text-dim text-sm mt-2">
              {job.title} at {job.company}
            </p>
            {isObscureCompany(job) ? (
              <p className="text-sm mt-4 bg-amber-500/10 border border-amber-400/30 rounded-xl p-3">
                This company has a small public footprint — no hiring-manager contact could be found from public
                sources, and we will not invent one. Use the links below to check directly.
              </p>
            ) : (
              <p className="text-sm mt-4">
                Public contacts only — open the links, find the right person, and send the message yourself. Nothing
                is sent automatically, and no LinkedIn automation is used.
              </p>
            )}
            {links && (
              <ul className="mt-4 space-y-2 text-sm">
                <li>
                  <a className="underline" style={{ color: 'var(--accent)' }} href={links.hiringManagerSearch} target="_blank" rel="noreferrer">
                    Search LinkedIn: hiring manager at {job.company}
                  </a>
                </li>
                <li>
                  <a className="underline" style={{ color: 'var(--accent)' }} href={links.recruiterSearch} target="_blank" rel="noreferrer">
                    Search LinkedIn: recruiter / talent acquisition at {job.company}
                  </a>
                </li>
                <li>
                  <a className="underline" style={{ color: 'var(--accent)' }} href={links.teamSearch} target="_blank" rel="noreferrer">
                    Search LinkedIn: {job.title} team at {job.company}
                  </a>
                </li>
                <li>
                  <a className="underline" style={{ color: 'var(--accent)' }} href={links.linkedInCompany} target="_blank" rel="noreferrer">
                    {job.company} on LinkedIn
                  </a>
                </li>
              </ul>
            )}
            <h4 className="font-semibold mt-6 mb-2">Outreach draft (edit it, then you send it)</h4>
            <textarea className="input h-40" value={draft} onChange={(e) => setDraft(e.target.value)} />
            <button
              className="btn-ghost text-sm mt-3"
              onClick={() => {
                navigator.clipboard.writeText(draft);
              }}
            >
              Copy draft
            </button>
          </>
        )}
      </div>
    </div>
  );
}
