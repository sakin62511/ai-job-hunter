// Command palette (Cmd/Ctrl+K) — the 2026 premium signature: keyboard-first
// navigation. Jump to any tab, refresh the feed, or flip the theme without
// touching the mouse. Pure navigation + existing actions; no data logic here.

import { useEffect, useMemo, useRef, useState } from 'react';

export interface PaletteAction {
  id: string;
  label: string;
  hint: string;
  run: () => void;
}

export default function CommandPalette({
  actions,
  onClose,
}: {
  actions: PaletteAction[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter((a) => `${a.label} ${a.hint}`.toLowerCase().includes(q));
  }, [query, actions]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    setActive(0);
  }, [query]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, filtered.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const a = filtered[active];
      if (a) {
        a.run();
        onClose();
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  }

  return (
    <div className="cmdk-overlay" onClick={onClose} role="dialog" aria-label="Quick actions">
      <div className="cmdk-panel glass-sheet" onClick={(e) => e.stopPropagation()}>
        <input
          ref={inputRef}
          className="cmdk-input"
          placeholder="Type a command — Matches, Tracker, CV Builder…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          aria-label="Search commands"
        />
        <div className="cmdk-list">
          {filtered.length === 0 && <p className="text-dim text-sm px-3 py-2">No matching command.</p>}
          {filtered.map((a, i) => (
            <button
              key={a.id}
              className={`cmdk-item ${i === active ? 'cmdk-item-active' : ''}`}
              onMouseEnter={() => setActive(i)}
              onClick={() => {
                a.run();
                onClose();
              }}
            >
              <span>{a.label}</span>
              <span className="text-dim ml-auto">{a.hint}</span>
            </button>
          ))}
        </div>
        <p className="text-dim text-xs px-4 py-2.5" style={{ borderTop: '1px solid var(--border)' }}>
          ↑↓ to move · Enter to run · Esc to close
        </p>
      </div>
    </div>
  );
}
