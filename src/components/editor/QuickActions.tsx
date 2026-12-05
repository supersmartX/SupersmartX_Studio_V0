'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

export interface QuickAction {
  id: string;
  label: string;
  hint?: string;
  run: () => void;
}

/**
 * Searchable action launcher. Every action is supplied by VideoEditor and maps
 * to a real, already-implemented engine operation — the launcher only finds
 * and runs them. Actions that do not exist in the engine are never listed.
 */
export function QuickActions({ actions }: { actions: QuickAction[] }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    inputRef.current?.focus();
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter((a) => `${a.label} ${a.hint ?? ''}`.toLowerCase().includes(q));
  }, [actions, query]);

  const runAndClose = (action: QuickAction) => {
    setOpen(false);
    setQuery('');
    action.run();
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className="rounded-lg border border-border-subtle bg-surface px-2 py-1 text-[11px] font-medium text-text-secondary transition-colors hover:border-border-strong hover:text-text-primary"
      >
        ✦ Actions
      </button>
      {open && (
        <div
          className="absolute bottom-full left-1/2 z-40 mb-2 w-72 -translate-x-1/2 overflow-hidden rounded-xl border border-border-strong bg-surface shadow-2xl shadow-black/40"
          role="listbox"
          aria-label="Quick actions"
          data-testid="quick-actions-menu"
        >
          <div className="border-b border-border-default p-2">
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search actions…"
              aria-label="Search actions"
              className="w-full rounded-lg border border-border-default bg-canvas px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus:border-accent focus:outline-none"
            />
          </div>
          <ul className="max-h-64 overflow-auto py-1 custom-scrollbar">
            {filtered.map((action) => (
              <li key={action.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  onClick={() => runAndClose(action)}
                  className="flex w-full flex-col items-start px-3 py-2 text-left transition-colors hover:bg-hover"
                >
                  <span className="text-xs font-medium text-text-primary">{action.label}</span>
                  {action.hint && <span className="text-[10px] text-text-muted">{action.hint}</span>}
                </button>
              </li>
            ))}
            {filtered.length === 0 && (
              <li className="px-3 py-3 text-xs text-text-muted">No actions match “{query}”.</li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
