'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useShell } from './ShellContext';
import { SHELL_NAV_ITEMS, type ShellNavItem } from './nav';
import { SearchIcon } from '@/components/icons';

type CommandItem = {
  id: string;
  label: string;
  description?: string;
  href?: string;
  onSelect?: () => void;
  group: 'Navigate' | 'Actions';
  keywords?: string[];
};

function navToCommand(item: ShellNavItem): CommandItem {
  return {
    id: `nav-${item.id}`,
    label: item.label,
    description: `Go to ${item.label}`,
    href: item.href,
    group: 'Navigate',
    keywords: [item.href, item.id],
  };
}

export function CommandBar() {
  const pathname = usePathname();
  const { commandBarOpen, closeCommandBar, toggleCommandBar, openCreateDialog, requestNavigation } = useShell();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (commandBarOpen) {
      restoreFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setQuery('');
      setActiveIndex(0);
      const id = requestAnimationFrame(() => inputRef.current?.focus());
      wasOpenRef.current = true;
      return () => cancelAnimationFrame(id);
    }
    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      const el = restoreFocusRef.current;
      restoreFocusRef.current = null;
      requestAnimationFrame(() => {
        if (el && el.isConnected) {
          el.focus();
          return;
        }
        const fallback = document.querySelector<HTMLElement>('button[aria-label="Open command bar"]');
        fallback?.focus();
      });
    }
  }, [commandBarOpen]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        const target = e.target as HTMLElement | null;
        const inCommandBar = !!target?.closest('[data-command-bar="true"]');
        if (!inCommandBar && (target?.isContentEditable || target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA')) {
          return;
        }
        e.preventDefault();
        toggleCommandBar();
      }
      if (e.key === 'Escape' && commandBarOpen) {
        e.preventDefault();
        closeCommandBar();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [commandBarOpen, closeCommandBar, toggleCommandBar]);

  const onDialogKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab') return;
    const root = dialogRef.current;
    if (!root) return;
    const focusable = Array.from(
      root.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => el.getAttribute('aria-hidden') !== 'true');
    if (focusable.length === 0) {
      e.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (e.shiftKey) {
      if (active === first || !root.contains(active)) {
        e.preventDefault();
        last.focus();
      }
    } else if (active === last) {
      e.preventDefault();
      first.focus();
    }
  }, []);

  const flatFiltered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const navItems = SHELL_NAV_ITEMS.map(navToCommand);
    const actionItems: CommandItem[] = [
      {
        id: 'action-create',
        label: 'Create project',
        description: 'Record a new video or import media to remix',
        group: 'Actions',
        keywords: ['create', 'new', 'plus', 'record', 'edit', 'remix', 'import', 'video'],
        onSelect: openCreateDialog,
      },
      {
        id: 'action-new-recording',
        label: 'Record new video',
        description: 'Open the recording workspace',
        href: '/studio/record',
        group: 'Actions',
        keywords: ['record', 'studio', 'camera', 'teleprompter', 'capture'],
      },
      {
        id: 'action-settings',
        label: 'Account settings',
        description: 'Profile, preferences, usage, and billing',
        href: '/settings',
        group: 'Actions',
        keywords: ['account', 'plan', 'profile', 'preferences', 'camera', 'microphone', 'export', 'storage', 'usage'],
      },
      {
        id: 'action-billing',
        label: 'Billing & plan',
        description: 'View subscription and transactions',
        href: '/billing',
        group: 'Actions',
        keywords: ['billing', 'subscription', 'invoice', 'payment', 'plan'],
      },
    ];
    const all = [...navItems, ...actionItems];
    if (!q) return all;
    return all.filter((item) => {
      const hay = [item.label, item.description, ...(item.keywords ?? [])].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [query, openCreateDialog]);

  const groups = useMemo(() => {
    const order: Array<CommandItem['group']> = ['Navigate', 'Actions'];
    return order
      .map((group) => ({ group, items: flatFiltered.filter((i) => i.group === group) }))
      .filter((g) => g.items.length > 0);
  }, [flatFiltered]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const runItem = useCallback((item: CommandItem) => {
    closeCommandBar();
    if (item.onSelect) {
      item.onSelect();
      return;
    }
    if (item.href) requestNavigation({ href: item.href });
  }, [closeCommandBar, requestNavigation]);

  const onInputKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, flatFiltered.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const item = flatFiltered[activeIndex];
      if (item) runItem(item);
    }
  }, [activeIndex, flatFiltered, runItem]);

  if (!commandBarOpen) return null;

  let flatIndex = -1;

  return (
    <div
      ref={dialogRef}
      className="fixed inset-0 z-[80]"
      role="dialog"
      aria-modal="true"
      aria-label="Command bar"
      data-command-bar="true"
      onKeyDown={onDialogKeyDown}
    >
      <div
        className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
        aria-hidden="true"
        onClick={closeCommandBar}
      />
      <div className="absolute left-1/2 top-[min(20vh,140px)] -translate-x-1/2 w-[min(640px,calc(100vw-2rem))]">
        <div className="rounded-2xl border border-border-faint bg-[color-mix(in_srgb,var(--color-surface)_94%,transparent)] shadow-2xl overflow-hidden">
          <div className="flex items-center gap-3 px-4 h-14 border-b border-border-faint">
            <SearchIcon className="w-4 h-4 text-text-muted shrink-0" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onInputKeyDown}
              placeholder="Search or jump to..."
              aria-label="Search commands"
              className="flex-1 bg-transparent text-sm text-text-primary placeholder:text-text-muted outline-none"
            />
            <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded border border-border-faint bg-hover text-[10px] text-text-muted font-medium">
              Esc
            </kbd>
          </div>

          <div ref={listRef} className="max-h-[min(50vh,360px)] overflow-y-auto p-2" role="listbox">
            {flatFiltered.length === 0 && (
              <div className="px-3 py-8 text-center text-sm text-text-muted">No results for &ldquo;{query}&rdquo;</div>
            )}
            {groups.map(({ group, items: groupItems }) => (
              <div key={group} className="mb-1 last:mb-0">
                <div className="px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wide uppercase text-text-muted/80">
                  {group}
                </div>
                {groupItems.map((item) => {
                  flatIndex += 1;
                  const index = flatIndex;
                  const active = index === activeIndex;
                  const isCurrent = item.href && (pathname === item.href || pathname.startsWith(item.href + '/'));
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      data-active={active ? 'true' : undefined}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => runItem(item)}
                      className={[
                        'w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left transition-colors',
                        active ? 'bg-hover text-text-primary' : 'text-text-secondary hover:bg-hover',
                      ].join(' ')}
                    >
                      <span className="flex-1 min-w-0">
                        <span className="flex items-center gap-2">
                          <span className="text-sm font-medium truncate">{item.label}</span>
                          {isCurrent && <span className="text-[10px] text-text-muted">(current)</span>}
                        </span>
                        {item.description && (
                          <span className="block text-xs text-text-muted truncate mt-0.5">{item.description}</span>
                        )}
                      </span>
                      {active && (
                        <kbd className="shrink-0 px-1.5 py-0.5 rounded border border-border-faint bg-hover text-[10px] text-text-muted">
                          ↵
                        </kbd>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          <div className="px-4 py-2.5 border-t border-border-faint flex items-center gap-4 text-[11px] text-text-muted">
            <span className="inline-flex items-center gap-1"><kbd className="px-1 py-0.5 rounded border border-border-faint bg-hover">↑↓</kbd> Move</span>
            <span className="inline-flex items-center gap-1"><kbd className="px-1 py-0.5 rounded border border-border-faint bg-hover">↵</kbd> Open</span>
            <span className="hidden sm:inline-flex items-center gap-1"><kbd className="px-1 py-0.5 rounded border border-border-faint bg-hover">⌘K</kbd> Toggle</span>
          </div>
        </div>
      </div>
    </div>
  );
}
